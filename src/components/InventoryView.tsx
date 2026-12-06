import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { createWorker } from 'tesseract.js';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Flashlight,
  Link2,
  PauseCircle,
  PlayCircle,
  Plus,
  QrCode,
  ScanBarcode,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  StopCircle,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import {
  applyCameraZoomConstraint,
  captureZoomedOcrCanvas,
  extractRgFocusedText,
  inspectCameraZoomSupport,
  parseScannedQrPayload,
  type ZoomRange,
} from '../lib/ocrRg';
import { playScannerTone, unlockScannerAudio } from '../lib/scannerAudio';
import type {
  AuthUser,
  CatalogItem,
  Equipment,
  InventoryDuplicateLog,
  InventoryScan,
  InventorySession,
} from '../types';

type CameraScanMode = 'CODIGO_BARRAS' | 'QR_CODE' | 'OCR';

interface InventoryViewProps {
  user: AuthUser;
  catalogs: CatalogItem[];
  syncTrigger: number;
  onOpenEquipment: (rg: string) => void;
}

interface InventoryDetailData {
  inventory: InventorySession;
  stats: {
    expected: number;
    found: number;
    missing: number;
    unregistered: number;
    pendingReview?: number;
    duplicates: number;
  };
  scans: InventoryScan[];
  reviewQueue?: InventoryScan[];
  duplicateLogs?: InventoryDuplicateLog[];
  missingEquipments: Array<{
    rg: string;
    cdd: string;
    logomarca: string;
    modelo: string;
    etiqueta: string;
    status: string;
  }>;
  foundEquipments: Array<{
    rg: string;
    cdd: string;
    logomarca: string;
    modelo: string;
    etiqueta: string;
    status: string;
  }>;
  unregisteredScans: InventoryScan[];
}

interface NotFoundPromptState {
  scannedCode: string;
  rawInput: string;
  readMethod: 'CODIGO_BARRAS' | 'QR_CODE' | 'OCR' | 'MANUAL';
  error: string;
  closestMatches: Equipment[];
  notes: string;
}

interface DuplicatePromptState {
  rg: string;
  readMethod: 'CODIGO_BARRAS' | 'QR_CODE' | 'OCR' | 'MANUAL';
  error: string;
  canOverride: boolean;
  existingScan: InventoryScan | null;
  equipment: Equipment | null;
  overrideReason: string;
}

const MODE_STORAGE_KEY = 'tec_inv_camera_mode_v1';
const SOUND_STORAGE_KEY = 'tec_scanner_sound_v1';

export const InventoryView: React.FC<InventoryViewProps> = ({
  user,
  catalogs,
  syncTrigger,
  onOpenEquipment,
}) => {
  const [sessions, setSessions] = useState<InventorySession[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<InventoryDetailData | null>(null);
  const [detailTab, setDetailTab] = useState<
    'faltantes' | 'encontrados' | 'para_conferir' | 'nao_cadastrados' | 'duplicidades'
  >('faltantes');
  const [scanCode, setScanCode] = useState('');
  const [scanFeedback, setScanFeedback] = useState('');
  const [scanError, setScanError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newInv, setNewInv] = useState<{
    title: string;
    inventory_type: string;
    cdd_filter: string[];
    brand_filter: string[];
    status_filter: string[];
    condition_filter: string[];
    responsible_name: string;
    notes: string;
  }>({
    title: '',
    inventory_type: 'SEMANAL',
    cdd_filter: [],
    brand_filter: [],
    status_filter: [],
    condition_filter: [],
    responsible_name: user.full_name,
    notes: '',
  });

  // 404 / 409 resolution modals + Review Queue linking inputs
  const [notFoundPrompt, setNotFoundPrompt] = useState<NotFoundPromptState | null>(null);
  const [duplicatePrompt, setDuplicatePrompt] = useState<DuplicatePromptState | null>(null);
  const [linkInputs, setLinkInputs] = useState<Record<number, string>>({});
  const [resolvingBusy, setResolvingBusy] = useState(false);

  // Camera scanner state for inventory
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

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ocrStreamRef = useRef<MediaStream | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const autoFlashTimerRef = useRef<number | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  const canRun = user.role === 'ADMINISTRADOR' || user.permissions.includes('run_inventory');
  const canApprove = user.role === 'ADMINISTRADOR' || user.permissions.includes('approve_inventory');
  const isAdminOrSupervisor = user.role === 'ADMINISTRADOR' || user.role === 'SUPERVISOR';
  const cddList = catalogs.filter((c) => c.catalog_type === 'CDD');
  const marcaList = catalogs.filter((c) => c.catalog_type === 'MARCA');
  const statusList = catalogs.filter((c) => c.catalog_type === 'STATUS');
  const condList = catalogs.filter((c) => c.catalog_type === 'CONDICAO');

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

  const loadSessions = useCallback(async () => {
    const res = await apiFetch<{ inventories: InventorySession[] }>('/api/inventories');
    setSessions(res.inventories);
    if (!selectedId && res.inventories.length > 0) {
      setSelectedId(res.inventories[0].id);
    }
  }, [selectedId]);

  const loadDetail = useCallback(async () => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    const res = await apiFetch<InventoryDetailData>(`/api/inventories/${selectedId}`);
    setDetail(res);
  }, [selectedId]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions, syncTrigger]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail, syncTrigger]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch<{ id: number }>('/api/inventories', {
      method: 'POST',
      body: JSON.stringify({
        ...newInv,
        cdd_filter: newInv.cdd_filter.length > 0 ? newInv.cdd_filter.join(', ') : 'TODOS',
        brand_filter: newInv.brand_filter.length > 0 ? newInv.brand_filter.join(', ') : 'TODOS',
        status_filter: newInv.status_filter.length > 0 ? newInv.status_filter.join(', ') : 'TODOS',
        condition_filter: newInv.condition_filter.length > 0 ? newInv.condition_filter.join(', ') : 'TODOS',
      }),
    });
    setCreateOpen(false);
    setNewInv({
      title: '',
      inventory_type: 'SEMANAL',
      cdd_filter: [],
      brand_filter: [],
      status_filter: [],
      condition_filter: [],
      responsible_name: user.full_name,
      notes: '',
    });
    setSelectedId(res.id);
    await loadSessions();
  };

  const toggleInvFilterOption = (
    field: 'cdd_filter' | 'brand_filter' | 'status_filter' | 'condition_filter',
    value: string
  ) => {
    setNewInv((prev) => {
      const current = prev[field];
      const next = current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value];
      return { ...prev, [field]: next };
    });
  };

  const handleStatusChange = async (status: 'ABERTO' | 'PAUSADO' | 'EM_CONFERENCIA' | 'CONCLUIDO') => {
    if (!selectedId) return;
    await apiFetch(`/api/inventories/${selectedId}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
    await loadSessions();
    await loadDetail();
  };

  const handleQuickScan = useCallback(
    async (
      codeVal: string,
      method: 'CODIGO_BARRAS' | 'QR_CODE' | 'OCR' | 'MANUAL' = 'MANUAL',
      options?: {
        allowUnregistered?: boolean;
        reviewOnly?: boolean;
        overrideDuplicate?: boolean;
        overrideReason?: string;
        notes?: string;
      }
    ) => {
      if (!selectedId || !codeVal.trim()) return;
      const parsed = parseScannedQrPayload(codeVal.trim());
      const effectiveCode = parsed.rg || codeVal.trim();

      setScanError('');
      setScanFeedback('');
      try {
        const res = await apiFetch<{
          rg: string;
          scanStatus: string;
          reviewStatus?: string;
          overriddenDuplicate?: boolean;
        }>(`/api/inventories/${selectedId}/scan`, {
          method: 'POST',
          body: JSON.stringify({
            rg: effectiveCode,
            read_method: method,
            notes:
              options?.notes ||
              (parsed.isOficinaQr && parsed.osOrcamento ? `QR Oficina OS ${parsed.osOrcamento}` : ''),
            allowUnregistered: options?.allowUnregistered,
            reviewOnly: options?.reviewOnly,
            overrideDuplicate: options?.overrideDuplicate,
            overrideReason: options?.overrideReason,
          }),
        });

        playFeedback('valid');
        setScanFeedback(
          res.overriddenDuplicate
            ? `Releitura autorizada registrada para RG ${res.rg}.`
            : res.reviewStatus === 'PARA_CONFERIR'
            ? `RG "${res.rg}" enviado para fila de conferência.`
            : `RG ${res.rg} registrado (${res.scanStatus}) via ${method}.`
        );
        setScanCode('');
        setNotFoundPrompt(null);
        setDuplicatePrompt(null);
        await loadSessions();
        await loadDetail();
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.status === 404 && err.data.notFound) {
            playFeedback('not_found');
            setNotFoundPrompt({
              scannedCode: String(err.data.scannedCode || effectiveCode),
              rawInput: codeVal.trim(),
              readMethod: method,
              error: err.message,
              closestMatches: Array.isArray(err.data.closestMatches)
                ? (err.data.closestMatches as Equipment[])
                : [],
              notes: '',
            });
            setScanError(err.message);
            return;
          }
          if (err.status === 409 && err.data.duplicate) {
            playFeedback('duplicate');
            setDuplicatePrompt({
              rg: effectiveCode,
              readMethod: method,
              error: err.message,
              canOverride: Boolean(err.data.canOverride),
              existingScan: (err.data.existingScan as InventoryScan | undefined) || null,
              equipment: (err.data.equipment as Equipment | undefined) || null,
              overrideReason: '',
            });
            setScanError(err.message);
            await loadDetail();
            return;
          }
        }
        playFeedback('not_found');
        setScanError(err instanceof Error ? err.message : 'Erro ao bipar.');
      }
    },
    [selectedId, playFeedback, loadSessions, loadDetail]
  );

  const handleResolveReview = async (
    scanId: number,
    action: 'VINCULAR_RG' | 'CONFIRMAR_NAO_CADASTRADO' | 'DESCARTAR',
    targetRg?: string
  ) => {
    if (!selectedId) return;
    setResolvingBusy(true);
    setScanError('');
    try {
      await apiFetch(`/api/inventories/${selectedId}/review/${scanId}`, {
        method: 'PUT',
        body: JSON.stringify({ action, targetRg }),
      });
      playFeedback('valid');
      setScanFeedback(
        action === 'VINCULAR_RG'
          ? `Leitura vinculada ao RG ${targetRg} com sucesso.`
          : action === 'CONFIRMAR_NAO_CADASTRADO'
          ? 'Leitura confirmada como Não Cadastrado.'
          : 'Leitura descartada da fila de conferência.'
      );
      await loadSessions();
      await loadDetail();
    } catch (err) {
      playFeedback('not_found');
      setScanError(err instanceof Error ? err.message : 'Erro ao resolver item em conferência.');
    } finally {
      setResolvingBusy(false);
    }
  };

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
        setScanError('Lanterna/flash não disponível nesta câmera ou navegador (use Chrome/Edge no celular).');
      }
    } else {
      const dark = isCameraFrameDark();
      const ok = await applyTorch(dark);
      if (dark && !ok) {
        setScanError('Flash automático indisponível nesta câmera ou navegador.');
      }
    }
  };

  const stopInventoryCamera = useCallback(() => {
    if (autoFlashTimerRef.current) {
      window.clearTimeout(autoFlashTimerRef.current);
      autoFlashTimerRef.current = null;
    }
    try {
      controlsRef.current?.switchTorch?.(false).catch(() => {});
      controlsRef.current?.stop();
    } catch {
      // ignore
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
    controlsRef.current = null;
    setTorchActive(false);
    setZoomLevel(1);
    setHasHardwareZoom(false);
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopInventoryCamera();
  }, [stopInventoryCamera]);

  const setupZoomAndFlash = useCallback(async () => {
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

  const startInventoryCamera = async (targetMode: CameraScanMode = cameraMode) => {
    unlockScannerAudio();
    stopInventoryCamera();
    selectMode(targetMode);
    setScanError('');
    setScanFeedback('');

    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('Câmera bloqueada pelo navegador. Para celular via Wi-Fi, acesse pelo endereço HTTPS seguro.');
      return;
    }

    try {
      setCameraActive(true);

      if (targetMode === 'OCR') {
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
        setScanFeedback('Modo OCR ativo: alinhe o RG na faixa horizontal e toque em "Capturar RG (OCR)".');
        await setupZoomAndFlash();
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
          const method: 'QR_CODE' | 'CODIGO_BARRAS' =
            fmt.includes('QR') || targetMode === 'QR_CODE' ? 'QR_CODE' : 'CODIGO_BARRAS';

          setScanCode(parseScannedQrPayload(rawText).rg || rawText);
          void handleQuickScan(rawText, method);
        }
      );
      controlsRef.current = controls;
      await setupZoomAndFlash();
    } catch (err) {
      stopInventoryCamera();
      setScanError(err instanceof Error ? err.message : 'Não foi possível iniciar a câmera.');
    }
  };

  const handleZoomChange = async (next: number) => {
    const clamped = Math.max(zoomRange.min, Math.min(zoomRange.max, Number(next.toFixed(1))));
    setZoomLevel(clamped);
    if (cameraActive && hasHardwareZoom) {
      await applyCameraZoomConstraint(videoRef.current, clamped);
    }
  };

  const captureInventoryOcr = async () => {
    if (!videoRef.current || !canvasRef.current || !selectedId) return;
    unlockScannerAudio();
    setOcrBusy(true);
    setScanError('');
    setScanFeedback('Executando OCR focado na faixa central...');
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
        setScanError(
          'Nenhum RG ou código numérico legível encontrado na faixa central. Centralize os números na guia e tente novamente.'
        );
        setScanFeedback('');
      } else {
        setScanCode(extracted);
        await handleQuickScan(extracted, 'OCR');
      }
    } catch (err) {
      playFeedback('not_found');
      setScanError(err instanceof Error ? err.message : 'Falha no reconhecimento OCR.');
    } finally {
      setOcrBusy(false);
    }
  };

  const handleApplyConference = async () => {
    if (!selectedId) return;
    await apiFetch(`/api/inventories/${selectedId}/apply-conference`, {
      method: 'POST',
      body: JSON.stringify({
        registerUnregistered: true,
        markMissingAsInvestigate: true,
      }),
    });
    playFeedback('valid');
    await loadSessions();
    await loadDetail();
  };

  const progressPct =
    detail && detail.stats.expected > 0
      ? Math.min(100, Math.round((detail.stats.found / detail.stats.expected) * 100))
      : 0;

  const reviewQueue = detail?.reviewQueue || [];
  const duplicateLogs = detail?.duplicateLogs || [];

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold text-base flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-blue-600" />
            Módulo de Inventário (Semanal e Trimestral)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Contagem física simultânea com proteção anti-duplicidade, fila de conferência, leitura OCR/QR e alertas sonoros.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleSound}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${
              soundEnabled
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-300 dark:border-slate-700 text-slate-500'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            {soundEnabled ? 'Som Ativo' : 'Silenciado'}
          </button>
          {canRun && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg"
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
            >
              <Plus className="w-4 h-4" />
              Novo Inventário
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Session list */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
          <div className="font-display font-semibold text-sm mb-2">Sessões de Inventário</div>
          {sessions.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">Nenhum inventário criado ainda.</div>
          ) : (
            sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedId(s.id)}
                className={`w-full text-left p-3 rounded-lg border transition-colors ${
                  s.id === selectedId
                    ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold">{s.code}</span>
                  <span className="text-[11px] font-medium text-blue-700 dark:text-blue-300">{s.status}</span>
                </div>
                <div className="text-xs font-medium mt-1">{s.title}</div>
                <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  {s.inventory_type} · {s.cdd_filter} · {s.found_count ?? 0}/{s.expected_count} bipados
                </div>
              </button>
            ))
          )}
        </div>

        {/* Active session detail */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
          {!detail ? (
            <div className="py-16 text-center text-sm text-slate-500">
              Selecione ou crie um inventário para acompanhar a contagem em tempo real.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <div className="font-display font-semibold text-base">
                    {detail.inventory.title}{' '}
                    <span className="font-mono text-xs text-slate-500">({detail.inventory.code})</span>
                  </div>
                  <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                    <span>
                      Responsável: {detail.inventory.responsible_name} · Filtro CDD: {detail.inventory.cdd_filter}
                    </span>
                    {detail.inventory.brand_filter && detail.inventory.brand_filter !== 'TODOS' && (
                      <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-medium">
                        Marca: {detail.inventory.brand_filter}
                      </span>
                    )}
                    {detail.inventory.status_filter && detail.inventory.status_filter !== 'TODOS' && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-medium">
                        Status: {detail.inventory.status_filter}
                      </span>
                    )}
                    {detail.inventory.condition_filter && detail.inventory.condition_filter !== 'TODOS' && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-medium">
                        Condição: {detail.inventory.condition_filter}
                      </span>
                    )}
                  </div>
                </div>
                {canRun && detail.inventory.status !== 'CONCLUIDO' && (
                  <div className="flex flex-wrap gap-2">
                    {detail.inventory.status === 'ABERTO' ? (
                      <button
                        type="button"
                        onClick={() => handleStatusChange('PAUSADO')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg border border-amber-300 text-amber-700 dark:text-amber-300"
                      >
                        <PauseCircle className="w-3.5 h-3.5" />
                        Pausar
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStatusChange('ABERTO')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg border border-emerald-300 text-emerald-700 dark:text-emerald-300"
                      >
                        <PlayCircle className="w-3.5 h-3.5" />
                        Retomar
                      </button>
                    )}
                    {canApprove && (
                      <button
                        type="button"
                        onClick={handleApplyConference}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white rounded-lg bg-emerald-600 hover:bg-emerald-700"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Concluir Conferência
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Progress Bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-slate-600 dark:text-slate-300">
                    Progresso da Contagem ({detail.stats.found} de {detail.stats.expected} previstos)
                  </span>
                  <span className="font-mono text-blue-700 dark:text-blue-400">{progressPct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300 bg-emerald-600"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">Previstos</div>
                  <div className="text-lg font-bold tabular-nums">{detail.stats.expected}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Encontrados</div>
                  <div className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {detail.stats.found}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">Pendentes</div>
                  <div className="text-lg font-bold tabular-nums text-amber-700 dark:text-amber-300">
                    {detail.stats.missing}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-900">
                  <div className="text-[11px] text-purple-700 dark:text-purple-300">Para Conferir</div>
                  <div className="text-lg font-bold tabular-nums text-purple-700 dark:text-purple-300">
                    {reviewQueue.length}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900">
                  <div className="text-[11px] text-rose-700 dark:text-rose-300">Duplicidades</div>
                  <div className="text-lg font-bold tabular-nums text-rose-700 dark:text-rose-300">
                    {duplicateLogs.length}
                  </div>
                </div>
              </div>

              {canRun && detail.inventory.status === 'ABERTO' && (
                <div className="space-y-3">
                  {/* 3-mode HUD */}
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs">
                    {(
                      [
                        { id: 'CODIGO_BARRAS' as CameraScanMode, label: 'Cód. Barras', icon: ScanBarcode },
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
                              void startInventoryCamera(m.id);
                            } else {
                              selectMode(m.id);
                            }
                          }}
                          className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg font-semibold transition ${
                            active
                              ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-sm'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{m.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {!cameraActive && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => startInventoryCamera(cameraMode)}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white rounded-lg"
                        style={{ backgroundColor: 'var(--tec-button-bg)' }}
                      >
                        <Camera className="w-4 h-4" />
                        Abrir Câmera ({cameraMode === 'OCR' ? 'OCR de RG' : cameraMode === 'QR_CODE' ? 'QR Code' : 'Código de Barras'})
                      </button>
                    </div>
                  )}

                  {cameraActive && (
                    <div className="p-3 rounded-xl bg-slate-900 border border-slate-700 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white">
                        <span>
                          {cameraMode === 'OCR'
                            ? 'Modo OCR: centralize o RG na faixa...'
                            : cameraMode === 'QR_CODE'
                            ? 'Modo QR Code ativo (Estoque / Oficina)...'
                            : 'Modo Código de Barras contínuo...'}
                          {torchActive && (
                            <span className="ml-2 text-amber-400 font-medium">Flash ligado</span>
                          )}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleFlashModeChange(flashMode === 'TORCH' ? 'OFF' : 'TORCH')}
                            className={`px-2.5 py-1 rounded font-medium inline-flex items-center gap-1 ${
                              flashMode === 'TORCH'
                                ? 'bg-amber-500 text-slate-950'
                                : 'bg-slate-700 text-white hover:bg-slate-600'
                            }`}
                          >
                            <Flashlight className="w-3.5 h-3.5" />
                            Tocha
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFlashModeChange(flashMode === 'AUTO' ? 'OFF' : 'AUTO')}
                            className={`px-2.5 py-1 rounded font-medium inline-flex items-center gap-1 ${
                              flashMode === 'AUTO'
                                ? 'bg-sky-500 text-slate-950'
                                : 'bg-slate-700 text-white hover:bg-slate-600'
                            }`}
                          >
                            <Zap className="w-3.5 h-3.5" />
                            Auto
                          </button>
                          <button
                            type="button"
                            onClick={stopInventoryCamera}
                            className="px-3 py-1 bg-slate-700 rounded text-white hover:bg-slate-600"
                          >
                            <StopCircle className="w-3.5 h-3.5 inline mr-1" />
                            Fechar
                          </button>
                        </div>
                      </div>
                      <div className="relative rounded-lg overflow-hidden bg-black">
                        <video
                          ref={videoRef}
                          className="w-full max-h-72 object-cover transition-transform duration-150 origin-center"
                          style={!hasHardwareZoom && zoomLevel > 1 ? { transform: `scale(${zoomLevel})` } : undefined}
                          muted
                          playsInline
                        />
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4">
                          {cameraMode === 'QR_CODE' ? (
                            <div className="w-40 h-40 border-2 border-indigo-400/85 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.3)]" />
                          ) : (
                            <>
                              <div className="w-[84%] max-w-md h-14 border-2 border-emerald-400/90 rounded-xl shadow-[0_0_0_9999px_rgba(0,0,0,0.32)] flex items-center justify-center">
                                <span className="text-[10px] font-mono font-bold uppercase text-emerald-200 bg-black/50 px-2 py-0.5 rounded">
                                  {cameraMode === 'OCR' ? 'Alinhe o RG aqui' : 'Alinhe o código aqui'}
                                </span>
                              </div>
                              {cameraMode === 'OCR' && (
                                <button
                                  type="button"
                                  onClick={captureInventoryOcr}
                                  disabled={ocrBusy}
                                  className="pointer-events-auto mt-3 inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-bold rounded-full bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60 shadow-lg border border-emerald-300/60"
                                >
                                  <Camera className="w-3.5 h-3.5" />
                                  {ocrBusy ? 'Lendo OCR...' : 'Capturar RG (OCR)'}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                        <canvas ref={canvasRef} className="hidden" />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-200 bg-slate-800/80 p-2 rounded-lg">
                        <button
                          type="button"
                          onClick={() => handleZoomChange(zoomLevel - 0.5)}
                          disabled={zoomLevel <= zoomRange.min}
                          className="inline-flex items-center justify-center w-8 h-8 rounded bg-slate-700 hover:bg-slate-600 disabled:opacity-40"
                          title="Diminuir zoom"
                        >
                          <ZoomOut className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="range"
                          min={zoomRange.min}
                          max={zoomRange.max}
                          step={zoomRange.step}
                          value={zoomLevel}
                          onChange={(e) => handleZoomChange(Number(e.target.value))}
                          className="flex-1 min-w-[100px] accent-emerald-500 cursor-pointer"
                          aria-label="Zoom da câmera"
                        />
                        <button
                          type="button"
                          onClick={() => handleZoomChange(zoomLevel + 0.5)}
                          disabled={zoomLevel >= zoomRange.max}
                          className="inline-flex items-center justify-center w-8 h-8 rounded bg-slate-700 hover:bg-slate-600 disabled:opacity-40"
                          title="Aumentar zoom"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono font-semibold min-w-[70px] text-right">
                          {zoomLevel.toFixed(1)}x {hasHardwareZoom ? 'Ópt.' : 'Dig.'}
                        </span>
                      </div>
                      {cameraMode !== 'OCR' && (
                        <button
                          type="button"
                          onClick={captureInventoryOcr}
                          disabled={ocrBusy}
                          className="w-full py-2 px-4 bg-emerald-600/90 rounded-lg text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 flex items-center justify-center gap-2"
                        >
                          <Sparkles className="w-4 h-4" />
                          {ocrBusy ? 'Lendo OCR (Foco em RG)...' : 'Capturar Placa de RG via OCR agora'}
                        </button>
                      )}
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleQuickScan(scanCode, 'MANUAL');
                    }}
                    className="flex gap-2"
                  >
                    <div className="relative flex-1">
                      <QrCode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        value={scanCode}
                        onChange={(e) => setScanCode(e.target.value)}
                        placeholder="Bipe ou digite o RG / Etiqueta para confirmar neste inventário..."
                        className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                      />
                    </div>
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-medium text-white rounded-lg shrink-0"
                      style={{ backgroundColor: 'var(--tec-button-bg)' }}
                    >
                      Registrar Leitura
                    </button>
                  </form>
                </div>
              )}

              {scanFeedback && (
                <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{scanFeedback}</span>
                </div>
              )}
              {scanError && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{scanError}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800 text-xs font-medium overflow-x-auto">
                {[
                  { id: 'faltantes' as const, label: `Pendentes (${detail.missingEquipments.length})` },
                  { id: 'encontrados' as const, label: `Encontrados (${detail.foundEquipments.length})` },
                  { id: 'para_conferir' as const, label: `Para Conferir (${reviewQueue.length})` },
                  { id: 'nao_cadastrados' as const, label: `Não Cadastrados (${detail.unregisteredScans.length})` },
                  { id: 'duplicidades' as const, label: `Duplicidades (${duplicateLogs.length})` },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDetailTab(t.id)}
                    className={`px-3 py-2 border-b-2 whitespace-nowrap ${
                      detailTab === t.id
                        ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                        : 'border-transparent text-slate-500'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {detailTab === 'faltantes' &&
                  detail.missingEquipments.slice(0, 150).map((eq) => (
                    <div key={eq.rg} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => onOpenEquipment(eq.rg)}
                          className="font-mono font-semibold text-blue-600 hover:underline"
                        >
                          {eq.rg}
                        </button>{' '}
                        · {eq.cdd} · {eq.logomarca} · {eq.modelo}
                      </div>
                      <span className="text-slate-500">{eq.status}</span>
                    </div>
                  ))}

                {detailTab === 'encontrados' &&
                  detail.foundEquipments.map((eq) => (
                    <div key={eq.rg} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => onOpenEquipment(eq.rg)}
                          className="font-mono font-semibold text-emerald-600 hover:underline"
                        >
                          {eq.rg}
                        </button>{' '}
                        · {eq.cdd} · {eq.logomarca} · {eq.modelo}
                      </div>
                      <span className="text-emerald-600 font-medium">Confirmado</span>
                    </div>
                  ))}

                {detailTab === 'para_conferir' &&
                  (reviewQueue.length === 0 ? (
                    <div className="py-8 text-center text-slate-500">
                      Nenhuma leitura pendente na fila de conferência.
                    </div>
                  ) : (
                    reviewQueue.map((item) => (
                      <div key={item.id} className="py-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-bold text-purple-700 dark:text-purple-300">
                              Lido: {item.rg}
                            </span>{' '}
                            <span className="text-slate-500">
                              · {item.read_method} · por {item.scanned_by} em{' '}
                              {new Date(item.scanned_at).toLocaleString('pt-BR')}
                            </span>
                          </div>
                        </div>
                        {canRun && (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={linkInputs[item.id] ?? ''}
                              onChange={(e) =>
                                setLinkInputs((prev) => ({ ...prev, [item.id]: e.target.value }))
                              }
                              placeholder="RG correto no Estoque..."
                              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs"
                            />
                            <button
                              type="button"
                              disabled={resolvingBusy || !(linkInputs[item.id] || '').trim()}
                              onClick={() =>
                                handleResolveReview(item.id, 'VINCULAR_RG', (linkInputs[item.id] || '').trim())
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-50"
                            >
                              <Link2 className="w-3 h-3" />
                              Vincular ao RG
                            </button>
                            <button
                              type="button"
                              disabled={resolvingBusy}
                              onClick={() => handleResolveReview(item.id, 'CONFIRMAR_NAO_CADASTRADO')}
                              className="px-2.5 py-1 rounded-lg border border-amber-400 text-amber-700 dark:text-amber-300 font-semibold"
                            >
                              Confirmar Não Cadastrado
                            </button>
                            <button
                              type="button"
                              disabled={resolvingBusy}
                              onClick={() => handleResolveReview(item.id, 'DESCARTAR')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-300 text-red-600 font-semibold"
                            >
                              <Trash2 className="w-3 h-3" />
                              Descartar
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  ))}

                {detailTab === 'nao_cadastrados' &&
                  detail.unregisteredScans.map((s) => (
                    <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{s.rg}</span>
                      <span className="text-slate-500">
                        Lido por {s.scanned_by} ({s.read_method}) em {new Date(s.scanned_at).toLocaleString('pt-BR')}
                      </span>
                    </div>
                  ))}

                {detailTab === 'duplicidades' &&
                  (duplicateLogs.length === 0 ? (
                    <div className="py-8 text-center text-slate-500">
                      Nenhuma tentativa de leitura duplicada registrada nesta sessão.
                    </div>
                  ) : (
                    duplicateLogs.map((d) => (
                      <div key={d.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                            RG {d.rg}
                          </span>{' '}
                          <span className="text-slate-600 dark:text-slate-300">
                            · 1ª leitura: {d.first_scanned_by} ({new Date(d.first_scanned_at).toLocaleString('pt-BR')})
                            · Nova tentativa: {d.attempted_by} ({new Date(d.attempted_at).toLocaleString('pt-BR')})
                          </span>
                          {d.override_reason && (
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                              Autorizado: {d.override_reason}
                            </div>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            d.was_overridden
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                          }`}
                        >
                          {d.was_overridden ? 'LIBERADO' : 'BLOQUEADO'}
                        </span>
                      </div>
                    ))
                  ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Create Inventory Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base">Abrir Novo Inventário</h3>
              <button type="button" onClick={() => setCreateOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-sm overflow-y-auto pr-1 flex-1">
              <div>
                <label className="block text-xs font-medium mb-1">Título *</label>
                <input
                  required
                  value={newInv.title}
                  onChange={(e) => setNewInv((p) => ({ ...p, title: e.target.value }))}
                  placeholder="Ex: Inventário Semanal CDD Gama"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Tipo</label>
                  <select
                    value={newInv.inventory_type}
                    onChange={(e) => setNewInv((p) => ({ ...p, inventory_type: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="SEMANAL">Semanal</option>
                    <option value="TRIMESTRAL">Trimestral</option>
                    <option value="ESPECIAL">Especial</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Responsável *</label>
                  <input
                    required
                    value={newInv.responsible_name}
                    onChange={(e) => setNewInv((p) => ({ ...p, responsible_name: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              {/* Multi-select CDDs */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    CDDs ({newInv.cdd_filter.length === 0 ? 'Todos' : `${newInv.cdd_filter.length} selecionado(s)`})
                  </span>
                  {newInv.cdd_filter.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setNewInv((p) => ({ ...p, cdd_filter: [] }))}
                      className="text-[11px] font-semibold text-blue-600 hover:underline"
                    >
                      Marcar Todos
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {cddList.map((c) => {
                    const checked = newInv.cdd_filter.includes(c.name);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleInvFilterOption('cdd_filter', c.name)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                          checked
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {isAdminOrSupervisor && (
                <div className="space-y-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Filtros Avançados (Multi-seleção — Admin / Supervisor)
                  </div>

                  {/* Multi-select Marcas */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Marcas ({newInv.brand_filter.length === 0 ? 'Todas' : `${newInv.brand_filter.length} selecionada(s)`})
                      </span>
                      {newInv.brand_filter.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setNewInv((p) => ({ ...p, brand_filter: [] }))}
                          className="text-[11px] font-semibold text-blue-600 hover:underline"
                        >
                          Limpar (Todas)
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                      {marcaList.map((m) => {
                        const checked = newInv.brand_filter.includes(m.name);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => toggleInvFilterOption('brand_filter', m.name)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition ${
                              checked
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {m.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Multi-select Status */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Status ({newInv.status_filter.length === 0 ? 'Todos' : `${newInv.status_filter.length} selecionado(s)`})
                      </span>
                      {newInv.status_filter.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setNewInv((p) => ({ ...p, status_filter: [] }))}
                          className="text-[11px] font-semibold text-blue-600 hover:underline"
                        >
                          Limpar (Todos)
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                      {statusList.map((s) => {
                        const checked = newInv.status_filter.includes(s.name);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => toggleInvFilterOption('status_filter', s.name)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition ${
                              checked
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {s.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Multi-select Condição */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Condição / Situação ({newInv.condition_filter.length === 0 ? 'Todas' : `${newInv.condition_filter.length} selecionada(s)`})
                      </span>
                      {newInv.condition_filter.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setNewInv((p) => ({ ...p, condition_filter: [] }))}
                          className="text-[11px] font-semibold text-blue-600 hover:underline"
                        >
                          Limpar (Todas)
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                      {condList.map((c) => {
                        const checked = newInv.condition_filter.includes(c.name);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => toggleInvFilterOption('condition_filter', c.name)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition ${
                              checked
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {c.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium text-white rounded-lg"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                Iniciar Inventário
              </button>
            </div>
          </form>
        </div>
      )}

      {/* HTTP 404 Not Found Prompt */}
      {notFoundPrompt && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-amber-300 dark:border-amber-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-amber-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm">
                <AlertTriangle className="w-4 h-4" />
                RG Não Encontrado no Estoque
              </div>
              <button type="button" onClick={() => setNotFoundPrompt(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200">
                Código lido: <strong className="font-mono text-sm">{notFoundPrompt.scannedCode}</strong>
                <div className="mt-1 opacity-90">{notFoundPrompt.error}</div>
              </div>

              {notFoundPrompt.closestMatches.length > 0 && (
                <div className="space-y-2">
                  <div className="font-bold text-slate-700 dark:text-slate-200">
                    Equipamentos com numeração parecida (clique para usar):
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {notFoundPrompt.closestMatches.map((m) => (
                      <button
                        key={m.rg}
                        type="button"
                        onClick={() => handleQuickScan(m.rg, notFoundPrompt.readMethod)}
                        className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-blue-950/30 flex items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-mono font-bold text-blue-700 dark:text-blue-400">
                            {m.rg}
                          </span>{' '}
                          · {m.cdd} · {m.logomarca} {m.modelo}
                        </div>
                        <span className="text-[11px] font-semibold text-blue-600">Selecionar</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Observação opcional (localização / motivo)
                </label>
                <input
                  type="text"
                  value={notFoundPrompt.notes}
                  onChange={(e) =>
                    setNotFoundPrompt((prev) => (prev ? { ...prev, notes: e.target.value } : null))
                  }
                  placeholder="Ex: Etiqueta avariada, encontrado no corredor B..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setNotFoundPrompt(null)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Descartar
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleQuickScan(notFoundPrompt.scannedCode, notFoundPrompt.readMethod, {
                      reviewOnly: true,
                      notes: notFoundPrompt.notes,
                    })
                  }
                  className="px-3 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-semibold"
                >
                  Enviar p/ Conferir
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleQuickScan(notFoundPrompt.scannedCode, notFoundPrompt.readMethod, {
                      allowUnregistered: true,
                      notes: notFoundPrompt.notes,
                    })
                  }
                  className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                >
                  Confirmar Não Cadastrado
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* HTTP 409 Duplicate Warning & Admin/Supervisor Override Modal */}
      {duplicatePrompt && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-rose-300 dark:border-rose-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-rose-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm">
                <ShieldAlert className="w-4 h-4" />
                Leitura Duplicada Bloqueada
              </div>
              <button type="button" onClick={() => setDuplicatePrompt(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200 space-y-1">
                <div className="font-mono font-bold text-sm">RG {duplicatePrompt.rg}</div>
                <div>{duplicatePrompt.error}</div>
                {duplicatePrompt.existingScan && (
                  <div className="text-[11px] opacity-90 pt-1">
                    1ª leitura por <strong>{duplicatePrompt.existingScan.scanned_by}</strong> em{' '}
                    {new Date(duplicatePrompt.existingScan.scanned_at).toLocaleString('pt-BR')} (
                    {duplicatePrompt.existingScan.read_method})
                  </div>
                )}
              </div>

              {duplicatePrompt.canOverride ? (
                <div className="space-y-2">
                  <label className="block font-bold text-slate-700 dark:text-slate-200">
                    Autorização de Supervisor / Administrador (Justificativa obrigatória)
                  </label>
                  <input
                    type="text"
                    value={duplicatePrompt.overrideReason}
                    onChange={(e) =>
                      setDuplicatePrompt((prev) =>
                        prev ? { ...prev, overrideReason: e.target.value } : null
                      )
                    }
                    placeholder="Ex: Releitura para confirmar mudança de CDD..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setDuplicatePrompt(null)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      Manter Bloqueio
                    </button>
                    <button
                      type="button"
                      disabled={!duplicatePrompt.overrideReason.trim()}
                      onClick={() =>
                        handleQuickScan(duplicatePrompt.rg, duplicatePrompt.readMethod, {
                          overrideDuplicate: true,
                          overrideReason: duplicatePrompt.overrideReason.trim(),
                        })
                      }
                      className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50"
                    >
                      Autorizar Releitura
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setDuplicatePrompt(null)}
                    className="px-4 py-2 rounded-lg bg-slate-800 text-white font-semibold"
                  >
                    Entendido
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
