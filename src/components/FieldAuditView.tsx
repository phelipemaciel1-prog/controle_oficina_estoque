import React, { useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, ImagePlus, MapPin, Save, Settings2, ShieldCheck } from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { apiFetch, buildAuthenticatedFileUrl } from '../lib/api';
import type { AuthUser } from '../types';

type QuestionKey = 'facade' | 'product' | 'connections' | 'connectionsClean' | 'labels' |
  'labelsCorrect' | 'customerSatisfied' | 'customerContact' | 'lastAsepsisDate' | 'ticketNumber';
type AuditConfig = { companyName: string; questions: Record<QuestionKey, boolean> };
type Attachment = { id: number; filename: string; mime_type: string };
type AuditRecord = {
  id: number; visitDate: string; pdvName: string; address: string; cnpj: string; responsible: string;
  phone: string; answers: Record<string, string | boolean>; createdBy: string; attachments: Attachment[];
};
type PhotoUpload = { name: string; type: string; data: string };
type FormData = Omit<AuditRecord, 'id' | 'createdBy' | 'attachments'> & { id?: number };

const QUESTION_LABELS: Record<QuestionKey, string> = {
  facade: 'Foto da fachada', product: 'Foto do produto', connections: 'Foto das conexões / mangueiras',
  connectionsClean: 'Conexões / mangueiras estão limpas?', labels: 'Foto das etiquetas',
  labelsCorrect: 'Etiquetas estão no local correto?', customerSatisfied: 'Cliente satisfeito?',
  customerContact: 'Contato do cliente', lastAsepsisDate: 'Data da última assepsia',
  ticketNumber: 'Número da ligação / chamado',
};
const DEFAULT_CONFIG: AuditConfig = {
  companyName: 'Auditoria Campo Refrimaxx',
  questions: { facade: true, product: true, connections: true, connectionsClean: true, labels: true,
    labelsCorrect: true, customerSatisfied: true, customerContact: true, lastAsepsisDate: true, ticketNumber: true },
};
const localDate = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const blankForm = (): FormData => ({
  visitDate: localDate(), pdvName: '', address: '', cnpj: '', responsible: '', phone: '',
  answers: { connectionsClean: '', labelsCorrect: '', customerSatisfied: '', customerContact: '', lastAsepsisDate: '', ticketNumber: '' },
});
const yesNo = (value: string | boolean | undefined) => value === true || value === 'true' ? 'Sim' : value === false || value === 'false' ? 'Não' : '—';

export const FieldAuditView: React.FC<{ user: AuthUser }> = ({ user }) => {
  const manager = user.role === 'ADMINISTRADOR' || user.role === 'SUPERVISOR';
  const [config, setConfig] = useState<AuditConfig>(DEFAULT_CONFIG);
  const [directoryDraft, setDirectoryDraft] = useState('');
  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [form, setForm] = useState<FormData>(blankForm());
  const [photos, setPhotos] = useState<PhotoUpload[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [pdvFilter, setPdvFilter] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    try {
      const [settings, result] = await Promise.all([
        apiFetch<{ config: AuditConfig; directory: string }>('/api/audit/config'),
        apiFetch<{ records: AuditRecord[] }>(`/api/audit/records?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&pdv=${encodeURIComponent(pdvFilter)}`),
      ]);
      setConfig({ ...DEFAULT_CONFIG, ...settings.config, questions: { ...DEFAULT_CONFIG.questions, ...settings.config.questions } });
      setDirectoryDraft(settings.directory);
      setRecords(result.records);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Falha ao carregar auditorias.');
    }
  };
  useEffect(() => { void load(); }, [from, to, pdvFilter]);

  const stats = useMemo(() => ({
    total: records.length,
    satisfied: records.filter((r) => r.answers.customerSatisfied === true || r.answers.customerSatisfied === 'true').length,
    dissatisfied: records.filter((r) => r.answers.customerSatisfied === false || r.answers.customerSatisfied === 'false').length,
  }), [records]);

  const choosePhotos = async (event: React.ChangeEvent<HTMLInputElement>, key: QuestionKey | 'document') => {
    const files = Array.from(event.target.files || []);
    const encoded = await Promise.all(files.map((file) => new Promise<PhotoUpload>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ name: `${key}:${file.name}`, type: file.type || 'image/jpeg', data: String(reader.result) });
      reader.onerror = () => reject(new Error('Não foi possível ler uma das fotos.'));
      reader.readAsDataURL(file);
    })));
    setPhotos((current) => [...current, ...encoded]);
    event.target.value = '';
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setMessage('');
    try {
      const result = await apiFetch<{ id: number }>('/api/audit/records', {
        method: 'POST', body: JSON.stringify({ ...form, attachments: photos }),
      });
      setForm(blankForm());
      setPhotos([]);
      setMessage(`Auditoria #${result.id} salva.`);
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Falha ao salvar auditoria.');
    } finally { setLoading(false); }
  };

  const edit = (record: AuditRecord) => {
    setForm({ id: record.id, visitDate: record.visitDate, pdvName: record.pdvName, address: record.address,
      cnpj: record.cnpj, responsible: record.responsible, phone: record.phone, answers: { ...record.answers } });
    setPhotos([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const exportXlsx = () => {
    const rows = records.map((r) => ({
      Data: r.visitDate, PDV: r.pdvName, Endereço: r.address, CNPJ: r.cnpj, Responsável: r.responsible, Telefone: r.phone,
      'Fachada (foto)': r.attachments.filter((a) => a.filename.startsWith('facade:')).map((a) => a.filename).join(', '),
      'Fachada adequada': yesNo(r.answers.facade), 'Produto (foto)': r.attachments.filter((a) => a.filename.startsWith('product:')).map((a) => a.filename).join(', '),
      'Produto adequado': yesNo(r.answers.product), 'Conexões (foto)': r.attachments.filter((a) => a.filename.startsWith('connections:')).map((a) => a.filename).join(', '),
      'Conexões adequadas': yesNo(r.answers.connections), 'Conexões limpas': yesNo(r.answers.connectionsClean),
      'Etiquetas (foto)': r.attachments.filter((a) => a.filename.startsWith('labels:')).map((a) => a.filename).join(', '),
      'Etiquetas no local correto': yesNo(r.answers.labelsCorrect), 'Cliente satisfeito': yesNo(r.answers.customerSatisfied),
      'Contato do cliente': r.answers.customerContact || '', 'Última assepsia': r.answers.lastAsepsisDate || '',
      Chamado: r.answers.ticketNumber || '',
      'Arquivos complementares': r.attachments.filter((a) => a.filename.startsWith('document:')).map((a) => a.filename).join(', '),
      'Registrado por': r.createdBy,
    }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), 'Auditorias');
    XLSX.writeFile(book, 'auditoria-campo-refrimaxx.xlsx');
  };

  const exportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFontSize(16);
    doc.text(config.companyName || 'Auditoria Campo', 14, 16);
    doc.setFontSize(10);
    doc.text(`Relatório: ${from || 'início'} a ${to || 'hoje'} · ${records.length} visita(s) · Satisfeitos: ${stats.satisfied}`, 14, 23);
    autoTable(doc, {
      startY: 28,
      head: [['Data', 'PDV', 'Endereço', 'CNPJ', 'Responsável', 'Telefone', 'Fachada', 'Produto', 'Conexões', 'Limpeza', 'Etiquetas', 'Local correto', 'Satisfeito', 'Contato', 'Assepsia', 'Chamado', 'Fotos / arquivos']],
      body: records.map((r) => [r.visitDate, r.pdvName, r.address, r.cnpj, r.responsible, r.phone, yesNo(r.answers.facade), yesNo(r.answers.product),
        yesNo(r.answers.connections), yesNo(r.answers.connectionsClean), yesNo(r.answers.labels), yesNo(r.answers.labelsCorrect),
        yesNo(r.answers.customerSatisfied), String(r.answers.customerContact || ''), String(r.answers.lastAsepsisDate || ''),
        String(r.answers.ticketNumber || ''), r.attachments.map((a) => a.filename).join(', ')]),
      styles: { fontSize: 6 },
    });
    doc.save('auditoria-campo-refrimaxx.pdf');
  };

  const saveConfig = async () => {
    try {
      await apiFetch('/api/audit/config', { method: 'PUT', body: JSON.stringify(config) });
      setMessage('Configurações da auditoria salvas.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Falha ao salvar configurações.'); }
  };
  const changeDirectory = async () => {
    try {
      const result = await apiFetch<{ directory: string }>('/api/audit/directory', {
        method: 'PUT', body: JSON.stringify({ directory: directoryDraft }),
      });
      setDirectoryDraft(result.directory);
      setMessage('Pasta da auditoria alterada; os dados anteriores foram preservados.');
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Falha ao alterar pasta.'); }
  };
  const createBackup = async () => {
    try {
      const result = await apiFetch<{ filename: string }>('/api/audit/backup', { method: 'POST' });
      setMessage(`Backup da auditoria criado: ${result.filename}`);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Falha ao criar backup.'); }
  };

  const field = (label: string, key: keyof FormData, type = 'text') => (
    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
      {label}<input type={type} value={String(form[key] || '')}
        onChange={(e) => setForm((v) => ({ ...v, [key]: e.target.value }))}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
    </label>
  );
  const answerField = (key: QuestionKey) => {
    const value = form.answers[key];
    if (['facade', 'product', 'connections', 'labels'].includes(key)) {
      return <div key={key} className="space-y-2">
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">{QUESTION_LABELS[key]}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" capture="environment" multiple onChange={(e) => void choosePhotos(e, key)}
            className="mt-1 block w-full text-xs file:mr-2 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-2 file:text-blue-700" />
        </label>
        <select value={String(value ?? '')} onChange={(e) => setForm((v) => ({ ...v, answers: { ...v.answers, [key]: e.target.value } }))}
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs">
          <option value="">Avaliação: selecione</option><option value="true">Sim</option><option value="false">Não</option>
        </select>
      </div>;
    }
    if (['connectionsClean', 'labelsCorrect', 'customerSatisfied'].includes(key)) {
      return <label key={key} className="block text-xs font-medium text-slate-600 dark:text-slate-300">{QUESTION_LABELS[key]}
        <select value={String(value ?? '')} onChange={(e) => setForm((v) => ({ ...v, answers: { ...v.answers, [key]: e.target.value } }))}
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm">
          <option value="">Selecione</option><option value="true">Sim</option><option value="false">Não</option>
        </select>
      </label>;
    }
    return <label key={key} className="block text-xs font-medium text-slate-600 dark:text-slate-300">{QUESTION_LABELS[key]}
      <input type={key === 'lastAsepsisDate' ? 'date' : 'text'} value={String(value ?? '')}
        onChange={(e) => setForm((v) => ({ ...v, answers: { ...v.answers, [key]: e.target.value } }))}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
    </label>;
  };

  return <div className="space-y-4">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div><h2 className="font-display text-xl font-bold">{config.companyName}</h2><p className="text-xs text-slate-500">Registros independentes de Estoque e Oficina</p></div>
      <div className="flex gap-2">
        <button onClick={exportPdf} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"><Download className="h-4 w-4" />PDF</button>
        <button onClick={exportXlsx} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"><FileSpreadsheet className="h-4 w-4" />Planilha</button>
      </div>
    </div>
    {message && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-800">{message}</div>}
    <div className="grid gap-3 sm:grid-cols-3">
      {[
        ['Visitas no filtro', stats.total], ['Clientes satisfeitos', stats.satisfied], ['Não satisfeitos', stats.dissatisfied],
      ].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-2xl font-bold">{value}</div>
      </div>)}
    </div>
    <form onSubmit={save} className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
      <h3 className="flex items-center gap-2 font-semibold"><MapPin className="h-4 w-4 text-blue-600" />Identificação do PDV</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {field('Data da visita', 'visitDate', 'date')}{field('Nome do PDV', 'pdvName')}{field('Endereço', 'address')}
        {field('CNPJ', 'cnpj')}{field('Nome do responsável', 'responsible')}{field('Telefone', 'phone')}
      </div>
      <h3 className="border-t border-slate-200 pt-4 font-semibold">Checklist da visita</h3>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(Object.keys(QUESTION_LABELS) as QuestionKey[]).filter((key) => config.questions[key]).map(answerField)}
      </div>
      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Arquivos complementares (PDF)
        <input type="file" accept="application/pdf" multiple onChange={(e) => void choosePhotos(e, 'document')}
          className="mt-1 block w-full text-xs file:mr-2 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-2 file:text-blue-700" />
      </label>
      {photos.length > 0 && <div className="flex flex-wrap gap-2">{photos.map((photo, i) =>
        <div key={`${photo.name}-${i}`} className="flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[11px]"><ImagePlus className="h-3 w-3" />{photo.name}
          <button type="button" onClick={() => setPhotos((p) => p.filter((_, n) => n !== i))} className="ml-1 text-red-600">×</button></div>)}</div>}
      <button disabled={loading} className="inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60" style={{ backgroundColor: 'var(--tec-button-bg)' }}>
        <Save className="h-4 w-4" />{loading ? 'Salvando…' : form.id ? 'Atualizar auditoria' : 'Salvar visita'}
      </button>
      {form.id && <button type="button" onClick={() => { setForm(blankForm()); setPhotos([]); }} className="ml-2 rounded-lg border px-4 py-2.5 text-sm">Cancelar edição</button>}
    </form>

    {manager && <details className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold"><Settings2 className="h-4 w-4" />Configurações da Auditoria</summary>
      <div className="mt-4 space-y-4">
        <label className="block text-xs">Nome / identificação do módulo
          <input value={config.companyName} onChange={(e) => setConfig((v) => ({ ...v, companyName: e.target.value }))}
            className="mt-1 w-full max-w-lg rounded-lg border bg-transparent px-3 py-2 text-sm" />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">{(Object.keys(QUESTION_LABELS) as QuestionKey[]).map((key) =>
          <label key={key} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={config.questions[key]}
            onChange={(e) => setConfig((v) => ({ ...v, questions: { ...v.questions, [key]: e.target.checked } }))} />{QUESTION_LABELS[key]}</label>)}</div>
        <button onClick={() => void saveConfig()} className="rounded-lg border px-3 py-2 text-xs">Salvar configuração</button>
        <button onClick={() => void createBackup()} className="ml-2 rounded-lg border px-3 py-2 text-xs">Criar backup independente</button>
        <div className="border-t pt-3">
          <div className="mb-1 text-xs font-medium">Pasta independente de dados e anexos</div>
          <div className="flex flex-col gap-2 sm:flex-row"><input value={directoryDraft} onChange={(e) => setDirectoryDraft(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border bg-transparent px-3 py-2 text-xs" />
            <button onClick={() => void changeDirectory()} className="rounded-lg border px-3 py-2 text-xs">Alterar pasta</button></div>
          <p className="mt-1 text-[11px] text-slate-500">Origem preservada; a aplicação copia dados existentes sem sobrescrever arquivos diferentes.</p>
        </div>
      </div>
    </details>}

    <section className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs">De<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 block rounded-lg border bg-transparent px-2 py-1.5" /></label>
        <label className="text-xs">Até<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 block rounded-lg border bg-transparent px-2 py-1.5" /></label>
        <label className="min-w-48 flex-1 text-xs">PDV<input value={pdvFilter} onChange={(e) => setPdvFilter(e.target.value)} placeholder="Filtrar por nome"
          className="mt-1 block w-full rounded-lg border bg-transparent px-2 py-1.5" /></label>
        <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-slate-500"><ShieldCheck className="h-3.5 w-3.5" />{records.length} registro(s)</span>
      </div>
      <div className="space-y-2">{records.map((record) => <article key={record.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><div className="font-semibold">{record.pdvName || 'PDV sem nome'} <span className="ml-1 text-xs font-normal text-slate-500">· {record.visitDate}</span></div>
            <div className="text-xs text-slate-500">{record.address} · {record.responsible} · {record.phone}</div>
            <div className="mt-1 text-xs">Cliente satisfeito: <strong>{yesNo(record.answers.customerSatisfied)}</strong> · Chamado: {String(record.answers.ticketNumber || '—')}</div>
          </div>
          <button onClick={() => edit(record)} className="rounded-lg border px-3 py-1.5 text-xs">Editar</button>
        </div>
        {record.attachments.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{record.attachments.map((attachment) =>
          <a key={attachment.id} href={buildAuthenticatedFileUrl(`/api/audit/attachments/${attachment.id}`)} target="_blank" rel="noreferrer"
            className="rounded-md bg-blue-50 px-2 py-1 text-[11px] text-blue-700">{attachment.filename}</a>)}</div>}
      </article>)}
      {!records.length && <div className="py-5 text-center text-xs text-slate-500">Nenhuma visita encontrada para os filtros.</div>}</div>
    </section>
  </div>;
};
