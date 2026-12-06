import { AttachmentSlotKey, ServiceOrder, AppConfig } from '../types';
import {
  uploadServerAttachmentFile,
  fetchServerAttachment,
  deleteServerAttachment,
  deleteAllServerOrderAttachments,
  getServerAttachmentRawUrl,
  fetchServerAttachmentList,
} from './networkSync';

const DB_NAME = 'oficina_tec_mov_db';
const DB_VERSION = 2;
const STORE_ATTACHMENTS = 'attachments';
const STORE_BACKUPS = 'backups';
const STORE_SETTINGS = 'settings';
const LINKED_DIR_KEY = 'local_attachments_dir';

export interface StoredAttachmentRecord {
  id: string; // `${orderId}::${slot}`
  orderId: string;
  slot: AttachmentSlotKey;
  fileName: string;
  mimeType: string;
  blob: Blob;
  uploadedAt: string;
}

export interface SaveAttachmentResult {
  fileName: string;
  mimeType: string;
  size: number;
  serverSynced: boolean;
  serverError?: string;
}

export interface SerializedAttachmentRecord {
  id: string;
  orderId: string;
  slot: AttachmentSlotKey;
  fileName: string;
  mimeType: string;
  base64: string;
  uploadedAt: string;
}

export interface AutoBackupSnapshot {
  id: string;
  updatedAt: string;
  orders: ServiceOrder[];
  parts: string[];
  config: AppConfig;
}

export interface DirectoryHandleLike {
  name: string;
  kind: 'directory';
  queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileHandleLike>;
  removeEntry?: (name: string) => Promise<void>;
  values?: () => AsyncIterable<FileSystemHandleEntryLike>;
}

export interface FileHandleLike {
  name: string;
  kind: 'file';
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

export type FileSystemHandleEntryLike =
  | (FileHandleLike & { kind: 'file' })
  | (DirectoryHandleLike & { kind: 'directory' });

export interface LocalFolderFileItem {
  name: string;
  size: number;
  type: string;
  lastModified: number;
  file: File;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB não suportado neste navegador.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ATTACHMENTS)) {
        const store = db.createObjectStore(STORE_ATTACHMENTS, { keyPath: 'id' });
        store.createIndex('orderId', 'orderId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
        db.createObjectStore(STORE_BACKUPS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function buildAttachmentFileName(
  order: Pick<ServiceOrder, 'osOrcamento' | 'osReprocesso' | 'rg'>,
  slot: AttachmentSlotKey,
  originalName: string
): string {
  const rawOs = (order.osOrcamento || order.osReprocesso || order.rg || 'SEM_OS').trim();
  const safeOs = rawOs.replace(/[^a-zA-Z0-9_-]/g, '') || 'SEM_OS';
  const extMatch = originalName.match(/\.([a-zA-Z0-9]+)$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  return `${safeOs}_${slot}.${ext}`;
}

export function makeAttachmentId(orderId: string, slot: AttachmentSlotKey): string {
  return `${orderId}::${slot}`;
}

export async function compressImageForUpload(
  blob: Blob,
  fileName: string,
  maxDimension = 1280,
  initialQuality = 0.72,
  targetMaxBytes = 98 * 1024 // 98 KB (garante <= 100 KB, tipicamente 45-85 KB)
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const mime = (blob.type || '').toLowerCase();
  const isRasterImage =
    mime.startsWith('image/') &&
    !mime.includes('svg') &&
    !mime.includes('gif');

  if (!isRasterImage || typeof document === 'undefined') {
    return { blob, fileName, mimeType: blob.type || 'application/octet-stream' };
  }

  try {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Falha ao ler imagem para compressão.'));
        el.src = objectUrl;
      });

      const origW = img.naturalWidth || img.width;
      const origH = img.naturalHeight || img.height;
      if (!origW || !origH) {
        return { blob, fileName, mimeType: mime };
      }

      // Se já for JPEG menor que o alvo e com resolução razoável, mantém
      if (blob.size <= targetMaxBytes && Math.max(origW, origH) <= maxDimension) {
        return { blob, fileName, mimeType: mime };
      }

      // Escala mantendo legibilidade de textos, etiquetas e placas
      let curMaxDim = maxDimension;
      let scale = Math.min(1, curMaxDim / Math.max(origW, origH));
      let targetW = Math.max(1, Math.round(origW * scale));
      let targetH = Math.max(1, Math.round(origH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { blob, fileName, mimeType: mime };
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      // Loop de compressão progressiva mirando ~50 KB a 95 KB
      let bestBlob: Blob | null = null;
      const qualitySteps = [initialQuality, 0.62, 0.52, 0.44];

      for (const q of qualitySteps) {
        const candidate = await new Promise<Blob | null>(resolve =>
          canvas.toBlob(resolve, 'image/jpeg', q)
        );
        if (candidate) {
          bestBlob = candidate;
          if (candidate.size <= targetMaxBytes) {
            break;
          }
        }
      }

      // Se ainda passar de 100 KB (foto com muito ruído/detalhes), redimensiona para 1024px
      if (bestBlob && bestBlob.size > targetMaxBytes && Math.max(targetW, targetH) > 1024) {
        curMaxDim = 1024;
        scale = curMaxDim / Math.max(origW, origH);
        targetW = Math.max(1, Math.round(origW * scale));
        targetH = Math.max(1, Math.round(origH * scale));
        canvas.width = targetW;
        canvas.height = targetH;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        for (const q of [0.55, 0.45, 0.38]) {
          const candidate = await new Promise<Blob | null>(resolve =>
            canvas.toBlob(resolve, 'image/jpeg', q)
          );
          if (candidate) {
            bestBlob = candidate;
            if (candidate.size <= targetMaxBytes) {
              break;
            }
          }
        }
      }

      if (!bestBlob) {
        return { blob, fileName, mimeType: mime };
      }

      const nextName = fileName.replace(/\.[a-zA-Z0-9]+$/, '.jpg');
      return {
        blob: bestBlob,
        fileName: nextName.endsWith('.jpg') ? nextName : `${nextName}.jpg`,
        mimeType: 'image/jpeg',
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return { blob, fileName, mimeType: blob.type || 'application/octet-stream' };
  }
}

export async function renameOrderAttachmentsLocally(
  orderId: string,
  oldOs: string,
  newOs: string,
  rg = ''
): Promise<Array<{ slot: AttachmentSlotKey; oldName: string; newName: string }>> {
  const db = await openDB();
  const safeOs = (newOs || rg || 'SEM_OS').replace(/[^a-zA-Z0-9_-]/g, '') || 'SEM_OS';
  const changed: Array<{ slot: AttachmentSlotKey; oldName: string; newName: string }> = [];
  const renamedRecords: Array<{
    slot: AttachmentSlotKey;
    oldName: string;
    newName: string;
    blob: Blob;
  }> = [];

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ATTACHMENTS, 'readwrite');
    const store = tx.objectStore(STORE_ATTACHMENTS);
    const index = store.index('orderId');
    const req = index.openCursor(IDBKeyRange.only(orderId));

    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        const rec = cursor.value as StoredAttachmentRecord;
        const extMatch = rec.fileName.match(/\.([a-zA-Z0-9]+)$/);
        const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
        const newName = `${safeOs}_${rec.slot}.${ext}`;
        if (rec.fileName !== newName) {
          changed.push({ slot: rec.slot, oldName: rec.fileName, newName });
          renamedRecords.push({ slot: rec.slot, oldName: rec.fileName, newName, blob: rec.blob });
          rec.fileName = newName;
          cursor.update(rec);
        }
        cursor.continue();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  const handle = await getLinkedLocalFolder();
  if (handle && renamedRecords.length > 0) {
    const granted = await ensureFolderPermission(handle, 'readwrite');
    if (!granted) {
      throw new Error('Permissão negada para renomear os anexos na pasta vinculada.');
    }
    if (!handle.removeEntry) {
      throw new Error('O navegador não permite renomear arquivos na pasta vinculada.');
    }
    for (const record of renamedRecords) {
      await renameLinkedFolderFile(handle, record.oldName, record.newName, record.blob);
    }
  }

  return changed;
}

async function renameLinkedFolderFile(
  handle: DirectoryHandleLike,
  oldName: string,
  newName: string,
  blob: Blob
): Promise<void> {
  let targetExists = false;
  try {
    const target = await handle.getFileHandle(newName);
    const existing = await target.getFile();
    if (existing.size !== blob.size) {
      throw new Error(`Já existe um arquivo diferente chamado "${newName}" na pasta vinculada.`);
    }
    const [existingBytes, sourceBytes] = await Promise.all([existing.arrayBuffer(), blob.arrayBuffer()]);
    const existingView = new Uint8Array(existingBytes);
    const sourceView = new Uint8Array(sourceBytes);
    if (existingView.some((byte, index) => byte !== sourceView[index])) {
      throw new Error(`Já existe um arquivo diferente chamado "${newName}" na pasta vinculada.`);
    }
    targetExists = true;
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'NotFoundError') throw error;
  }

  if (!targetExists) {
    const target = await handle.getFileHandle(newName, { create: true });
    const writable = await target.createWritable();
    await writable.write(blob);
    await writable.close();
  }

  if (oldName !== newName) {
    try {
      await handle.removeEntry?.(oldName);
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'NotFoundError') throw error;
    }
  }
}

export async function saveAttachmentFile(
  orderId: string,
  slot: AttachmentSlotKey,
  fileName: string,
  blob: Blob,
  rg = ''
): Promise<SaveAttachmentResult> {
  const prepared = await compressImageForUpload(blob, fileName);

  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ATTACHMENTS, 'readwrite');
    const store = tx.objectStore(STORE_ATTACHMENTS);
    const record: StoredAttachmentRecord = {
      id: makeAttachmentId(orderId, slot),
      orderId,
      slot,
      fileName: prepared.fileName,
      mimeType: prepared.mimeType,
      blob: prepared.blob,
      uploadedAt: new Date().toISOString(),
    };
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  // Also mirror to linked Windows/PC folder if user configured one
  try {
    await writeBlobToLinkedFolder(prepared.fileName, prepared.blob);
  } catch (err) {
    console.warn('Could not mirror attachment to linked local folder:', err);
  }

  // Upload multipart FormData to shared LAN server
  let serverSynced = false;
  let serverError: string | undefined;
  try {
    await uploadServerAttachmentFile(orderId, slot, prepared.fileName, prepared.blob, rg);
    serverSynced = true;
  } catch (err) {
    serverSynced = false;
    serverError = err instanceof Error ? err.message : 'Falha ao enviar anexo ao servidor.';
  }

  return {
    fileName: prepared.fileName,
    mimeType: prepared.mimeType,
    size: prepared.blob.size,
    serverSynced,
    serverError,
  };
}

export async function getAttachmentFile(
  orderId: string,
  slot: AttachmentSlotKey
): Promise<StoredAttachmentRecord | null> {
  const db = await openDB();
  const localRecord = await new Promise<StoredAttachmentRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE_ATTACHMENTS, 'readonly');
    const store = tx.objectStore(STORE_ATTACHMENTS);
    const req = store.get(makeAttachmentId(orderId, slot));
    req.onsuccess = () => resolve((req.result as StoredAttachmentRecord) || null);
    req.onerror = () => reject(req.error);
  });
  if (localRecord) return localRecord;

  // Fallback 1: direct raw binary fetch (fast, avoids large base64 JSON inflation)
  try {
    const rawUrl = getServerAttachmentRawUrl(orderId, slot, false);
    const res = await fetch(rawUrl);
    if (res.ok) {
      const blob = await res.blob();
      const mimeType = res.headers.get('content-type') || blob.type || 'application/octet-stream';
      const disp = res.headers.get('content-disposition') || '';
      const nameMatch = disp.match(/filename="?([^";]+)"?/i);
      const fileName = nameMatch ? decodeURIComponent(nameMatch[1]) : `${orderId}_${slot}`;
      const record: StoredAttachmentRecord = {
        id: makeAttachmentId(orderId, slot),
        orderId,
        slot,
        fileName,
        mimeType,
        blob,
        uploadedAt: new Date().toISOString(),
      };
      try {
        const writeDb = await openDB();
        await new Promise<void>(resolve => {
          const tx = writeDb.transaction(STORE_ATTACHMENTS, 'readwrite');
          tx.objectStore(STORE_ATTACHMENTS).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch {
        // ignore cache error
      }
      return record;
    }
  } catch {
    // try JSON fallback below
  }

  // Fallback 2: JSON payload
  const remote = await fetchServerAttachment(orderId, slot);
  if (!remote) return null;

  try {
    const blob = await base64ToBlob(remote.dataUrl, remote.mimeType);
    const record: StoredAttachmentRecord = {
      id: makeAttachmentId(orderId, slot),
      orderId,
      slot,
      fileName: remote.fileName,
      mimeType: remote.mimeType,
      blob,
      uploadedAt: remote.uploadedAt || new Date().toISOString(),
    };
    const writeDb = await openDB();
    await new Promise<void>(resolve => {
      const tx = writeDb.transaction(STORE_ATTACHMENTS, 'readwrite');
      tx.objectStore(STORE_ATTACHMENTS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    return record;
  } catch {
    return null;
  }
}

export { fetchServerAttachmentList, getServerAttachmentRawUrl };

export async function getAllAttachmentRecords(): Promise<StoredAttachmentRecord[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ATTACHMENTS, 'readonly');
    const req = tx.objectStore(STORE_ATTACHMENTS).getAll();
    req.onsuccess = () => resolve((req.result as StoredAttachmentRecord[]) || []);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteAttachmentFile(orderId: string, slot: AttachmentSlotKey): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ATTACHMENTS, 'readwrite');
    tx.objectStore(STORE_ATTACHMENTS).delete(makeAttachmentId(orderId, slot));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await deleteServerAttachment(orderId, slot);
}

export async function deleteAllOrderAttachments(orderId: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ATTACHMENTS, 'readwrite');
    const store = tx.objectStore(STORE_ATTACHMENTS);
    const index = store.index('orderId');
    const req = index.openCursor(IDBKeyRange.only(orderId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await deleteAllServerOrderAttachments(orderId);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function base64ToBlob(dataUrl: string, mimeType: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return mimeType ? new Blob([blob], { type: mimeType }) : blob;
}

export async function exportAllAttachmentsBase64(): Promise<SerializedAttachmentRecord[]> {
  const records = await getAllAttachmentRecords();
  const serialized: SerializedAttachmentRecord[] = [];
  for (const rec of records) {
    const base64 = await blobToBase64(rec.blob);
    serialized.push({
      id: rec.id,
      orderId: rec.orderId,
      slot: rec.slot,
      fileName: rec.fileName,
      mimeType: rec.mimeType,
      base64,
      uploadedAt: rec.uploadedAt,
    });
  }
  return serialized;
}

export async function importAllAttachmentsBase64(
  items: SerializedAttachmentRecord[]
): Promise<void> {
  if (!items || items.length === 0) return;
  const converted: StoredAttachmentRecord[] = [];
  for (const item of items) {
    const blob = await base64ToBlob(item.base64, item.mimeType);
    converted.push({
      id: item.id || makeAttachmentId(item.orderId, item.slot),
      orderId: item.orderId,
      slot: item.slot,
      fileName: item.fileName,
      mimeType: item.mimeType,
      blob,
      uploadedAt: item.uploadedAt,
    });
  }

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ATTACHMENTS, 'readwrite');
    const store = tx.objectStore(STORE_ATTACHMENTS);
    for (const rec of converted) {
      store.put(rec);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveAutoBackupSnapshot(
  orders: ServiceOrder[],
  parts: string[],
  config: AppConfig
): Promise<void> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BACKUPS, 'readwrite');
      const snapshot: AutoBackupSnapshot = {
        id: 'latest_auto_backup',
        updatedAt: new Date().toISOString(),
        orders,
        parts,
        config,
      };
      tx.objectStore(STORE_BACKUPS).put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('Auto-backup IndexedDB error:', err);
  }
}

export async function getAutoBackupSnapshot(): Promise<AutoBackupSnapshot | null> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BACKUPS, 'readonly');
      const req = tx.objectStore(STORE_BACKUPS).get('latest_auto_backup');
      req.onsuccess = () => resolve((req.result as AutoBackupSnapshot) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

// ---------- Local PC Folder Sync (File System Access API) ----------

export function isFileSystemFolderSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function getLinkedLocalFolder(): Promise<DirectoryHandleLike | null> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const req = tx.objectStore(STORE_SETTINGS).get(LINKED_DIR_KEY);
      req.onsuccess = () => {
        const res = req.result as { id: string; handle?: DirectoryHandleLike } | undefined;
        resolve(res?.handle || null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveLinkedLocalFolder(handle: DirectoryHandleLike): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    tx.objectStore(STORE_SETTINGS).put({ id: LINKED_DIR_KEY, handle });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearLinkedLocalFolder(): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    tx.objectStore(STORE_SETTINGS).delete(LINKED_DIR_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function ensureFolderPermission(
  handle: DirectoryHandleLike,
  mode: 'read' | 'readwrite' = 'readwrite',
  allowPrompt = false
): Promise<boolean> {
  try {
    if (!handle.queryPermission) return true;
    const status = await handle.queryPermission({ mode });
    if (status === 'granted') return true;
    if (allowPrompt && handle.requestPermission) {
      const requested = await handle.requestPermission({ mode });
      return requested === 'granted';
    }
    return false;
  } catch {
    return false;
  }
}

export async function pickAndSaveLocalFolder(): Promise<DirectoryHandleLike | null> {
  if (!isFileSystemFolderSupported()) {
    throw new Error('Seu navegador não suporta acesso direto a pastas locais. Use Chrome ou Edge no PC.');
  }
  const picker = (
    window as unknown as {
      showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<DirectoryHandleLike>;
    }
  ).showDirectoryPicker;

  const handle = await picker({ mode: 'readwrite' });
  await saveLinkedLocalFolder(handle);
  return handle;
}

export async function writeBlobToLinkedFolder(
  fileName: string,
  blob: Blob,
  allowPrompt = false
): Promise<boolean> {
  const handle = await getLinkedLocalFolder();
  if (!handle) return false;
  const granted = await ensureFolderPermission(handle, 'readwrite', allowPrompt);
  if (!granted) return false;

  const fileHandle = await handle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
  return true;
}

export async function syncAllAttachmentsToLocalFolder(): Promise<{
  synced: number;
  folderName: string;
}> {
  let handle = await getLinkedLocalFolder();
  if (!handle) {
    handle = await pickAndSaveLocalFolder();
  }
  if (!handle) {
    throw new Error('Nenhuma pasta selecionada.');
  }
  const granted = await ensureFolderPermission(handle, 'readwrite', true);
  if (!granted) {
    throw new Error('Permissão negada para gravar na pasta selecionada.');
  }

  const records = await getAllAttachmentRecords();
  let synced = 0;
  for (const rec of records) {
    const fileHandle = await handle.getFileHandle(rec.fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(rec.blob);
    await writable.close();
    synced++;
  }
  return { synced, folderName: handle.name };
}

export async function listFilesFromLinkedFolder(): Promise<{
  folderName: string;
  files: LocalFolderFileItem[];
} | null> {
  const handle = await getLinkedLocalFolder();
  if (!handle) return null;
  const granted = await ensureFolderPermission(handle, 'read', true);
  if (!granted || !handle.values) return null;

  const files: LocalFolderFileItem[] = [];
  for await (const entry of handle.values()) {
    if (entry.kind === 'file') {
      const f = await entry.getFile();
      if (
        f.type.startsWith('image/') ||
        f.type === 'application/pdf' ||
        /\.(png|jpe?g|webp|gif|bmp|pdf)$/i.test(f.name)
      ) {
        files.push({
          name: f.name,
          size: f.size,
          type: f.type,
          lastModified: f.lastModified,
          file: f,
        });
      }
    }
  }
  files.sort((a, b) => b.lastModified - a.lastModified);
  return { folderName: handle.name, files };
}

// ---------- Drag & Drop / WhatsApp Web / Clipboard Helpers ----------

function extFromMime(mime: string): string {
  const lower = (mime || '').toLowerCase();
  if (lower.includes('pdf')) return 'pdf';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('bmp')) return 'bmp';
  return 'png';
}

function extractImageUrlFromHtml(html: string): string | null {
  const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (!match) return null;
  return match[1].replace(/&amp;/g, '&');
}

export type DropExtractResult =
  | { ok: true; file: File }
  | { ok: false; reason: 'empty' | 'cors_blocked' | 'invalid'; message: string };

export async function extractDroppedFile(dt: DataTransfer): Promise<DropExtractResult> {
  // 1. Direct file drop from Windows Explorer or local browser blob
  if (dt.files && dt.files.length > 0) {
    return { ok: true, file: dt.files[0] };
  }

  // 2. DataTransferItem file check
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) return { ok: true, file: f };
      }
    }
  }

  // 3. Browser / WhatsApp Web image drag (URI or HTML <img>)
  const html = dt.getData('text/html') || '';
  const uriList = dt.getData('text/uri-list') || '';
  const plain = dt.getData('text/plain') || '';

  const candidateUrl =
    extractImageUrlFromHtml(html) ||
    uriList
      .split(/\r?\n/)
      .map(l => l.trim())
      .find(l => l && !l.startsWith('#')) ||
    (plain.trim().startsWith('http') ||
    plain.trim().startsWith('data:image') ||
    plain.trim().startsWith('blob:')
      ? plain.trim()
      : null);

  if (!candidateUrl) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Nenhum arquivo ou imagem detectado ao soltar.',
    };
  }

  try {
    const res = await fetch(candidateUrl);
    if (!res.ok) throw new Error('HTTP error');
    const blob = await res.blob();
    const mime = blob.type || 'image/png';
    const ext = extFromMime(mime);
    const file = new File([blob], `imagem_navegador.${ext}`, { type: mime });
    return { ok: true, file };
  } catch {
    return {
      ok: false,
      reason: 'cors_blocked',
      message:
        'O site de origem (como o WhatsApp Web) bloqueou o arraste direto. Clique com o botão direito na imagem -> "Copiar imagem" e pressione Ctrl+V aqui (ou clique em "Colar").',
    };
  }
}

export function extractPastedFileFromClipboard(clipboardData: DataTransfer | null): File | null {
  if (!clipboardData) return null;

  if (clipboardData.files && clipboardData.files.length > 0) {
    return clipboardData.files[0];
  }

  if (clipboardData.items) {
    for (let i = 0; i < clipboardData.items.length; i++) {
      const item = clipboardData.items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          const ext = extFromMime(file.type || 'image/png');
          const name = file.name && file.name !== 'image.png' ? file.name : `imagem_colada.${ext}`;
          return new File([file], name, { type: file.type || 'image/png' });
        }
      }
    }
  }

  return null;
}

export async function readClipboardApiImage(): Promise<File | null> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.read) {
    return null;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find(t => t.startsWith('image/'));
      if (imgType) {
        const blob = await item.getType(imgType);
        const ext = extFromMime(imgType);
        return new File([blob], `imagem_colada.${ext}`, { type: imgType });
      }
    }
    return null;
  } catch {
    return null;
  }
}
