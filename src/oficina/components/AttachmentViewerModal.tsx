import React, { useEffect, useState } from 'react';
import { AttachmentSlotKey } from '../types';
import { getAttachmentFile } from '../utils/attachmentsDb';
import { X, Download, ZoomIn, ZoomOut, RotateCw, FileText, AlertCircle } from 'lucide-react';

interface AttachmentViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  orderId: string;
  slot: AttachmentSlotKey | null;
  fileName: string;
  mimeType: string;
}

export const AttachmentViewerModal: React.FC<AttachmentViewerModalProps> = ({
  isOpen,
  onClose,
  orderId,
  slot,
  fileName,
  mimeType,
}) => {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [resolvedMime, setResolvedMime] = useState<string>(mimeType);
  const [resolvedName, setResolvedName] = useState<string>(fileName);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    let activeUrl = '';
    if (!isOpen || !orderId || !slot) {
      setObjectUrl('');
      return;
    }

    setLoading(true);
    setError('');
    setZoom(1);
    setRotation(0);

    getAttachmentFile(orderId, slot)
      .then(record => {
        if (!record) {
          setError('Arquivo não encontrado no armazenamento local.');
          setLoading(false);
          return;
        }
        activeUrl = URL.createObjectURL(record.blob);
        setObjectUrl(activeUrl);
        setResolvedMime(record.mimeType || mimeType);
        setResolvedName(record.fileName || fileName);
        setLoading(false);
      })
      .catch(() => {
        setError('Erro ao carregar o anexo.');
        setLoading(false);
      });

    return () => {
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [isOpen, orderId, slot, fileName, mimeType]);

  if (!isOpen || !slot) return null;

  const isPdf =
    resolvedMime.toLowerCase().includes('pdf') || resolvedName.toLowerCase().endsWith('.pdf');
  const isImage =
    resolvedMime.toLowerCase().startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(resolvedName);

  const handleDownload = () => {
    if (!objectUrl) return;
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = resolvedName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[70] flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-5xl h-[92vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800">
        {/* Header */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center space-x-2.5 min-w-0">
            <FileText className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold truncate">{resolvedName}</h3>
              <p className="text-[11px] text-amber-200 uppercase font-semibold">
                Visualizador Interno ({isPdf ? 'Documento PDF' : isImage ? 'Imagem' : 'Arquivo'})
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-1.5 shrink-0">
            {isImage && objectUrl && (
              <>
                <button
                  type="button"
                  onClick={() => setZoom(z => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="p-2 bg-slate-700 hover:bg-slate-600 rounded-lg transition"
                  title="Diminuir Zoom"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-bold px-1.5">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoom(z => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  className="p-2 bg-slate-700 hover:bg-slate-600 rounded-lg transition"
                  title="Aumentar Zoom"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation(r => (r + 90) % 360)}
                  className="p-2 bg-slate-700 hover:bg-slate-600 rounded-lg transition"
                  title="Girar 90°"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
              </>
            )}

            {objectUrl && (
              <button
                type="button"
                onClick={handleDownload}
                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">Baixar</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-white/10 transition"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        <div className="flex-1 bg-slate-900/95 overflow-auto flex items-center justify-center p-4">
          {loading ? (
            <div className="text-white text-sm font-semibold">Carregando arquivo...</div>
          ) : error ? (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-5 py-4 rounded-xl flex items-center space-x-2 text-sm font-semibold">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          ) : isPdf && objectUrl ? (
            <iframe
              src={objectUrl}
              title={resolvedName}
              className="w-full h-full rounded-xl bg-white border-0"
            />
          ) : isImage && objectUrl ? (
            <div className="flex items-center justify-center min-h-full min-w-full">
              <img
                src={objectUrl}
                alt={resolvedName}
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transition: 'transform 0.15s ease',
                }}
                className="max-w-full max-h-[80vh] object-contain rounded-lg shadow-2xl"
              />
            </div>
          ) : objectUrl ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 rounded-2xl text-center space-y-3 max-w-md">
              <FileText className="w-12 h-12 text-amber-500 mx-auto" />
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{resolvedName}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pré-visualização direta indisponível para este formato. Clique abaixo para baixar o arquivo.
              </p>
              <button
                type="button"
                onClick={handleDownload}
                className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold inline-flex items-center space-x-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Baixar Arquivo</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
