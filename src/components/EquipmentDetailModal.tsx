import React, { useCallback, useEffect, useMemo, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertTriangle,
  Barcode,
  Camera,
  Check,
  Download,
  ExternalLink,
  FileText,
  History,
  LogOut,
  MessageSquarePlus,
  Pencil,
  Printer,
  QrCode,
  Receipt,
  Save,
  Tag,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { apiFetch, buildAuthenticatedFileUrl } from '../lib/api';
import { isBlockedEquipment } from '../lib/columns';
import {
  EQUIPMENT_TAG_OPTIONS,
  type AttachmentItem,
  type AuthUser,
  type CatalogItem,
  type CompanySettings,
  type Equipment,
  type FiscalRecord,
  type MovementLog,
  type Observation,
} from '../types';
import { BarcodeLabelModal } from './BarcodeLabelModal';
import { PrintOptionsModal, type PrintSheetSections } from './PrintOptionsModal';

interface EquipmentDetailModalProps {
  rg: string | null;
  initialTab?: 'dados' | 'observacoes' | 'anexos' | 'fiscal' | 'oficina' | 'historico';
  user: AuthUser;
  company: CompanySettings;
  catalogs: CatalogItem[];
  syncTrigger: number;
  onClose: () => void;
  onUpdated: () => void;
  onOpenInOficina?: (rg: string) => void;
}

interface DetailResponse {
  equipment: Equipment;
  observations: Observation[];
  movements: MovementLog[];
  attachments: AttachmentItem[];
  fiscalRecords: FiscalRecord[];
  oficinaOrders?: Array<Record<string, unknown>>;
  oficinaAttachments?: Array<Record<string, unknown>>;
}

export const EquipmentDetailModal: React.FC<EquipmentDetailModalProps> = ({
  rg,
  initialTab = 'dados',
  user,
  company,
  catalogs,
  syncTrigger,
  onClose,
  onUpdated,
  onOpenInOficina,
}) => {
  const [tab, setTab] = useState(initialTab);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // Observation
  const [obsText, setObsText] = useState('');
  const [editingObsId, setEditingObsId] = useState<number | null>(null);
  const [editingObsText, setEditingObsText] = useState('');
  const [savingObs, setSavingObs] = useState(false);
  const [confirmDeleteObsId, setConfirmDeleteObsId] = useState<number | null>(null);

  // Attachments
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentItem | null>(null);
  const [uploadCategory, setUploadCategory] = useState<'FOTO' | 'DOCUMENTO'>('FOTO');

  // Fiscal form
  const [fiscalType, setFiscalType] = useState<'RETORNO' | 'ARMAZENAGEM'>('RETORNO');
  const [fiscalForm, setFiscalForm] = useState({
    nf_number: '',
    access_key: '',
    issue_date: new Date().toISOString().slice(0, 10),
    status: 'Pendente',
    notes: '',
  });
  const [fiscalFilePdf, setFiscalFilePdf] = useState<File | null>(null);
  const [fiscalFileXml, setFiscalFileXml] = useState<File | null>(null);

  // Exit form
  const [exitForm, setExitForm] = useState({
    exit_date: new Date().toISOString().slice(0, 10),
    responsible: user.full_name,
    reason: '',
    observations: '',
  });
  const [printOptsOpen, setPrintOptsOpen] = useState(false);
  const [labelModalOpen, setLabelModalOpen] = useState(false);
  const [labelInitialMode, setLabelInitialMode] = useState<'BARCODE' | 'QR'>('BARCODE');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, rg]);

  const canEdit = user.role === 'ADMINISTRADOR' || user.permissions.includes('edit_stock');
  const canAttachments = user.role === 'ADMINISTRADOR' || user.permissions.includes('manage_attachments');
  const canFiscal = user.role === 'ADMINISTRADOR' || user.permissions.includes('manage_fiscal');
  const canExit = user.role === 'ADMINISTRADOR' || user.permissions.includes('record_exit');
  const canPrint = user.role === 'ADMINISTRADOR' || user.permissions.includes('print_reports');

  const statusCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'STATUS'), [catalogs]);
  const condicaoCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CONDICAO'), [catalogs]);
  const cddCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CDD'), [catalogs]);
  const customFields = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CAMPO_PERSONALIZADO'), [catalogs]);
  const mergedTagOptions = useMemo(() => {
    const dynamicTags = catalogs.filter((c) => c.catalog_type === 'MARCACAO_ESTOQUE');
    const seen = new Set(EQUIPMENT_TAG_OPTIONS.map((t) => t.value.toLowerCase()));
    const list = EQUIPMENT_TAG_OPTIONS.map((t) => ({ value: t.value, label: t.label }));
    for (const d of dynamicTags) {
      if (!seen.has(d.name.toLowerCase())) {
        seen.add(d.name.toLowerCase());
        list.push({ value: d.name, label: d.name });
      }
    }
    return list;
  }, [catalogs]);

  const loadDetail = useCallback(async () => {
    if (!rg) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<DetailResponse>(`/api/equipments/${encodeURIComponent(rg)}`);
      setDetail(res);
      const eq = res.equipment;
      setForm({
        cdd: eq.cdd || '',
        logomarca: eq.logomarca || '',
        modelo: eq.modelo || '',
        etiqueta: eq.etiqueta || '',
        status: eq.status || '',
        condicao: eq.condicao || '',
        descricao: eq.descricao || '',
        endereco: eq.endereco || '',
        patrimonio: eq.patrimonio || '',
        voltagem: eq.voltagem || '',
        nf: eq.nf || '',
        os: eq.os || '',
        hu: eq.hu || '',
        contrato: eq.contrato || '',
        sta: eq.sta || '',
        data_estoque: eq.data_estoque || '',
        data_fabricacao: eq.data_fabricacao || '',
        legenda: eq.legenda || '',
        cliente_nacional: eq.cliente_nacional || '',
        canal: eq.canal || '',
        conectividade: eq.conectividade || '',
        tag_type: eq.tag_type || '',
        tag_comment: eq.tag_comment || '',
        tag_highlight: eq.tag_highlight === 1 ? '1' : '0',
      });
      try {
        setCustomValues(JSON.parse(eq.custom_fields_json || '{}'));
      } catch {
        setCustomValues({});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar ficha.');
    } finally {
      setLoading(false);
    }
  }, [rg]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail, syncTrigger]);

  if (!rg) return null;

  const handleSaveData = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setInfoMsg('');
    try {
      await apiFetch(`/api/equipments/${encodeURIComponent(rg)}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...form,
          tag_highlight: form.tag_highlight === '1' && form.tag_type ? 1 : 0,
          tag_comment: form.tag_type ? form.tag_comment || '' : '',
          custom_fields: customValues,
        }),
      });
      setInfoMsg('Alterações salvas no banco do computador.');
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!obsText.trim()) return;
    setError('');
    try {
      await apiFetch(`/api/equipments/${encodeURIComponent(rg)}/observations`, {
        method: 'POST',
        body: JSON.stringify({ content: obsText.trim() }),
      });
      setObsText('');
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar observação.');
    }
  };

  const handleSaveEditObservation = async (obsId: number) => {
    const trimmed = editingObsText.trim();
    if (!trimmed) return;
    setSavingObs(true);
    setError('');
    try {
      await apiFetch(`/api/observations/${obsId}`, {
        method: 'PUT',
        body: JSON.stringify({ content: trimmed }),
      });
      setEditingObsId(null);
      setEditingObsText('');
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao editar observação.');
    } finally {
      setSavingObs(false);
    }
  };

  const handleDeleteObservation = async (obsId: number) => {
    setSavingObs(true);
    setError('');
    try {
      await apiFetch(`/api/observations/${obsId}`, { method: 'DELETE' });
      setConfirmDeleteObsId(null);
      if (editingObsId === obsId) {
        setEditingObsId(null);
        setEditingObsText('');
      }
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir observação.');
    } finally {
      setSavingObs(false);
    }
  };

  const handleUploadAttachments = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const fd = new FormData();
    fd.append('category', uploadCategory);
    for (let i = 0; i < files.length; i++) {
      fd.append('files', files[i]);
    }
    try {
      await apiFetch(`/api/equipments/${encodeURIComponent(rg)}/attachments`, {
        method: 'POST',
        body: fd,
      });
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro no envio de arquivo.');
    } finally {
      e.target.value = '';
    }
  };

  const handleDeleteAttachment = async (id: number) => {
    await apiFetch(`/api/attachments/${id}`, { method: 'DELETE' });
    if (previewAttachment?.id === id) setPreviewAttachment(null);
    await loadDetail();
    onUpdated();
  };

  const handleAddFiscal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    let pdfId: number | null = null;
    let xmlId: number | null = null;

    if (fiscalFilePdf) {
      const fd = new FormData();
      fd.append('category', fiscalType === 'RETORNO' ? 'NF_RETORNO_PDF' : 'NF_ARMAZENAGEM_PDF');
      fd.append('files', fiscalFilePdf);
      const up = await apiFetch<{ attachments: AttachmentItem[] }>(
        `/api/equipments/${encodeURIComponent(rg)}/attachments`,
        { method: 'POST', body: fd }
      );
      pdfId = up.attachments[0]?.id ?? null;
    }

    if (fiscalFileXml) {
      const fd = new FormData();
      fd.append('category', fiscalType === 'RETORNO' ? 'NF_RETORNO_XML' : 'NF_ARMAZENAGEM_XML');
      fd.append('files', fiscalFileXml);
      const up = await apiFetch<{ attachments: AttachmentItem[] }>(
        `/api/equipments/${encodeURIComponent(rg)}/attachments`,
        { method: 'POST', body: fd }
      );
      xmlId = up.attachments[0]?.id ?? null;
    }

    await apiFetch(`/api/equipments/${encodeURIComponent(rg)}/fiscal`, {
      method: 'POST',
      body: JSON.stringify({
        nf_type: fiscalType,
        ...fiscalForm,
        pdf_attachment_id: pdfId,
        xml_attachment_id: xmlId,
      }),
    });

    setFiscalForm({
      nf_number: '',
      access_key: '',
      issue_date: new Date().toISOString().slice(0, 10),
      status: 'Pendente',
      notes: '',
    });
    setFiscalFilePdf(null);
    setFiscalFileXml(null);
    await loadDetail();
    onUpdated();
  };

  const handleUpdateFiscalStatus = async (id: number, nextStatus: string) => {
    await apiFetch(`/api/fiscal/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadDetail();
    onUpdated();
  };

  const handleDeleteFiscal = async (id: number) => {
    await apiFetch(`/api/fiscal/${id}`, { method: 'DELETE' });
    await loadDetail();
    onUpdated();
  };

  const handleRecordExit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exitForm.reason.trim()) return;
    await apiFetch(`/api/equipments/${encodeURIComponent(rg)}/exit`, {
      method: 'POST',
      body: JSON.stringify(exitForm),
    });
    onUpdated();
    onClose();
  };

  const eq = detail?.equipment;
  const blocked = eq ? isBlockedEquipment(eq) : false;

  const handlePrintSheetPdf = (sections: PrintSheetSections) => {
    if (!detail || !eq) return;
    setPrintOptsOpen(false);
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const nowStr = new Date().toLocaleString('pt-BR');

    if (company.logoDataUrl) {
      try {
        doc.addImage(company.logoDataUrl, 'PNG', 14, 10, 16, 16);
      } catch {
        // ignore logo errors
      }
    }
    const leftX = company.logoDataUrl ? 34 : 14;
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    doc.text(company.name || 'ESTOQUE TEC. MOVIMENTAÇÃO', leftX, 15);
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    const cleanAddress =
      company.address && company.address.trim() !== 'Brasília / Gama - DF' ? company.address.trim() : '';
    const cInfo = [
      company.cnpj ? `CNPJ: ${company.cnpj}` : '',
      cleanAddress,
      company.phone ? `Tel: ${company.phone}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (cInfo) doc.text(cInfo, leftX, 20);
    doc.text(`FICHA TÉCNICA INDIVIDUAL · RG ${eq.rg} · Emitido em ${nowStr}`, leftX, cInfo ? 25 : 21);

    let currentY = 32;
    if (blocked) {
      doc.setFillColor(220, 38, 38);
      doc.rect(14, currentY, pageWidth - 28, 7, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text('ATENÇÃO: EQUIPAMENTO BLOQUEADO NO SISTEMA', 18, currentY + 4.8);
      doc.setTextColor(15, 23, 42);
      currentY += 10;
    }

    if (sections.fichaTecnica) {
      const techRows: Array<[string, string, string, string]> = [
        ['RG', eq.rg, 'CDD', eq.cdd || '—'],
        ['Logomarca', eq.logomarca || '—', 'Modelo', eq.modelo || '—'],
        ['Etiqueta', eq.etiqueta || '—', 'Patrimônio', eq.patrimonio || '—'],
        ['Status', eq.status || '—', 'Condição', eq.condicao || '—'],
        ['Data Entrada Estoque', eq.data_estoque || '—', 'Data Fabricação', eq.data_fabricacao || '—'],
        ['Voltagem', eq.voltagem || '—', 'Endereço Estoque', eq.endereco || '—'],
        ['NF Log Smart', eq.nf || '—', 'OS / HU', `${eq.os || '—'} / ${eq.hu || '—'}`],
        ['Contrato', eq.contrato || '—', 'STA', eq.sta || '—'],
        ['Descrição', eq.descricao || '—', 'Legenda', eq.legenda || '—'],
        ['Cliente Nacional', eq.cliente_nacional || '—', 'Canal / Conectividade', `${eq.canal || '—'} / ${eq.conectividade || '—'}`],
      ];

      for (const cf of customFields) {
        techRows.push([cf.name, customValues[cf.name] || '—', '', '']);
      }

      autoTable(doc, {
        startY: currentY,
        head: [['Campo', 'Valor', 'Campo', 'Valor']],
        body: techRows,
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [30, 64, 175], textColor: 255 },
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 34 },
          2: { fontStyle: 'bold', cellWidth: 34 },
        },
      });
      currentY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 40;
    }

    if (sections.marcacao && (eq.tag_type || eq.tag_comment)) {
      autoTable(doc, {
        startY: currentY + 4,
        head: [['Marcação Operacional', 'Comentário']],
        body: [[eq.tag_type || '—', eq.tag_comment || '—']],
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [8, 145, 178], textColor: 255 },
      });
      currentY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 18;
    }

    if (sections.fiscal && detail.fiscalRecords.length > 0) {
      autoTable(doc, {
        startY: currentY + 5,
        head: [['Tipo NF', 'Número', 'Situação', 'Data Emissão', 'Observações']],
        body: detail.fiscalRecords.map((f) => [
          f.nf_type === 'RETORNO' ? 'NF de Retorno' : 'NF de Armazenagem',
          f.nf_number || 'S/N',
          f.status,
          f.issue_date || '—',
          f.notes || '—',
        ]),
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [15, 118, 110], textColor: 255 },
      });
      currentY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 20;
    }

    if (sections.observacoes && detail.observations.length > 0) {
      autoTable(doc, {
        startY: currentY + 5,
        head: [['Data / Hora', 'Usuário', 'Observação Técnica']],
        body: detail.observations.map((o) => [
          new Date(o.created_at).toLocaleString('pt-BR'),
          o.author_name,
          o.content,
        ]),
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [51, 65, 85], textColor: 255 },
      });
      currentY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 20;
    }

    const oficinaList = detail.oficinaOrders || [];
    if (sections.oficina && oficinaList.length > 0) {
      autoTable(doc, {
        startY: currentY + 5,
        head: [['OS Orç.', 'Situação', 'Parecer Técnico', 'Técnico', 'Data Aval.', 'Peças / Obs.']],
        body: oficinaList.map((o) => [
          String(o.osOrcamento || o.osReprocesso || 'S/N'),
          String(o.situacaoAtual || '—'),
          String(o.parecerTecnico || '—'),
          String(o.tecnicoResponsavel || '—'),
          String(o.dataAvaliacao || '—'),
          String(o.resumoPecas || o.observacoes || '—'),
        ]),
        styles: { fontSize: 7.8, cellPadding: 2 },
        headStyles: { fillColor: [217, 119, 6], textColor: 255 },
      });
      currentY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 20;
    }

    const printableMovements = detail.movements.filter(
      (m) =>
        m.action_type !== 'CARGA_INICIAL' &&
        !/carga inicial|carregado na base inicial/i.test(m.summary || '')
    );

    if (sections.historico && printableMovements.length > 0) {
      autoTable(doc, {
        startY: currentY + 5,
        head: [['Data / Hora', 'Ação', 'Resumo', 'Usuário']],
        body: printableMovements.slice(0, 18).map((m) => [
          new Date(m.created_at).toLocaleString('pt-BR'),
          m.action_type,
          m.summary,
          m.user_name,
        ]),
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [71, 85, 105], textColor: 255 },
      });
    }

    const totalPages = doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `ESTOQUE TEC. MOVIMENTAÇÃO · Ficha RG ${eq.rg} · Página ${i} de ${totalPages}`,
        14,
        doc.internal.pageSize.getHeight() - 8
      );
    }

    doc.save(`TEC_Ficha_RG_${eq.rg.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-2 sm:p-4">
      <div className="w-full max-w-5xl max-h-[94vh] flex flex-col bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div
          className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${
            blocked
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900'
              : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100">
                RG {rg}
              </span>
              {eq && (
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  · {eq.cdd} · {eq.logomarca} · {eq.modelo}
                </span>
              )}
              {blocked && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-red-700 dark:text-red-300">
                  <AlertTriangle className="w-4 h-4" />
                  EQUIPAMENTO BLOQUEADO
                </span>
              )}
            </div>
            {eq && (
              <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                Etiqueta: {eq.etiqueta || '—'} · Entrada: {eq.data_estoque || '—'} · Atualizado em{' '}
                {new Date(eq.updated_at).toLocaleString('pt-BR')} por {eq.updated_by}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0 no-print">
            {detail && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setLabelInitialMode('BARCODE');
                    setLabelModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  title="Gerar etiqueta de código de barras (Pimaco 4083)"
                >
                  <Barcode className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Cód. Barras</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLabelInitialMode('QR');
                    setLabelModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/30 hover:bg-blue-100 dark:hover:bg-blue-950/50 whitespace-nowrap"
                  title="Ver e imprimir etiqueta no QR Code"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Ver no QR code</span>
                </button>
                {canPrint && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPrintOptsOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white rounded-lg whitespace-nowrap"
                      style={{ backgroundColor: 'var(--tec-button-bg)' }}
                      title="Escolher seções e gerar PDF da Ficha"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Imprimir Ficha (PDF)
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      title="Imprimir tela atual direto na impressora"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Imprimir Tela
                    </button>
                  </>
                )}
                {onOpenInOficina && (
                  <button
                    type="button"
                    onClick={() => onOpenInOficina(rg)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-500 hover:bg-amber-600 text-white whitespace-nowrap"
                    title="Ir para o módulo Oficina (OS)"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    Oficina (OS)
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 border-b border-slate-200 dark:border-slate-800 flex gap-1 overflow-x-auto bg-slate-50/70 dark:bg-slate-900">
          {[
            { id: 'dados', label: 'Ficha Técnica' },
            { id: 'observacoes', label: `Observações (${detail?.observations.length ?? 0})` },
            { id: 'anexos', label: `Fotos & Anexos (${detail?.attachments.length ?? 0})` },
            { id: 'fiscal', label: `Controle Fiscal (${detail?.fiscalRecords.length ?? 0})` },
            { id: 'oficina', label: `Oficina (OS) (${detail?.oficinaOrders?.length ?? 0})` },
            { id: 'historico', label: 'Histórico & Saída' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3.5 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap transition-colors ${
                tab === t.id
                  ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {loading && !detail && <div className="py-12 text-center text-sm text-slate-500">Carregando ficha técnica...</div>}
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
              {infoMsg}
            </div>
          )}

          {detail && tab === 'dados' && (
            <form onSubmit={handleSaveData} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">CDD</label>
                  <select
                    disabled={!canEdit}
                    value={form.cdd || ''}
                    onChange={(e) => setForm((p) => ({ ...p, cdd: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {cddCatalog.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Status</label>
                  <select
                    disabled={!canEdit}
                    value={form.status || ''}
                    onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {statusCatalog.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Condição</label>
                  <select
                    disabled={!canEdit}
                    value={form.condicao || ''}
                    onChange={(e) => setForm((p) => ({ ...p, condicao: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Não informado</option>
                    {condicaoCatalog.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {[
                  { k: 'logomarca', label: 'Logomarca' },
                  { k: 'modelo', label: 'Modelo (Equipamento)' },
                  { k: 'etiqueta', label: 'Etiqueta', mono: true },
                  { k: 'patrimonio', label: 'Patrimônio', mono: true },
                  { k: 'voltagem', label: 'Voltagem', mono: true },
                  { k: 'endereco', label: 'Endereço Estoque', mono: true },
                  { k: 'nf', label: 'NF Log Smart', mono: true },
                  { k: 'os', label: 'OS', mono: true },
                  { k: 'hu', label: 'HU', mono: true },
                  { k: 'data_estoque', label: 'Data Estoque', mono: true },
                  { k: 'data_fabricacao', label: 'Data Fabricação', mono: true },
                  { k: 'contrato', label: 'Contrato' },
                  { k: 'legenda', label: 'Legenda' },
                  { k: 'cliente_nacional', label: 'Cliente Nacional' },
                  { k: 'canal', label: 'Canal' },
                  { k: 'conectividade', label: 'Conectividade' },
                ].map((f) => (
                  <div key={f.k}>
                    <label className="block text-xs font-medium text-slate-500 mb-1">{f.label}</label>
                    <input
                      disabled={!canEdit}
                      value={form[f.k] || ''}
                      onChange={(e) => setForm((p) => ({ ...p, [f.k]: e.target.value }))}
                      className={`w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 ${
                        f.mono ? 'font-mono' : ''
                      }`}
                    />
                  </div>
                ))}

                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block text-xs font-medium text-slate-500 mb-1">Descrição Completa</label>
                  <input
                    disabled={!canEdit}
                    value={form.descricao || ''}
                    onChange={(e) => setForm((p) => ({ ...p, descricao: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                {customFields.map((cf) => (
                  <div key={cf.id}>
                    <label className="block text-xs font-medium text-slate-500 mb-1">{cf.name}</label>
                    <input
                      disabled={!canEdit}
                      value={customValues[cf.name] || ''}
                      onChange={(e) => setCustomValues((p) => ({ ...p, [cf.name]: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                ))}
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-3">
                <div className="text-xs font-semibold flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                  <Tag className="w-4 h-4 text-cyan-600" />
                  Marcação Operacional, Comentário e Destaque Visual
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-500 mb-1">Tipo de Marcação</label>
                    <select
                      disabled={!canEdit}
                      value={form.tag_type || ''}
                      onChange={(e) => setForm((p) => ({ ...p, tag_type: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="">Sem marcação</option>
                      {mergedTagOptions.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-500 mb-1">Comentário da Marcação</label>
                    <input
                      disabled={!canEdit || !form.tag_type}
                      value={form.tag_comment || ''}
                      onChange={(e) => setForm((p) => ({ ...p, tag_comment: e.target.value }))}
                      placeholder="Ex: Saída em contingência, aguardando retorno..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-50"
                    />
                  </div>
                </div>
                {form.tag_type && (
                  <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={form.tag_highlight === '1'}
                      onChange={(e) => setForm((p) => ({ ...p, tag_highlight: e.target.checked ? '1' : '0' }))}
                    />
                    Destacar linha com outra cor no painel de estoque
                  </label>
                )}
              </div>

              {canEdit && (
                <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white rounded-lg"
                    style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  >
                    <Save className="w-4 h-4" />
                    {saving ? 'Salvando...' : 'Salvar Ficha Técnica'}
                  </button>
                </div>
              )}
            </form>
          )}

          {detail && tab === 'observacoes' && (
            <div className="space-y-4">
              {canEdit && (
                <form onSubmit={handleAddObservation} className="flex gap-2">
                  <input
                    type="text"
                    value={obsText}
                    onChange={(e) => setObsText(e.target.value)}
                    placeholder="Escreva uma nova observação técnica ou ocorrência..."
                    className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white rounded-lg shrink-0"
                    style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  >
                    <MessageSquarePlus className="w-4 h-4" />
                    Registrar
                  </button>
                </form>
              )}

              <div className="space-y-2">
                {detail.observations.length === 0 ? (
                  <div className="py-8 text-center text-sm text-slate-500">Nenhuma observação registrada.</div>
                ) : (
                  detail.observations.map((o) => {
                    const isEditing = editingObsId === o.id;
                    const isConfirmingDelete = confirmDeleteObsId === o.id;
                    return (
                      <div
                        key={o.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2"
                      >
                        {isEditing ? (
                          <div className="space-y-2">
                            <textarea
                              rows={2}
                              value={editingObsText}
                              onChange={(e) => setEditingObsText(e.target.value)}
                              className="w-full px-3 py-2 text-sm rounded-lg border border-blue-400 dark:border-blue-600 bg-white dark:bg-slate-900"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={savingObs}
                                onClick={() => {
                                  setEditingObsId(null);
                                  setEditingObsText('');
                                }}
                                className="px-3 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                disabled={savingObs || !editingObsText.trim()}
                                onClick={() => handleSaveEditObservation(o.id)}
                                className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-white rounded-lg disabled:opacity-50"
                                style={{ backgroundColor: 'var(--tec-button-bg)' }}
                              >
                                <Check className="w-3.5 h-3.5" />
                                Salvar
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="text-sm text-slate-900 dark:text-slate-100 whitespace-pre-wrap break-words">
                                {o.content}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-1">
                                {o.author_name} · {new Date(o.created_at).toLocaleString('pt-BR')}
                              </div>
                            </div>
                            {canEdit && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                {isConfirmingDelete ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={savingObs}
                                      onClick={() => handleDeleteObservation(o.id)}
                                      className="px-2 py-1 text-[11px] font-medium text-white bg-red-600 hover:bg-red-700 rounded"
                                    >
                                      Confirmar
                                    </button>
                                    <button
                                      type="button"
                                      disabled={savingObs}
                                      onClick={() => setConfirmDeleteObsId(null)}
                                      className="px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                    >
                                      Cancelar
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmDeleteObsId(null);
                                        setEditingObsId(o.id);
                                        setEditingObsText(o.content);
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                                      title="Editar observação"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      Editar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingObsId(null);
                                        setConfirmDeleteObsId(o.id);
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-red-600 hover:text-red-700 rounded border border-red-200 dark:border-red-900 bg-white dark:bg-slate-900"
                                      title="Excluir observação"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      Excluir
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {detail && tab === 'anexos' && (
            <div className="space-y-4">
              {canAttachments && (
                <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/30">
                  <select
                    value={uploadCategory}
                    onChange={(e) => setUploadCategory(e.target.value as 'FOTO' | 'DOCUMENTO')}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="FOTO">Fotografia (JPG / PNG)</option>
                    <option value="DOCUMENTO">Documento (PDF / XML / Imagem)</option>
                  </select>
                  <label
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  >
                    <Upload className="w-4 h-4" />
                    Enviar Arquivos para o Servidor
                    <input
                      type="file"
                      multiple
                      accept=".jpg,.jpeg,.png,.pdf,.xml"
                      onChange={handleUploadAttachments}
                      className="hidden"
                    />
                  </label>
                  <span className="text-xs text-slate-500">
                    Gravados diretamente na pasta do servidor (JPG, JPEG, PNG, PDF, XML).
                  </span>
                </div>
              )}

              {previewAttachment && (
                <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden bg-slate-50 dark:bg-slate-950">
                  <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                    <span className="font-medium truncate">{previewAttachment.original_name}</span>
                    <button type="button" onClick={() => setPreviewAttachment(null)}>
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="p-3 flex justify-center">
                    {previewAttachment.mime_type.startsWith('image/') ? (
                      <img
                        src={buildAuthenticatedFileUrl(`/api/attachments/${previewAttachment.id}/file`)}
                        alt={previewAttachment.original_name}
                        className="max-h-96 object-contain rounded"
                      />
                    ) : (
                      <iframe
                        src={buildAuthenticatedFileUrl(`/api/attachments/${previewAttachment.id}/file`)}
                        title={previewAttachment.original_name}
                        className="w-full h-96 rounded bg-white"
                      />
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {detail.attachments.map((att) => {
                  const isImg = att.mime_type.startsWith('image/');
                  const fileUrl = buildAuthenticatedFileUrl(`/api/attachments/${att.id}/file`);
                  const dlUrl = buildAuthenticatedFileUrl(`/api/attachments/${att.id}/file?download=1`);
                  return (
                    <div
                      key={att.id}
                      className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col bg-white dark:bg-slate-900"
                    >
                      {isImg ? (
                        <button
                          type="button"
                          onClick={() => setPreviewAttachment(att)}
                          className="h-36 bg-slate-100 dark:bg-slate-800 overflow-hidden"
                        >
                          <img src={fileUrl} alt={att.original_name} className="w-full h-full object-cover" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPreviewAttachment(att)}
                          className="h-36 bg-slate-100 dark:bg-slate-800 flex flex-col items-center justify-center gap-2 text-slate-600 dark:text-slate-300"
                        >
                          <FileText className="w-8 h-8 text-blue-600" />
                          <span className="text-[11px] font-mono">{att.category}</span>
                        </button>
                      )}
                      <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                        <div>
                          <div className="text-xs font-medium truncate" title={att.original_name}>
                            {att.original_name}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {(att.size_bytes / 1024).toFixed(1)} KB · {att.uploaded_by}
                          </div>
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setPreviewAttachment(att)}
                              className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Abrir
                            </button>
                            <a
                              href={dlUrl}
                              className="text-xs text-slate-600 dark:text-slate-300 hover:underline inline-flex items-center gap-1"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Baixar
                            </a>
                          </div>
                          {canAttachments && (
                            <button
                              type="button"
                              onClick={() => handleDeleteAttachment(att.id)}
                              className="text-red-600 hover:text-red-700"
                              title="Excluir"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {detail.attachments.length === 0 && (
                  <div className="sm:col-span-3 py-8 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
                    <Camera className="w-6 h-6 text-slate-400" />
                    Nenhuma fotografia ou documento anexado a este equipamento.
                  </div>
                )}
              </div>
            </div>
          )}

          {detail && tab === 'fiscal' && (
            <div className="space-y-5">
              {canFiscal && (
                <form
                  onSubmit={handleAddFiscal}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-3"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Receipt className="w-4 h-4 text-blue-600" />
                    Registrar NF de Retorno ou NF de Armazenagem
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <label className="block font-medium mb-1">Tipo de Nota Fiscal *</label>
                      <select
                        value={fiscalType}
                        onChange={(e) => setFiscalType(e.target.value as 'RETORNO' | 'ARMAZENAGEM')}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        <option value="RETORNO">NF de Retorno</option>
                        <option value="ARMAZENAGEM">NF de Armazenagem</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Número da NF</label>
                      <input
                        value={fiscalForm.nf_number}
                        onChange={(e) => setFiscalForm((p) => ({ ...p, nf_number: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                        placeholder="Ex: 00123456"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Situação</label>
                      <select
                        value={fiscalForm.status}
                        onChange={(e) => setFiscalForm((p) => ({ ...p, status: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      >
                        <option value="Pendente">Pendente</option>
                        <option value="Emitida">Emitida</option>
                        <option value="Documento anexado">Documento anexado</option>
                        <option value="Conferida">Conferida</option>
                        <option value="Não se aplica">Não se aplica</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Data de Emissão</label>
                      <input
                        type="date"
                        value={fiscalForm.issue_date}
                        onChange={(e) => setFiscalForm((p) => ({ ...p, issue_date: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-medium mb-1">Chave de Acesso (44 dígitos)</label>
                      <input
                        value={fiscalForm.access_key}
                        onChange={(e) => setFiscalForm((p) => ({ ...p, access_key: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                        placeholder="Chave NF-e opcional"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Anexar PDF da NF</label>
                      <input
                        type="file"
                        accept=".pdf"
                        onChange={(e) => setFiscalFilePdf(e.target.files?.[0] || null)}
                        className="w-full text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Anexar XML da NF</label>
                      <input
                        type="file"
                        accept=".xml"
                        onChange={(e) => setFiscalFileXml(e.target.files?.[0] || null)}
                        className="w-full text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Observações fiscais</label>
                      <input
                        value={fiscalForm.notes}
                        onChange={(e) => setFiscalForm((p) => ({ ...p, notes: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-medium text-white rounded-lg"
                      style={{ backgroundColor: 'var(--tec-button-bg)' }}
                    >
                      Salvar Nota Fiscal
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(['RETORNO', 'ARMAZENAGEM'] as const).map((nfType) => {
                  const list = detail.fiscalRecords.filter((f) => f.nf_type === nfType);
                  return (
                    <div key={nfType} className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                      <h4 className="font-display font-semibold text-sm">
                        {nfType === 'RETORNO' ? 'NF de Retorno' : 'NF de Armazenagem'} ({list.length})
                      </h4>
                      {list.length === 0 ? (
                        <div className="text-xs text-slate-500 py-4">Nenhum registro lançado.</div>
                      ) : (
                        list.map((fr) => (
                          <div
                            key={fr.id}
                            className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold">NF {fr.nf_number || 'S/N'}</span>
                              <select
                                disabled={!canFiscal}
                                value={fr.status}
                                onChange={(e) => handleUpdateFiscalStatus(fr.id, e.target.value)}
                                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                              >
                                <option value="Pendente">Pendente</option>
                                <option value="Emitida">Emitida</option>
                                <option value="Documento anexado">Documento anexado</option>
                                <option value="Conferida">Conferida</option>
                                <option value="Não se aplica">Não se aplica</option>
                              </select>
                            </div>
                            {fr.access_key && <div className="font-mono text-[11px] break-all text-slate-500">{fr.access_key}</div>}
                            {fr.issue_date && <div className="text-slate-500">Emissão: {fr.issue_date}</div>}
                            {fr.notes && <div className="text-slate-600 dark:text-slate-300">{fr.notes}</div>}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex gap-2">
                                {fr.pdf_attachment_id && (
                                  <a
                                    href={buildAuthenticatedFileUrl(`/api/attachments/${fr.pdf_attachment_id}/file`)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-blue-600 hover:underline"
                                  >
                                    Ver PDF
                                  </a>
                                )}
                                {fr.xml_attachment_id && (
                                  <a
                                    href={buildAuthenticatedFileUrl(`/api/attachments/${fr.xml_attachment_id}/file?download=1`)}
                                    className="text-emerald-600 hover:underline"
                                  >
                                    Baixar XML
                                  </a>
                                )}
                              </div>
                              {canFiscal && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFiscal(fr.id)}
                                  className="text-red-600 hover:text-red-700"
                                >
                                  Excluir
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {detail && tab === 'oficina' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-amber-500" />
                  Ordens de Serviço na Oficina ({detail.oficinaOrders?.length ?? 0})
                </div>
                {onOpenInOficina && (
                  <button
                    type="button"
                    onClick={() => onOpenInOficina(rg)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-600 text-white"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Abrir RG {rg} na Oficina
                  </button>
                )}
              </div>

              {(detail.oficinaOrders || []).length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  Nenhuma Ordem de Serviço registrada na Oficina para o RG {rg}.
                </div>
              ) : (
                <div className="space-y-3">
                  {(detail.oficinaOrders || []).map((os, idx) => {
                    const id = String(os.id || idx);
                    const osOrc = String(os.osOrcamento || 'S/N');
                    const osRep = String(os.osReprocesso || '');
                    const situacao = String(os.situacaoAtual || 'EM ABERTO');
                    const parecer = String(os.parecerTecnico || '—');
                    const statusOs = String(os.statusOS || '—');
                    const tecnico = String(os.tecnicoResponsavel || '—');
                    const dataAval = String(os.dataAvaliacao || '—');
                    const dataFim = String(os.dataFinalizacao || '—');
                    const resumoPecas = String(os.resumoPecas || '');
                    const obs = String(os.observacoes || '');
                    return (
                      <div
                        key={id}
                        className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                              OS Orçamento: {osOrc}
                            </span>
                            {osRep && (
                              <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-400">
                                · Reprocesso: {osRep}
                              </span>
                            )}
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded font-bold uppercase text-[11px] ${
                              situacao.toUpperCase().includes('CONCLUID')
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            }`}
                          >
                            {situacao}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-600 dark:text-slate-300">
                          <div>
                            <span className="font-semibold text-slate-500">Parecer:</span> {parecer}
                          </div>
                          <div>
                            <span className="font-semibold text-slate-500">Status OS:</span> {statusOs}
                          </div>
                          <div>
                            <span className="font-semibold text-slate-500">Técnico:</span> {tecnico}
                          </div>
                          <div>
                            <span className="font-semibold text-slate-500">Aval. / Fim:</span> {dataAval} / {dataFim}
                          </div>
                        </div>
                        {resumoPecas && (
                          <div className="text-slate-700 dark:text-slate-200">
                            <span className="font-semibold text-slate-500">Peças:</span> {resumoPecas}
                          </div>
                        )}
                        {obs && (
                          <div className="text-slate-700 dark:text-slate-200">
                            <span className="font-semibold text-slate-500">Obs.:</span> {obs}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {detail && tab === 'historico' && (
            <div className="space-y-5">
              {canExit && eq?.is_active === 1 && (
                <form
                  onSubmit={handleRecordExit}
                  className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50/60 dark:bg-red-950/30 space-y-3"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-red-800 dark:text-red-300">
                    <LogOut className="w-4 h-4" />
                    Registrar Saída do Equipamento do Estoque Ativo
                  </div>
                  <p className="text-xs text-red-700 dark:text-red-300">
                    Remove da listagem ativa e preserva todos os dados, fotos, observações e NFs no Histórico de Saídas.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <label className="block font-medium mb-1">Data da Saída *</label>
                      <input
                        type="date"
                        required
                        value={exitForm.exit_date}
                        onChange={(e) => setExitForm((p) => ({ ...p, exit_date: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Responsável *</label>
                      <input
                        required
                        value={exitForm.responsible}
                        onChange={(e) => setExitForm((p) => ({ ...p, responsible: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Motivo *</label>
                      <input
                        required
                        value={exitForm.reason}
                        onChange={(e) => setExitForm((p) => ({ ...p, reason: e.target.value }))}
                        placeholder="Ex: Expedição CDD / Baixa / Transferência"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block font-medium mb-1">Observações da saída</label>
                      <input
                        value={exitForm.observations}
                        onChange={(e) => setExitForm((p) => ({ ...p, observations: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg"
                    >
                      Confirmar Saída para Histórico
                    </button>
                  </div>
                </form>
              )}

              <div>
                <h4 className="font-display font-semibold text-sm flex items-center gap-2 mb-3">
                  <History className="w-4 h-4 text-slate-500" />
                  Linha do Tempo de Movimentações
                </h4>
                <div className="space-y-2">
                  {detail.movements.map((m) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                    >
                      <div>
                        <span className="font-mono font-semibold text-blue-700 dark:text-blue-400 mr-2">
                          {m.action_type}
                        </span>
                        <span className="text-slate-800 dark:text-slate-200">{m.summary}</span>
                      </div>
                      <div className="text-slate-500 shrink-0 tabular-nums">
                        {m.user_name} · {new Date(m.created_at).toLocaleString('pt-BR')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <PrintOptionsModal
        open={printOptsOpen}
        rg={rg}
        onClose={() => setPrintOptsOpen(false)}
        onConfirm={handlePrintSheetPdf}
      />

      {eq && (
        <BarcodeLabelModal
          isOpen={labelModalOpen}
          onClose={() => setLabelModalOpen(false)}
          equipments={[eq]}
          company={company}
          initialViewMode={labelInitialMode}
        />
      )}
    </div>
  );
};
