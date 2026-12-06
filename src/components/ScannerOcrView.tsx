import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Eye,
  Flashlight,
  QrCode,
  ScanBarcode,
  Search,
  Sparkles,
  StopCircle,
  Volume2,
  VolumeX,
  Wrench,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { createWorker } from 'tesseract.js';
import { apiFetch } from '../lib/api';
import {
  applyCameraZoomConstraint,
  captureZoomedOcrCanvas,
  extractRgFocusedText,
  inspectCameraZoomSupport,
  parseScannedQrPayload,
  type ParsedQrPayload,
  type ZoomRange,
} from '../lib/ocrRg';
import { playScannerTone, unlockScannerAudio } from '../lib/scannerAudio';
import type { CompanySettings, Equipment, InventorySession } from '../types';
import { BarcodeLabelModal } from './BarcodeLabelModal';

type CameraScanMode = 'CODIGO_BARRAS' | 'QR_CODE' | 'OCR';

interface ScannerOcrViewProps {
  syncTrigger: number;
  onOpenEquipment: (rg: string) => void;
  onOpenOficina?: (rg: string) => void;
  company?: CompanySettings;
}

const MODE_STORAGE_KEY = 'tec_scanner_camera_mode_v1';
const SOUND_STORAGE_KEY = 'tec_scanner_sound_v1';

const DEFAULT_COMPANY: CompanySettings = {
  name: 'ESTOQUE TEC. MOVIMENTAÇÃO',
  cnpj: '',
  address: '',
  phone: '',
  logoDataUrl: '',
};

export const ScannerOcrView: React.FC<ScannerOcrViewProps> = ({
  syncTrigger,
  onOpenEquipment,
  onOpenOficina,
  company = DEFAULT_COMPANY,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ocrStreamRef = useRef<MediaStream | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const autoFlashTimerRef = useRef<number | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraMode, setCameraMode] = useState<CameraScanMode>(() => {
    try {
      const saved = localStorage.getItem(MODE_STORAGE_KEY);
      if (saved === 'CODIGO_BARRAS' || saved === 'QR_CODE' || saved === 'OCR') return saved;
    } catch {
      // ignore
    }
    return 'CODIGO_BARRAS';
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SOUND_STORAGE_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [ocrBusy, setOcrBusy] = useState(false);
  const [flashMode, setFlashMode] = useState<'OFF' | 'TORCH' | 'AUTO'>('OFF');
  const [torchActive, setTorchActive] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [hasHardwareZoom, setHasHardwareZoom] = useState(false);
  const [zoomRange, setZoomRange] = useState<ZoomRange>({ min: 1, max: 4, step: 0.2 });

  const [codeInput, setCodeInput] = useState('');
  const [readMethod, setReadMethod] = useState<'CODIGO_BARRAS' | 'QR_CODE' | 'OCR' | 'MANUAL'>('CODIGO_BARRAS');
  const [parsedQr, setParsedQr] = useState<ParsedQrPayload | null>(null);
  const [lookupResult, setLookupResult] = useState<{
    found: boolean;
    parsedCode?: string;
    equipment: Equipment | null;
    closestMatches?: Equipment[];
  } | null>(null);

  const [showInlineQr, setShowInlineQr] = useState(false);
  const [inlineQrUrl, setInlineQrUrl] = useState('');
  const [labelModalOpen, setLabelModalOpen] = useState(false);

  const [openInventories, setOpenInventories] = useState<InventorySession[]>([]);
  const [selectedInventoryId, setSelectedInventoryId] = useState<number | ''>('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const playFeedback = useCallback(
    (tone: 'valid' | 'duplicate' | 'not_found') => {
      if (!soundEnabled) return;
      playScannerTone(tone);
    },
    [soundEnabled]
  );

  const toggleSound = () => {
    unlockScannerAudio();
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SOUND_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const selectMode = (mode: CameraScanMode) => {
    setCameraMode(mode);
    try {
      localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  };

  const loadInventories = useCallback(async () => {
    try {
      const res = await apiFetch<{ inventories: InventorySession[] }>('/api/inventories');
      const active = res.inventories.filter((i) => i.status === 'ABERTO');
      setOpenInventories(active);
      if (active.length > 0 && selectedInventoryId === '') {
        setSelectedInventoryId(active[0].id);
      }
    } catch {
      // ignore
    }
  }, [selectedInventoryId]);

  useEffect(() => {
    loadInventories();
  }, [loadInventories, syncTrigger]);

  // Generate QR preview whenever user activates "Ver no QR code"
  useEffect(() => {
    if (!showInlineQr) {
      setInlineQrUrl('');
      return;
    }
    const eq = lookupResult?.equipment;
    const payload = eq
      ? [
          `RG: ${eq.rg}`,
          eq.logomarca ? `Logo: ${eq.logomarca}` : '',
          eq.modelo ? `Modelo: ${eq.modelo}` : '',
          eq.etiqueta ? `Etiqueta: ${eq.etiqueta}` : '',
          eq.cdd ? `CDD: ${eq.cdd}` : '',
          parsedQr?.osOrcamento ? `OS Orçamento: ${parsedQr.osOrcamento}` : '',
          parsedQr?.tipoParecer ? `Tipo/Parecer: ${parsedQr.tipoParecer}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : parsedQr?.raw || codeInput.trim();

    if (!payload) {
      setInlineQrUrl('');
      return;
    }

    let cancelled = false;
    QRCode.toDataURL(payload, { width: 220, margin: 1, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (!cancelled) setInlineQrUrl(url);
      })
      .catch(() => {
        if (!cancelled) setInlineQrUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [showInlineQr, lookupResult, parsedQr, codeInput]);

  const applyTorch = useCallback(async (enabled: boolean): Promise<boolean> => {
    try {
      if (controlsRef.current?.switchTorch) {
        await controlsRef.current.switchTorch(enabled);
        setTorchActive(enabled);
        return true;
      }
      const stream = (videoRef.current?.srcObject as MediaStream | null) || ocrStreamRef.current;
      const track = stream?.getVideoTracks?.()[0];
      if (!track) return false;
      const caps = track.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
      if (caps?.torch) {
        await track.applyConstraints({
          advanced: [{ torch: enabled } as MediaTrackConstraintSet & { torch?: boolean }],
        });
        setTorchActive(enabled);
        return true;
      }
    } catch {
      // ignore unsupported torch
    }
    return false;
  }, []);

  const isCameraFrameDark = useCallback((): boolean => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return false;
    const probe = document.createElement('canvas');
    probe.width = 32;
    probe.height = 32;
    const ctx = probe.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(video, 0, 0, 32, 32);
    const { data } = ctx.getImageData(0, 0, 32, 32);
    let totalLuma = 0;
    for (let i = 0; i < data.length; i += 4) {
      totalLuma += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    return totalLuma / (data.length / 4) < 85;
  }, []);

  const handleFlashModeChange = async (nextMode: 'OFF' | 'TORCH' | 'AUTO') => {
    setFlashMode(nextMode);
    if (autoFlashTimerRef.current) {
      window.clearTimeout(autoFlashTimerRef.current);
      autoFlashTimerRef.current = null;
    }
    if (!cameraActive) return;

    if (nextMode === 'OFF') {
      await applyTorch(false);
    } else if (nextMode === 'TORCH') {
      const ok = await applyTorch(true);
      if (!ok) {
        setErrorMsg('Lanterna/flash não disponível nesta câmera ou navegador (use Chrome/Edge no celular).');
      }
    } else {
      const dark = isCameraFrameDark();
      const ok = await applyTorch(dark);
      if (dark && !ok) {
        setErrorMsg('Flash automático indisponível nesta câmera ou navegador.');
      }
    }
  };

  const stopCamera = useCallback(() => {
    if (autoFlashTimerRef.current) {
      window.clearTimeout(autoFlashTimerRef.current);
      autoFlashTimerRef.current = null;
    }
    if (controlsRef.current) {
      try {
        controlsRef.current.switchTorch?.(false).catch(() => {});
        controlsRef.current.stop();
      } catch {
        // ignore
      }
      controlsRef.current = null;
    }
    if (ocrStreamRef.current) {
      ocrStreamRef.current.getTracks().forEach((t) => t.stop());
      ocrStreamRef.current = null;
    }
    if (videoRef.current?.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((t) => t.stop());
      videoRef.current.srcObject = null;
    }
    setTorchActive(false);
    setZoomLevel(1);
    setHasHardwareZoom(false);
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const handleZoomChange = async (next: number) => {
    const clamped = Math.max(zoomRange.min, Math.min(zoomRange.max, Number(next.toFixed(1))));
    setZoomLevel(clamped);
    if (cameraActive && hasHardwareZoom) {
      await applyCameraZoomConstraint(videoRef.current, clamped);
    }
  };

  const lookupCode = useCallback(
    async (rawCode: string, method: 'CODIGO_BARRAS' | 'QR_CODE' | 'OCR' | 'MANUAL') => {
      const trimmed = rawCode.trim();
      if (!trimmed) return;
      const parsed = parseScannedQrPayload(trimmed);
      setParsedQr(parsed.isStructured ? parsed : null);

      const lookupTerm = parsed.rg || trimmed;
      setCodeInput(lookupTerm);
      setReadMethod(method);
      setErrorMsg('');

      try {
        const res = await apiFetch<{
          found: boolean;
          parsedCode?: string;
          equipment: Equipment | null;
          closestMatches?: Equipment[];
        }>(`/api/scanner/lookup?code=${encodeURIComponent(trimmed)}`);

        setLookupResult(res);
        if (res.found && res.equipment) {
          playFeedback('valid');
          setStatusMsg(
            parsed.isOficinaQr
              ? `QR Oficina lido: RG ${res.equipment.rg}${parsed.osOrcamento ? ` · OS ${parsed.osOrcamento}` : ''}`
              : `Equipamento localizado: RG ${res.equipment.rg}`
          );
        } else {
          playFeedback('not_found');
          setStatusMsg('');
        }
      } catch (err) {
        playFeedback('not_found');
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao consultar código.');
      }
    },
    [playFeedback]
  );

  const setupCameraZoomAndFlash = useCallback(async () => {
    const zSupport = inspectCameraZoomSupport(videoRef.current);
    setHasHardwareZoom(zSupport.supported);
    setZoomRange(zSupport.range);
    setZoomLevel(zSupport.range.min);

    if (flashMode === 'TORCH') {
      await applyTorch(true);
    } else if (flashMode === 'AUTO') {
      autoFlashTimerRef.current = window.setTimeout(async () => {
        if (isCameraFrameDark()) {
          await applyTorch(true);
        }
      }, 650);
    }
  }, [flashMode, applyTorch, isCameraFrameDark]);

  const startCamera = async (targetMode: CameraScanMode) => {
    unlockScannerAudio();
    stopCamera();
    selectMode(targetMode);
    setErrorMsg('');
    setStatusMsg('');
    setReadMethod(targetMode);

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Câmera bloqueada pelo navegador. Para celular via Wi-Fi, acesse pelo endereço HTTPS seguro.');
      return;
    }

    try {
      setCameraActive(true);

      if (targetMode === 'OCR') {
        // Dedicated clean video stream for OCR so barcode loop never steals frames
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        ocrStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setStatusMsg('Modo OCR ativo: centralize o RG na faixa horizontal e toque em "Capturar RG (OCR)".');
        await setupCameraZoomAndFlash();
        return;
      }

      const hints = new Map();
      if (targetMode === 'QR_CODE') {
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]);
      } else {
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.ITF,
          BarcodeFormat.CODABAR,
          BarcodeFormat.QR_CODE,
        ]);
      }

      const reader = new BrowserMultiFormatReader(hints);
      const controls = await reader.decodeFromConstraints(
        { video: { facingMode: { ideal: 'environment' } } },
        videoRef.current!,
        (result) => {
          if (!result) return;
          const rawText = result.getText().trim();
          if (!rawText) return;

          const now = Date.now();
          if (lastScanRef.current.code === rawText && now - lastScanRef.current.at < 1500) {
            return;
          }
          lastScanRef.current = { code: rawText, at: now };

          const fmt = String(result.getBarcodeFormat());
          const detectedMethod: 'QR_CODE' | 'CODIGO_BARRAS' =
            fmt.includes('QR') || targetMode === 'QR_CODE' ? 'QR_CODE' : 'CODIGO_BARRAS';

          void lookupCode(rawText, detectedMethod);
        }
      );
      controlsRef.current = controls;
      await setupCameraZoomAndFlash();
    } catch (err) {
      stopCamera();
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar a câmera. Verifique as permissões ou use HTTPS no celular.'
      );
    }
  };

  const captureOcrFrame = async () => {
    if (!videoRef.current || !canvasRef.current) return;
    unlockScannerAudio();
    setOcrBusy(true);
    setErrorMsg('');
    setStatusMsg('Lendo OCR focado na faixa central...');
    try {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const digitalFactor = hasHardwareZoom ? 1 : zoomLevel;
      captureZoomedOcrCanvas(video, canvas, digitalFactor);

      const worker = await createWorker('eng');
      const { data } = await worker.recognize(canvas);
      await worker.terminate();

      const extracted = extractRgFocusedText(data.text || '');

      if (!extracted) {
        playFeedback('not_found');
        setErrorMsg(
          'Nenhum RG ou código numérico legível encontrado na faixa central. Centralize os números na barra guia, ajuste o zoom e tente novamente.'
        );
        setStatusMsg('');
      } else {
        await lookupCode(extracted, 'OCR');
      }
    } catch (err) {
      playFeedback('not_found');
      setErrorMsg(err instanceof Error ? err.message : 'Falha no reconhecimento OCR.');
    } finally {
      setOcrBusy(false);
    }
  };

  const handleRegisterInInventory = async () => {
    if (!selectedInventoryId || !codeInput.trim()) return;
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch<{ scanStatus: string; rg: string }>(
        `/api/inventories/${selectedInventoryId}/scan`,
        {
          method: 'POST',
          body: JSON.stringify({
            rg: codeInput.trim(),
            read_method: readMethod,
          }),
        }
      );
      playFeedback('valid');
      setStatusMsg(`RG ${res.rg} registrado no inventário com status: ${res.scanStatus}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao registrar no inventário.';
      playFeedback(msg.toLowerCase().includes('duplicad') ? 'duplicate' : 'not_found');
      setErrorMsg(msg);
    }
  };

  return (
    <div className="space-y-4 max-w-3xl mx-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display font-semibold text-base flex items-center gap-2">
              <ScanBarcode className="w-5 h-5 text-blue-600" />
              Scanner de Código de Barras, QR Code &amp; OCR (Celular e PC)
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Leia códigos de barras, QR Codes (Estoque e Oficina) ou placas de RG via OCR com resposta sonora instantânea.
            </p>
          </div>
          <button
            type="button"
            onClick={toggleSound}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${
              soundEnabled
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-300 dark:border-slate-700 text-slate-500'
            }`}
            title="Ativar ou silenciar bipes de leitura"
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            {soundEnabled ? 'Som Ativo' : 'Silenciado'}
          </button>
        </div>

        {/* 3-mode HUD */}
        <div className="grid grid-cols-3 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
          {(
            [
              { id: 'CODIGO_BARRAS' as CameraScanMode, label: 'Códigos de Barras', icon: ScanBarcode },
              { id: 'QR_CODE' as CameraScanMode, label: 'QR Code', icon: QrCode },
              { id: 'OCR' as CameraScanMode, label: 'OCR de RG', icon: Sparkles },
            ]
          ).map((m) => {
            const Icon = m.icon;
            const active = cameraMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  if (cameraActive) {
                    void startCamera(m.id);
                  } else {
                    selectMode(m.id);
                  }
                }}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition-all ${
                  active
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{m.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-2">
          {!cameraActive ? (
            <div className="flex flex-wrap gap-2 w-full">
              <button
                type="button"
                onClick={() => startCamera('CODIGO_BARRAS')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white rounded-lg min-h-[44px]"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                <ScanBarcode className="w-4 h-4" />
                Câmera: Código de Barras
              </button>
              <button
                type="button"
                onClick={() => startCamera('QR_CODE')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white rounded-lg min-h-[44px] bg-indigo-600 hover:bg-indigo-700"
              >
                <QrCode className="w-4 h-4" />
                Câmera: QR Code
              </button>
              <button
                type="button"
                onClick={() => startCamera('OCR')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white rounded-lg min-h-[44px] bg-emerald-600 hover:bg-emerald-700"
              >
                <Sparkles className="w-4 h-4" />
                Câmera: OCR de RG
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleFlashModeChange(flashMode === 'TORCH' ? 'OFF' : 'TORCH')}
                className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg min-h-[44px] ${
                  flashMode === 'TORCH'
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-800 text-white hover:bg-slate-700'
                }`}
              >
                <Flashlight className="w-4 h-4" />
                Lanterna (Tocha)
              </button>
              <button
                type="button"
                onClick={() => handleFlashModeChange(flashMode === 'AUTO' ? 'OFF' : 'AUTO')}
                className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg min-h-[44px] ${
                  flashMode === 'AUTO'
                    ? 'bg-sky-500 text-slate-950'
                    : 'bg-slate-800 text-white hover:bg-slate-700'
                }`}
              >
                <Zap className="w-4 h-4" />
                Flash Auto {torchActive && flashMode === 'AUTO' ? '(Ativo)' : ''}
              </button>
              <button
                type="button"
                onClick={stopCamera}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 min-h-[44px]"
              >
                <StopCircle className="w-4 h-4" />
                Fechar Câmera
              </button>
            </>
          )}
        </div>

        <div className={cameraActive ? 'space-y-3' : 'hidden'}>
          <div className="relative rounded-xl overflow-hidden bg-black border border-slate-800">
            <video
              ref={videoRef}
              className="w-full max-h-80 object-cover transition-transform duration-150 origin-center"
              style={!hasHardwareZoom && zoomLevel > 1 ? { transform: `scale(${zoomLevel})` } : undefined}
              muted
              playsInline
            />
            {/* Target guide overlay + centered Capture OCR button directly under horizontal guide strip */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4">
              {cameraMode === 'QR_CODE' ? (
                <div className="w-44 h-44 border-2 border-indigo-400/85 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.3)]" />
              ) : (
                <>
                  <div className="w-[84%] max-w-md h-14 sm:h-16 border-2 border-emerald-400/90 rounded-xl shadow-[0_0_0_9999px_rgba(0,0,0,0.32)] flex items-center justify-center">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-200/90 bg-black/50 px-2 py-0.5 rounded">
                      {cameraMode === 'OCR' ? 'Alinhe apenas o RG aqui' : 'Alinhe o código de barras aqui'}
                    </span>
                  </div>
                  {cameraMode === 'OCR' && (
                    <button
                      type="button"
                      onClick={captureOcrFrame}
                      disabled={ocrBusy}
                      className="pointer-events-auto mt-3 inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-bold rounded-full bg-emerald-600 text-white hover:bg-emerald-500 active:scale-95 disabled:opacity-60 shadow-lg border border-emerald-300/60"
                    >
                      <Camera className="w-4 h-4" />
                      {ocrBusy ? 'Lendo OCR...' : 'Capturar RG (OCR)'}
                    </button>
                  )}
                </>
              )}
            </div>
            <canvas ref={canvasRef} className="hidden" />
          </div>

          {/* Zoom Controls */}
          <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => handleZoomChange(zoomLevel - 0.5)}
              disabled={zoomLevel <= zoomRange.min}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40"
              title="Diminuir zoom"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <input
              type="range"
              min={zoomRange.min}
              max={zoomRange.max}
              step={zoomRange.step}
              value={zoomLevel}
              onChange={(e) => handleZoomChange(Number(e.target.value))}
              className="flex-1 min-w-[120px] accent-blue-600 cursor-pointer"
              aria-label="Zoom da câmera"
            />
            <button
              type="button"
              onClick={() => handleZoomChange(zoomLevel + 0.5)}
              disabled={zoomLevel >= zoomRange.max}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40"
              title="Aumentar zoom"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 min-w-[78px] text-right">
              {zoomLevel.toFixed(1)}x {hasHardwareZoom ? '(Óptico)' : '(Digital)'}
            </span>
            <div className="flex gap-1">
              {[1, 2, 3]
                .filter((v) => v <= zoomRange.max)
                .map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleZoomChange(preset)}
                    className={`px-2 py-1 rounded border font-mono ${
                      Math.abs(zoomLevel - preset) < 0.15
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800'
                    }`}
                  >
                    {preset}x
                  </button>
                ))}
            </div>
          </div>

          {cameraMode !== 'OCR' && (
            <button
              type="button"
              onClick={captureOcrFrame}
              disabled={ocrBusy}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-60"
            >
              <Sparkles className="w-4 h-4" />
              {ocrBusy ? 'Lendo OCR (Foco em RG)...' : 'Capturar Placa de RG via OCR agora'}
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            lookupCode(codeInput, readMethod);
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            value={codeInput}
            onChange={(e) => {
              setCodeInput(e.target.value);
              setReadMethod('MANUAL');
            }}
            placeholder="Digite, bipe ou corrija o RG / Etiqueta lida..."
            className="flex-1 px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono min-h-[44px]"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
          >
            <Search className="w-4 h-4" />
            Consultar
          </button>
        </form>

        {statusMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {parsedQr?.isOficinaQr && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2 font-bold text-amber-900 dark:text-amber-200">
            <span className="flex items-center gap-1.5">
              <Wrench className="w-4 h-4" />
              Dados Decodificados do QR Code (Oficina / OS)
            </span>
            {onOpenOficina && parsedQr.rg && (
              <button
                type="button"
                onClick={() => onOpenOficina(parsedQr.rg)}
                className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-semibold"
              >
                Abrir na Oficina
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-slate-800 dark:text-slate-200">
            <div>
              <strong>RG:</strong> <span className="font-mono">{parsedQr.rg}</span>
            </div>
            {parsedQr.osOrcamento && (
              <div>
                <strong>OS Orçamento:</strong> <span className="font-mono">{parsedQr.osOrcamento}</span>
              </div>
            )}
            {parsedQr.osReprocesso && (
              <div>
                <strong>Reprocesso:</strong> <span className="font-mono">{parsedQr.osReprocesso}</span>
              </div>
            )}
            {parsedQr.tipoParecer && (
              <div>
                <strong>Tipo / Parecer:</strong> {parsedQr.tipoParecer}
              </div>
            )}
            {parsedQr.cdd && (
              <div>
                <strong>CDD:</strong> {parsedQr.cdd}
              </div>
            )}
            {parsedQr.statusObs && (
              <div>
                <strong>Status / Obs.:</strong> {parsedQr.statusObs}
              </div>
            )}
          </div>
        </div>
      )}

      {lookupResult && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          {lookupResult.found && lookupResult.equipment ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100">
                    RG {lookupResult.equipment.rg}
                  </span>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {lookupResult.equipment.cdd} · {lookupResult.equipment.logomarca} ·{' '}
                    {lookupResult.equipment.modelo}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowInlineQr((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border ${
                      showInlineQr
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <QrCode className="w-4 h-4" />
                    {showInlineQr ? 'Ocultar QR Code' : 'Ver no QR code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenEquipment(lookupResult.equipment!.rg)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Eye className="w-4 h-4" />
                    Abrir Ficha Completa
                  </button>
                  {onOpenOficina && (
                    <button
                      type="button"
                      onClick={() => onOpenOficina(lookupResult.equipment!.rg)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-amber-500 hover:bg-amber-600 text-white"
                    >
                      <Wrench className="w-4 h-4" />
                      Oficina (OS)
                    </button>
                  )}
                </div>
              </div>

              {showInlineQr && inlineQrUrl && (
                <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/20 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <img
                      src={inlineQrUrl}
                      alt={`QR Code RG ${lookupResult.equipment.rg}`}
                      className="w-28 h-28 rounded-lg bg-white p-1 border border-slate-300"
                    />
                    <div className="text-xs space-y-1">
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        QR Code do Equipamento RG {lookupResult.equipment.rg}
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">
                        {lookupResult.equipment.logomarca} · {lookupResult.equipment.modelo}
                      </div>
                      <div className="font-mono text-slate-500">
                        {lookupResult.equipment.etiqueta || 'Sem etiqueta'} · {lookupResult.equipment.cdd}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLabelModalOpen(true)}
                    className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white"
                    style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  >
                    Imprimir Etiqueta Pimaco 4083
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs bg-slate-50 dark:bg-slate-800/40 p-3 rounded-lg">
                <div>
                  <span className="text-slate-500">Etiqueta:</span>{' '}
                  <span className="font-mono">{lookupResult.equipment.etiqueta || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-500">Status:</span> {lookupResult.equipment.status}
                </div>
                <div>
                  <span className="text-slate-500">Condição:</span> {lookupResult.equipment.condicao || '—'}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="text-sm text-amber-700 dark:text-amber-300">
                Código <strong>{lookupResult.parsedCode || codeInput}</strong> não encontrado no estoque ativo. Você pode registrá-lo em um inventário aberto abaixo.
              </div>
              {lookupResult.closestMatches && lookupResult.closestMatches.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    RGs parecidos no Estoque:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {lookupResult.closestMatches.map((m) => (
                      <button
                        key={m.rg}
                        type="button"
                        onClick={() => lookupCode(m.rg, 'MANUAL')}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-mono hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {m.rg} · {m.modelo || m.logomarca}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {openInventories.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2">
              <select
                value={selectedInventoryId}
                onChange={(e) => setSelectedInventoryId(Number(e.target.value))}
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 min-h-[44px]"
              >
                {openInventories.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.code} · {inv.title} ({inv.cdd_filter})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleRegisterInInventory}
                className="px-4 py-2 text-xs font-medium text-white rounded-lg min-h-[44px]"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                Confirmar Presença no Inventário
              </button>
            </div>
          )}
        </div>
      )}

      {lookupResult?.equipment && (
        <BarcodeLabelModal
          isOpen={labelModalOpen}
          onClose={() => setLabelModalOpen(false)}
          equipments={[lookupResult.equipment]}
          company={company}
          initialViewMode="QR"
        />
      )}
    </div>
  );
};
