/** Ecrã de produção: registos, painel, catálogo e empreitada, por cima do mapa. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { measureDb } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { useSyncStore } from '../sync/syncStore';
import CatalogTab from './CatalogTab';
import { ensureCatalog } from './catalogRepo';
import Dashboard from './Dashboard';
import DocEditor from './DocEditor';
import { canDecide, createDoc, docLines, docTitle } from './docRepo';
import { STATUSES, STATUS_LABEL, fmt, fmtDay, totals, type DocKind, type DocStatus } from './model';
import { isProdUnavailable } from './prodSync';
import { useProdUi } from './prodUi';
import SettingsTab from './SettingsTab';
import type { ProdDoc } from './types';
import { Note, StatusBadge, btn, btnMain, input, useLive } from './ui';

const TABS = [['registos', 'Registos'], ['painel', 'Painel'], ['catalogo', 'Catálogo'], ['empreitada', 'Empreitada']] as const;
type Tab = (typeof TABS)[number][0];
type StatusFilter = DocStatus | 'por-validar' | 'para-mim' | 'por-enviar' | 'eliminados' | '';

export default function ProductionScreen() {
  const close = useProdUi((s) => s.close);
  const docId = useProdUi((s) => s.docId);
  const openDoc = useProdUi((s) => s.openDoc);
  const { projects, activeProject, user, configured, last } = useSyncStore();
  const [tab, setTab] = useState<Tab>('registos');
  const [project, setProject] = useState(activeProject);
  const [status, setStatus] = useState<StatusFilter>('');
  const docs = useLive(() => measureDb.prodDocs.toArray(), []);
  const body = useRef<HTMLDivElement>(null);
  const usable = projects.filter((p) => !p.deletedAt);

  useEffect(() => void ensureCatalog(), []);
  useEffect(() => void body.current?.scrollTo(0, 0), [docId, tab]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !(e.target as HTMLElement).closest('input,textarea,select') && (docId ? openDoc(null) : close());
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [docId, openDoc, close]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Produção" className="fixed inset-0 z-50 flex flex-col bg-slate-950 [color-scheme:dark] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-slate-100">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        <h1 className="font-semibold">Produção</h1>
        <select className={`${input} ml-auto !w-auto max-w-[55%] truncate`} aria-label="Empreitada" value={project} disabled={!!docId} onChange={(e) => setProject(e.target.value)}>
          <option value="">Todas as empreitadas</option>
          {usable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button className={btn} onClick={close} aria-label="Fechar e voltar ao mapa">✕</button>
      </header>
      {!docId && (
        <nav className="grid shrink-0 grid-cols-4 border-b border-slate-700 bg-slate-900" role="tablist" aria-label="Áreas da produção">
          {TABS.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={`border-b-2 py-2.5 text-xs sm:text-sm ${tab === k ? 'border-sky-500 font-semibold text-sky-300' : 'border-transparent text-slate-400'}`} onClick={() => setTab(k)}>{l}</button>
          ))}
        </nav>
      )}
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {user && last && isProdUnavailable() && (
          <div className="p-3 pb-0"><Note tone="warn">A base central ainda não tem o módulo de produção (falta aplicar a migração 0015). O que registar fica guardado só neste aparelho e será enviado depois.</Note></div>
        )}
        {configured && !user && <div className="p-3 pb-0"><Note>Está a trabalhar só neste aparelho. Entre na base central para enviar, submeter e validar.</Note></div>}
        {docId ? (
          <DocEditor key={docId} id={docId} onBack={() => openDoc(null)} onOpen={openDoc} />
        ) : tab === 'registos' ? (
          <DocList docs={docs} project={project} status={status} setStatus={setStatus} onOpen={openDoc} />
        ) : tab === 'painel' ? (
          <Dashboard docs={docs ?? []} projects={projects} project={project} onStatus={(s) => {
            setStatus(s);
            setTab('registos');
          }} />
        ) : tab === 'catalogo' ? (
          <CatalogTab />
        ) : (
          <SettingsTab key={project} project={usable.find((p) => p.id === project)} />
        )}
      </div>
    </div>
  );
}

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function DocList({ docs, project, status, setStatus, onOpen }: { docs: ProdDoc[] | undefined; project: string; status: StatusFilter; setStatus: (s: StatusFilter) => void; onOpen: (id: string) => void }) {
  const projects = useSyncStore((s) => s.projects);
  const settings = useLive(async () => new Map((await measureDb.prodSettings.toArray()).map((s) => [s.projectId, s])), []);
  const [kind, setKind] = useState<DocKind | ''>('');
  const [q, setQ] = useState('');
  const [date, setDate] = useState('');
  const [err, setErr] = useState('');
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const mineCount = (docs ?? []).filter((d) => !d.deletedAt && (!project || d.projectId === project) && canDecide(d, settings?.get(d.projectId))).length;
  const list = useMemo(() => {
    const words = norm(q).split(/\s+/).filter(Boolean);
    return (docs ?? [])
      .filter((d) => {
        if (status === 'eliminados' ? !d.deletedAt : d.deletedAt) return false;
        if ((project && d.projectId !== project) || (kind && d.kind !== kind) || (date && d.data.date !== date)) return false;
        if (status === 'por-validar' && !['submetido', 'em-validacao', 'validado'].includes(d.status)) return false;
        if (status === 'para-mim' && !canDecide(d, settings?.get(d.projectId))) return false;
        if (status === 'por-enviar' && !d.opId && !d.pendingSubmit && !d.conflict) return false;
        if (STATUSES.includes(status as DocStatus) && d.status !== status) return false;
        // pesquisa por número, local, equipa, cliente e tipo de marcação
        const text = norm([docTitle(d), d.data.local, d.data.chefe, d.data.cliente, names.get(d.projectId), ...d.data.lines.flatMap((l) => [l.name, l.code, l.group, l.zone])].join(' '));
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => b.data.date.localeCompare(a.data.date) || b.createdAt.localeCompare(a.createdAt));
  }, [docs, project, kind, status, date, q, names, settings]);

  const ro = readOnlyReason(projects.find((p) => p.id === project));
  const create = (k: DocKind) =>
    void createDoc(project, k).then(
      (d) => onOpen(d.id),
      (e: Error) => setErr(e.message),
    );

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 pb-24">
      <div className="grid grid-cols-2 gap-2">
        <button className={`${btnMain} py-3`} disabled={!project || !!ro} onClick={() => create('diario')}>+ Novo diário</button>
        <button className={`${btnMain} py-3`} disabled={!project || !!ro} onClick={() => create('folha')}>+ Nova folha</button>
      </div>
      {!project && <p className="text-xs text-slate-400">Para criar um registo, escolha primeiro a empreitada, em cima.</p>}
      {ro && <Note tone="warn">{ro}</Note>}
      {err && <Note tone="error">{err}</Note>}
      {mineCount > 0 && status !== 'para-mim' && (
        <button className="w-full rounded-xl border border-sky-700 bg-sky-950 p-3 text-left text-sm" onClick={() => setStatus('para-mim')}>{mineCount} registo(s) à espera da sua validação ›</button>
      )}
      <input type="search" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar: número, local, equipa, marcação…" aria-label="Procurar registos" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <select className={input} value={kind} aria-label="Tipo de registo" onChange={(e) => setKind(e.target.value as DocKind | '')}>
          <option value="">Tudo</option>
          <option value="diario">Diários</option>
          <option value="folha">Folhas</option>
        </select>
        <select className={input} value={status} aria-label="Estado" onChange={(e) => setStatus(e.target.value as StatusFilter)}>
          <option value="">Qualquer estado</option>
          <option value="para-mim">À minha espera</option>
          <option value="por-validar">Por validar</option>
          <option value="por-enviar">Por enviar</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          <option value="eliminados">Eliminados</option>
        </select>
        <input type="date" className={`${input} col-span-2 sm:col-span-1`} value={date} aria-label="Data" onChange={(e) => setDate(e.target.value)} />
      </div>
      {docs && !list.length && <Note>{docs.length ? 'Nenhum registo corresponde à procura.' : 'Ainda não há registos. Crie um diário para a produção do dia, ou uma folha de medições.'}</Note>}
      <ul className="space-y-2">
        {list.map((d) => {
          const t = totals(docLines(d, docs!).every);
          return (
            <li key={d.id}>
              <button className="w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-left hover:border-slate-500" onClick={() => onOpen(d.id)}>
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-medium leading-tight">{docTitle(d)}</span>
                  <StatusBadge s={d.status} />
                </span>
                <span className="mt-1 block text-xs text-slate-400">{[fmtDay(d.data.date), d.data.chefe, d.data.local, project ? '' : names.get(d.projectId)].filter(Boolean).join(' · ')}</span>
                <span className="mt-1 flex items-center justify-between gap-2 text-sm">
                  <span><b>{fmt(t.total)} m²</b> <span className="text-xs text-slate-400">{t.lines} medição(ões)</span></span>
                  {d.conflict ? <span className="text-xs text-amber-300">● duas versões</span> : d.syncError ? <span className="text-xs text-red-300">● recusado</span> : d.pendingSubmit ? <span className="text-xs text-amber-300">● submissão por enviar</span> : d.opId ? <span className="text-xs text-amber-300">● por enviar</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
