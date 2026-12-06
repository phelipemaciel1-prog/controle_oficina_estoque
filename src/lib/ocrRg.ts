export interface ZoomRange {
  min: number;
  max: number;
  step: number;
}

export interface CameraZoomState {
  supported: boolean;
  range: ZoomRange;
}

export interface ParsedQrPayload {
  raw: string;
  rg: string;
  isStructured: boolean;
  isOficinaQr: boolean;
  osOrcamento?: string;
  osReprocesso?: string;
  tipoParecer?: string;
  cdd?: string;
  logo?: string;
  modelo?: string;
  etiqueta?: string;
  statusObs?: string;
  entrada?: string;
}

function getActiveVideoTrack(video: HTMLVideoElement | null): MediaStreamTrack | null {
  if (!video || !video.srcObject) return null;
  const stream = video.srcObject as MediaStream;
  if (!stream || typeof stream.getVideoTracks !== 'function') return null;
  const tracks = stream.getVideoTracks();
  return tracks.length > 0 ? tracks[0] : null;
}

export function inspectCameraZoomSupport(video: HTMLVideoElement | null): CameraZoomState {
  const track = getActiveVideoTrack(video);
  if (!track || typeof track.getCapabilities !== 'function') {
    return { supported: false, range: { min: 1, max: 4, step: 0.2 } };
  }
  try {
    const caps = track.getCapabilities() as MediaTrackCapabilities & {
      zoom?: { min?: number; max?: number; step?: number };
    };
    if (caps?.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
      const min = typeof caps.zoom.min === 'number' && caps.zoom.min > 0 ? caps.zoom.min : 1;
      const max = Math.min(Math.max(caps.zoom.max, min + 0.5), 6);
      const step = typeof caps.zoom.step === 'number' && caps.zoom.step > 0 ? caps.zoom.step : 0.1;
      return { supported: true, range: { min, max, step } };
    }
  } catch {
    // fallback to digital zoom
  }
  return { supported: false, range: { min: 1, max: 4, step: 0.2 } };
}

export async function applyCameraZoomConstraint(
  video: HTMLVideoElement | null,
  zoom: number
): Promise<boolean> {
  const track = getActiveVideoTrack(video);
  if (!track || typeof track.applyConstraints !== 'function') return false;
  try {
    const caps = (
      typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}
    ) as MediaTrackCapabilities & {
      zoom?: { min?: number; max?: number };
    };
    if (!caps?.zoom || typeof caps.zoom.max !== 'number' || caps.zoom.max <= 1) {
      return false;
    }
    const min = typeof caps.zoom.min === 'number' ? caps.zoom.min : 1;
    const clamped = Math.max(min, Math.min(caps.zoom.max, zoom));
    await track.applyConstraints({
      advanced: [{ zoom: clamped } as unknown as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Captures the tight horizontal center strip matching the on-screen OCR guide box,
 * scaled proportionally to digitalZoom with grayscale contrast enhancement.
 */
export function captureZoomedOcrCanvas(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  digitalZoom: number
): void {
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const z = Math.max(1, Math.min(6, digitalZoom || 1));

  // Match horizontal center target strip (~84% width, ~24% of cropped width in height)
  const cropW = Math.max(220, Math.round((vw * 0.84) / z));
  const cropH = Math.max(84, Math.min(Math.round(vh / z), Math.round(cropW * 0.24)));
  const sx = Math.max(0, Math.round((vw - cropW) / 2));
  const sy = Math.max(0, Math.round((vh - cropH) / 2));

  // Ensure crisp pixel resolution for Tesseract
  const scale = cropW < 960 ? Math.min(2.8, 1100 / cropW) : 1;
  const outW = Math.round(cropW * scale);
  const outH = Math.round(cropH * scale);

  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, outW, outH);

  // High-contrast grayscale stretch to isolate RG digits cleanly from metal/plastic glare
  try {
    const imgData = ctx.getImageData(0, 0, outW, outH);
    const data = imgData.data;
    const contrast = 1.35;
    const intercept = 128 * (1 - contrast);
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const v = Math.max(0, Math.min(255, Math.round(lum * contrast + intercept)));
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
    }
    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Ignore pixel-read errors
  }
}

const LABEL_NOISE_REGEX =
  /\b(MODELO|MARCA|LOGOMARCA|SERIE|SÉRIE|PATRIMONIO|PATRIMÔNIO|VOLTAGEM|TENSAO|TENSÃO|FREQUENCIA|FREQUÊNCIA|ETQ|ETIQUETA|CDD|STA|STATUS|AMBEV|REFRIMAXX|DATA|FABRICACAO|FABRICAÇÃO|CORRENTE|POTENCIA|POTÊNCIA|LITROS|CAPACIDADE|PESO|DIMENSOES|DIMENSÕES|CNPJ|BRASILIA|BRASÍLIA)\b/gi;

/**
 * Extracts RG-focused text from raw OCR output:
 * - Strips known plate label noise words first (MODELO, MARCA, SERIE, PATRIMONIO, AMBEV, etc.).
 * - Ignores purely alphabetic words (0 digits).
 * - Prioritizes classic RG patterns (8-16 digits + optional -check digit) when present.
 */
export function extractRgFocusedText(rawText: string): string {
  if (!rawText) return '';

  const strippedNoise = rawText
    .replace(LABEL_NOISE_REGEX, ' ')
    .replace(/\b\d{1,3}\s*(?:V|VAC|VDC|HZ|W|A|MA|KG|MM|CM|L)\b/gi, ' ')
    .replace(/\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/g, ' ');

  const cleanedRaw = strippedNoise
    .replace(/[|[\]{}()<>«»"'`~^°:;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanedRaw) return '';

  const rawTokens = cleanedRaw
    .split(/\s+/)
    .map((t) => t.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').trim())
    .filter(Boolean);

  // Rule: ignore pure words without digits; keep words/tokens that contain digits
  const tokensWithDigits = rawTokens.filter((tok) => /\d/.test(tok));
  if (tokensWithDigits.length === 0) {
    return '';
  }

  // Test joined adjacent digit fragments (e.g. "0001815195 - 0" or "0001815195-0")
  const hyphenFixMatch = cleanedRaw.match(/\b(\d{7,16})\s*[-–]\s*(\d{1,2})\b/);
  if (hyphenFixMatch) {
    return `${hyphenFixMatch[1]}-${hyphenFixMatch[2]}`;
  }

  // Score each token containing digits to rank strongest RG candidates first
  const scored = tokensWithDigits.map((tok) => {
    const digitsOnly = tok.replace(/\D/g, '');
    let score = 0;

    if (/^\d{8,16}-\d{1,2}$/.test(tok)) score += 130;
    else if (/^\d{9,16}$/.test(tok)) score += 110;
    else if (/^\d{6,8}$/.test(tok)) score += 75;
    else if (/^[A-Za-z0-9-]{6,22}$/.test(tok) && digitsOnly.length >= 5) score += 55 + digitsOnly.length;
    else score += digitsOnly.length * 4;

    if (/^\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}$/.test(tok)) score -= 90;
    if (/^\d{2,3}(v|vac|vdc|hz|w|a|ma|kg|mm|cm)$/i.test(tok)) score -= 80;
    if (digitsOnly.length <= 3) score -= 30;

    return { tok, digitsLen: digitsOnly.length, score };
  });

  scored.sort((a, b) => b.score - a.score || b.digitsLen - a.digitsLen);

  if (scored[0] && scored[0].score >= 65) {
    return scored[0].tok;
  }

  const useful = scored.filter((s) => s.score > 0).map((s) => s.tok);
  return (useful.length > 0 ? useful : tokensWithDigits).slice(0, 3).join(' ');
}

/**
 * Decodes both raw RG/barcode strings AND multiline structured QR codes generated by Estoque or Oficina (OS).
 */
export function parseScannedQrPayload(raw: string): ParsedQrPayload {
  const trimmed = String(raw || '').trim();
  const base: ParsedQrPayload = {
    raw: trimmed,
    rg: trimmed,
    isStructured: false,
    isOficinaQr: false,
  };
  if (!trimmed) return base;

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 1 && !/^(rg|os\s*or[cç]amento|os|etiqueta|logo|cdd)\s*:/i.test(lines[0])) {
    return base;
  }

  let matchedAnyField = false;
  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawKey = line
      .slice(0, colonIdx)
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const val = line.slice(colonIdx + 1).trim();
    if (!val || val === '-') continue;

    if (rawKey === 'rg') {
      base.rg = val;
      matchedAnyField = true;
    } else if (rawKey.includes('os orcamento') || rawKey === 'os') {
      base.osOrcamento = val;
      base.isOficinaQr = true;
      matchedAnyField = true;
    } else if (rawKey.includes('os reprocesso') || rawKey.includes('reproc')) {
      base.osReprocesso = val;
      base.isOficinaQr = true;
      matchedAnyField = true;
    } else if (rawKey.includes('tipo/parecer') || rawKey.includes('parecer')) {
      base.tipoParecer = val;
      base.isOficinaQr = true;
      matchedAnyField = true;
    } else if (rawKey === 'cdd') {
      base.cdd = val;
      matchedAnyField = true;
    } else if (rawKey === 'logo' || rawKey === 'marca') {
      base.logo = val;
      matchedAnyField = true;
    } else if (rawKey === 'modelo') {
      base.modelo = val;
      matchedAnyField = true;
    } else if (rawKey === 'etiqueta') {
      base.etiqueta = val;
      matchedAnyField = true;
    } else if (rawKey.includes('status/obs') || rawKey.includes('status')) {
      base.statusObs = val;
      matchedAnyField = true;
    } else if (rawKey === 'entrada') {
      base.entrada = val;
      matchedAnyField = true;
    }
  }

  base.isStructured = matchedAnyField;
  if ((!base.rg || base.rg === trimmed) && !matchedAnyField) {
    const inlineRgMatch = trimmed.match(/\bRG\s*[:#-]?\s*([A-Za-z0-9-]{4,24})/i);
    if (inlineRgMatch) {
      base.rg = inlineRgMatch[1].trim();
      base.isStructured = true;
    }
  }
  return base;
}
