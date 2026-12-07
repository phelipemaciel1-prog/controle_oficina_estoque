import { apiFetch, buildAuthenticatedFileUrl } from '../../lib/api';
import type { AppConfig, AttachmentSlotKey, ServiceOrder } from '../types';

export interface StockMaintenanceEquipment {
  rg: string;
  cdd: string;
  logomarca: string;
  modelo: string;
  etiqueta: string;
  status: string;
  condicao: string;
  os: string;
  data_estoque: string;
  tag_comment?: string;
  updated_at?: string;
}

export interface StockCatalogHints {
  cdds: string[];
  marcas: string[];
  modelos: string[];
}

export interface ServerSyncState {
  initialized: boolean;
  updatedAt: number;
  orders: ServiceOrder[];
  parts: string[];
  config: Partial<AppConfig> | null;
  stockMaintenanceEquipments?: StockMaintenanceEquipment[];
  stockCatalogHints?: StockCatalogHints;
}

export interface ServerAttachmentPayload {
  ok: boolean;
  orderId: string;
  slot: AttachmentSlotKey;
  fileName: string;
  mimeType: string;
  uploadedAt: string;
  dataUrl: string;
}

export interface ServerAttachmentListItem {
  order_id: string;
  slot: AttachmentSlotKey;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: string;
  rg?: string;
  uploaded_by?: string;
}

export function shouldApplyServerWorkshopState(
  serverUpdatedAt: number,
  lastServerUpdatedAt: number
): boolean {
  return serverUpdatedAt > lastServerUpdatedAt;
}

export function shouldForceInitialWorkshopSync(
  initialSyncStarted: boolean,
  localOrdersCount: number
): boolean {
  return !initialSyncStarted && localOrdersCount === 0;
}

export function shouldSeedUninitializedWorkshopServer(
  localOrdersCount: number,
  localPartsCount: number
): boolean {
  return localOrdersCount > 0 || localPartsCount > 0;
}

export function shouldPreserveLocalWorkshopOrders(
  localOrdersCount: number,
  serverOrdersCount: number
): boolean {
  return localOrdersCount > 0 && serverOrdersCount === 0;
}

export function shouldAutoPushWorkshopState(
  initialSyncCompleted: boolean,
  canEdit: boolean
): boolean {
  return initialSyncCompleted && canEdit;
}

export async function fetchServerSyncState(): Promise<ServerSyncState | null> {
  try {
    return await apiFetch<ServerSyncState>('/api/oficina/state');
  } catch {
    return null;
  }
}

export async function pushServerSyncState(payload: {
  orders: ServiceOrder[];
  parts: string[];
  config: AppConfig;
}): Promise<{ ok: boolean; updatedAt: number } | null> {
  try {
    return await apiFetch<{ ok: boolean; updatedAt: number }>('/api/oficina/state', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  } catch {
    return null;
  }
}

export async function syncStockConditionFromOficina(payload: {
  rg: string;
  condicao: string;
  status?: string;
  obs?: string;
}): Promise<{ ok: boolean; rg: string; condicao: string; status: string } | null> {
  try {
    return await apiFetch<{ ok: boolean; rg: string; condicao: string; status: string }>(
      '/api/oficina/sync-stock-condition',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  } catch {
    return null;
  }
}

export async function uploadServerAttachmentFile(
  orderId: string,
  slot: AttachmentSlotKey,
  fileName: string,
  fileOrBlob: Blob,
  rg = ''
): Promise<{
  ok: boolean;
  orderId: string;
  slot: AttachmentSlotKey;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  rg?: string;
  uploadedBy?: string;
}> {
  const formData = new FormData();
  const namedFile =
    fileOrBlob instanceof File && fileOrBlob.name === fileName
      ? fileOrBlob
      : new File([fileOrBlob], fileName, { type: fileOrBlob.type || 'application/octet-stream' });
  formData.append('file', namedFile, fileName);
  if (rg.trim()) {
    formData.append('rg', rg.trim());
  }

  return await apiFetch(
    `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}/upload`,
    {
      method: 'POST',
      body: formData,
    }
  );
}

export async function uploadServerAttachment(
  orderId: string,
  slot: AttachmentSlotKey,
  fileName: string,
  mimeType: string,
  dataUrl: string
): Promise<boolean> {
  try {
    await apiFetch(
      `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ fileName, mimeType, dataUrl }),
      }
    );
    return true;
  } catch {
    return false;
  }
}

export function getServerAttachmentRawUrl(
  orderId: string,
  slot: AttachmentSlotKey,
  download = false
): string {
  const base = `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}/raw`;
  return buildAuthenticatedFileUrl(download ? `${base}?download=1` : base);
}

export async function fetchServerAttachmentList(params?: {
  orderId?: string;
  rg?: string;
}): Promise<ServerAttachmentListItem[]> {
  try {
    const qs = new URLSearchParams();
    if (params?.orderId) qs.set('orderId', params.orderId);
    if (params?.rg) qs.set('rg', params.rg);
    const query = qs.toString();
    const res = await apiFetch<{ attachments: ServerAttachmentListItem[] }>(
      `/api/oficina/attachments/list${query ? `?${query}` : ''}`
    );
    return res.attachments || [];
  } catch {
    return [];
  }
}

export async function fetchServerAttachment(
  orderId: string,
  slot: AttachmentSlotKey
): Promise<ServerAttachmentPayload | null> {
  try {
    const data = await apiFetch<ServerAttachmentPayload>(
      `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}`
    );
    return data && data.ok ? data : null;
  } catch {
    return null;
  }
}

export async function deleteServerAttachment(
  orderId: string,
  slot: AttachmentSlotKey
): Promise<void> {
  try {
    await apiFetch(
      `/api/oficina/attachments/${encodeURIComponent(orderId)}/${encodeURIComponent(slot)}`,
      { method: 'DELETE' }
    );
  } catch {
    // ignore offline
  }
}

export async function deleteAllServerOrderAttachments(orderId: string): Promise<void> {
  try {
    await apiFetch(`/api/oficina/attachments/order/${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
    });
  } catch {
    // ignore offline
  }
}

export async function updateServerOsNumber(
  orderId: string,
  oldOs: string,
  newOs: string,
  rg: string
): Promise<{ ok: boolean; renamedCount?: number; errors?: string[] }> {
  return apiFetch('/api/oficina/order/update-os-number', {
    method: 'POST',
    body: JSON.stringify({ orderId, oldOs, newOs, rg }),
  });
}

export async function syncTechnicianParecerToServer(payload: {
  orderId?: string;
  rg?: string;
  parecerTecnico?: string;
  situacao?: string;
  observacoes?: string;
  temperaturaFinal?: string;
}): Promise<{ ok: boolean }> {
  try {
    return await apiFetch('/api/oficina/sync-technician-parecer', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn('Falha ao sincronizar parecer técnico no servidor:', err);
    return { ok: false };
  }
}
