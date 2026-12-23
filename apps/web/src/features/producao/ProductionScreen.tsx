/**
 * Ecrã Pinturas, por cima do mapa: Medições e Registo Diário. O que é de escritório (folhas e
 * validação, painel, catálogo, dados da empreitada) fica em "Mais opções".
 */
import { useParts } from '../../components/parts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { measureDb } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { useSyncStore } from '../sync/syncStore';
import { seesPrices } from '../documentos/access';
import AutoScreen from '../documentos/AutoScreen';
import DocumentsScreen from '../documentos/DocumentsScreen';
import { getLpu } from '../documentos/docsRepo';
import MemoryScreen from '../documentos/MemoryScreen';
import { articles } from '../documentos/lpuParse';
import CatalogTab from './CatalogTab';
import { ensureCatalog } from './catalogRepo';
import Dashboard from './Dashboard';
import DocEditor from './DocEditor';
import { canDecide, createDoc, docLines, docTitle } from './docRepo';
import { STATUSES, STATUS_LABEL, fmt, fmtDay, isVoid, totals, type DocKind, type DocStatus } from './model';
import Measures from './Measures';
import { isProdUnavailable } from './prodSync';
import { useProdUi, type ProdView } from './prodUi';
import SettingsTab from './SettingsTab';
import type { ProdDoc } from './types';
import { Note, StatusBadge, btn, btnMain, input, useLive } from './ui';

const TITLE: Record<ProdView, string> = { inicio: 'Pinturas', medicoes: 'Medições', diarios: 'Registo Diário', registos: 'Folhas e validação', painel: 'Painel', catalogo: 'Catálogo', empreitada: 'Empreitada', documentos: 'Documentos', auto: 'Auto', memoria: 'Memória' };
type StatusFilter = DocStatus | 'por-validar' | 'para-mim' | 'por-enviar' | 'eliminados' | '';

export default function ProductionScreen() {
  const close = useProdUi((s) => s.close);
  const docId = useProdUi((s) => s.docId);
  const openDoc = useProdUi((s) => s.openDoc);
  const tab = useProdUi((s) => s.view);
  const setTab = useProdUi((s) => s.go);
  const { projects, activeProject, user, configured, last } = useSyncStore();
  const [project, setProject] = useState(activeProject);
  useEffect(() => setProject(activeProject), [activeProject]);
  const [status, setStatus] = useState<StatusFilter>('');
  const docs = useLive(() => measureDb.prodDocs.toArray(), []);
  const body = useRef<HTMLDivElement>(null);
  const usable = projects.filter((p) => !p.deletedAt);

  useEffect(() => void ensureCatalog(), []);
  useEffect(() => void body.current?.scrollTo(0, 0), [docId, tab]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !(e.target as HTMLElement).closest('input,textarea,select') && (docId ? openDoc(null) : tab !== 'inicio' ? setTab('inicio') : close());
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [docId, tab, setTab, openDoc, close]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Pinturas" className="fixed inset-0 z-50 flex flex-col bg-slate-950 [color-scheme:dark] pb-[var(--rm-safe-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-slate-100">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        {!docId && tab !== 'inicio' && <button className={btn} onClick={() => setTab('inicio')} aria-label="Voltar a Pinturas">←</button>}
        <h1 className="min-w-0 truncate font-semibold">{TITLE[tab]}</h1>
        <select className={`${input} ml-auto !w-auto max-w-[45%] truncate sm:max-w-[55%]`} aria-label="Empreitada" value={project} disabled={!!docId} onChange={(e) => {
          setProject(e.target.value);
          // uma empreitada = um projeto: o mapa passa a mostrar as medições e os desenhos dela
          if (e.target.value) void useSyncStore.getState().setActive(e.target.value);
        }}>
          <option value="">Todas as empreitadas</option>
          {usable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button className={btn} onClick={close} aria-label="Fechar e voltar ao mapa">✕</button>
      </header>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {user && last && isProdUnavailable() && (
          <div className="p-3 pb-0"><Note tone="warn">A base central ainda não tem o módulo Pinturas (falta aplicar a migração 0015). O que registar fica guardado só neste aparelho e será enviado depois.</Note></div>
        )}
        {configured && !user && <div className="p-3 pb-0"><Note>Está a trabalhar só neste aparelho. Entre na base central para enviar, submeter e validar.</Note></div>}
        {docId ? (
          <DocEditor key={docId} id={docId} onBack={() => openDoc(null)} onOpen={openDoc} />
        ) : tab === 'inicio' ? (
          <Home docs={docs ?? []} project={project} go={setTab} />
        ) : tab === 'medicoes' ? (
          <Measures docs={docs ?? []} project={project} />
        ) : tab === 'registos' || tab === 'diarios' ? (
          <DocList key={tab} only={tab === 'diarios' ? 'diario' : undefined} docs={docs} project={project} status={status} setStatus={setStatus} onOpen={openDoc} />
        ) : tab === 'painel' ? (
          <Dashboard docs={docs ?? []} projects={projects} project={project} onStatus={(s) => {
            setStatus(s);
            setTab('registos');
          }} />
        ) : tab === 'catalogo' ? (
          <CatalogTab />
        ) : tab === 'documentos' ? (
          <DocumentsScreen docs={docs ?? []} project={project} onProject={setProject} />
        ) : tab === 'auto' ? (
          <AutoScreen docs={docs ?? []} project={project} />
        ) : tab === 'memoria' ? (
          <MemoryScreen key={project} docs={docs ?? []} project={project} />
        ) : (
          <SettingsTab key={project} project={usable.find((p) => p.id === project)} />
        )}
      </div>
    </div>
  );
}

/** As áreas de Pinturas e, à parte, o que só se usa de vez em quando. */
function Home({ docs, project, go }: { docs: ProdDoc[]; project: string; go: (v: ProdView) => void }) {
  const mine = docs.filter((d) => !d.deletedAt && (!project || d.projectId === project));
  const t = totals(mine.filter((d) => !isVoid(d.status)).flatMap((d) => d.data.lines));
  const diaries = mine.filter((d) => d.kind === 'diario').length;
  const p = useSyncStore((s) => s.projects.find((x) => x.id === project));
  const lpu = useLive(async () => (project ? ((await getLpu(project)) ?? null) : null), [project]);
  const edits = useLive(async () => !project || seesPrices(p, await measureDb.prodSettings.get(project)), [project, p]);
  const cards: [ProdView, string, string, string][] = [
    ['medicoes', 'Medições', 'Sinalização medida no mapa: Manual e Spray', `${fmt(t.total)} m² em ${t.lines} medição(ões)`],
    ['diarios', 'Registo Diário', 'Trabalhadores, viaturas, materiais e produção do dia', `${diaries} registo(s)`],
    ...(lpu ? ([['auto', 'Auto de medições', 'A lista do projeto, preenchida pelas medições', `${articles(lpu.data.items).length} artigo(s)`]] as [ProdView, string, string, string][]) : []),
    ['memoria', 'Memória de cálculo', 'Como se chega a cada quantidade, medição a medição', `${t.lines} medição(ões)`],
    ['documentos', 'Documentos', 'Lista de preços unitários (LPU) do projeto', lpu ? lpu.data.file.name : edits ? 'Carregar um ficheiro' : 'Ainda sem lista'],
  ];
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-3 pb-24">
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map(([v, title, hint, info]) => (
          <button key={v} onClick={() => go(v)} className="min-h-32 rounded-2xl border border-sky-800 bg-slate-900 p-4 text-left hover:border-sky-500">
            <span className="block text-xl font-semibold">{title} <span aria-hidden className="text-sky-400">›</span></span>
            <span className="mt-1 block text-sm text-slate-400">{hint}</span>
            <span className="mt-3 block truncate text-sm font-semibold text-sky-300">{info}</span>
          </button>
        ))}
      </div>
      <details className="rounded-xl border border-slate-800">
        <summary className="cursor-pointer px-3 py-3 text-sm text-slate-400">Mais opções</summary>
        <div className="grid grid-cols-2 gap-2 p-3 pt-0">
          {(['registos', 'painel', 'catalogo', 'empreitada'] as const).map((v) => <button key={v} className={btn} onClick={() => go(v)}>{TITLE[v]}</button>)}
        </div>
      </details>
    </div>
  );
}

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function DocList({ only, docs, project, status, setStatus, onOpen }: { only?: DocKind; docs: ProdDoc[] | undefined; project: string; status: StatusFilter; setStatus: (s: StatusFilter) => void; onOpen: (id: string) => void }) {
  const projects = useSyncStore((s) => s.projects);
  const settings = useLive(async () => new Map((await measureDb.prodSettings.toArray()).map((s) => [s.projectId, s])), []);
  const [kind, setKind] = useState<DocKind | ''>(only ?? '');
  const [q, setQ] = useState('');
  const [date, setDate] = useState('');
  const [err, setErr] = useState('');
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const mineCount = (docs ?? []).filter((d) => !d.deletedAt && (!project || d.projectId === project) && (!only || d.kind === only) && canDecide(d, settings?.get(d.projectId))).length;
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
  const { shown, more } = useParts(list, [project, kind, status, date, q].join('|'));

  const ro = readOnlyReason(projects.find((p) => p.id === project));
  const creating = useRef(false); // toque duplo: um só registo
  const create = (k: DocKind) => {
    if (creating.current) return;
    creating.current = true;
    void createDoc(project, k)
      .then(
        (d) => onOpen(d.id),
        (e: Error) => setErr(e.message),
      )
      .finally(() => (creating.current = false));
  };

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 pb-24">
      <div className={`grid gap-2 ${only ? '' : 'grid-cols-2'}`}>
        <button className={`${btnMain} py-3`} disabled={!project || !!ro} onClick={() => create('diario')}>+ Novo registo diário</button>
        {!only && <button className={`${btnMain} py-3`} disabled={!project || !!ro} onClick={() => create('folha')}>+ Nova folha</button>}
      </div>
      {!project && <p className="text-xs text-slate-400">Para criar um registo, escolha primeiro a empreitada, em cima.</p>}
      {ro && <Note tone="warn">{ro}</Note>}
      {err && <Note tone="error">{err}</Note>}
      {mineCount > 0 && status !== 'para-mim' && (
        <button className="w-full rounded-xl border border-sky-700 bg-sky-950 p-3 text-left text-sm" onClick={() => setStatus('para-mim')}>{mineCount} registo(s) à espera da sua validação ›</button>
      )}
      <input type="search" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar: número, local, equipa, marcação…" aria-label="Procurar registos" />
      <div className={`grid grid-cols-2 gap-2 ${only ? '' : 'sm:grid-cols-3'}`}>
        {!only && (
          <select className={input} value={kind} aria-label="Tipo de registo" onChange={(e) => setKind(e.target.value as DocKind | '')}>
            <option value="">Tudo</option>
            <option value="diario">Registos diários</option>
            <option value="folha">Folhas de medição</option>
          </select>
        )}
        <select className={input} value={status} aria-label="Estado" onChange={(e) => setStatus(e.target.value as StatusFilter)}>
          <option value="">Qualquer estado</option>
          <option value="para-mim">À minha espera</option>
          <option value="por-validar">Por validar</option>
          <option value="por-enviar">Por enviar</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          <option value="eliminados">Eliminados</option>
        </select>
        <input type="date" className={only ? input : `${input} col-span-2 sm:col-span-1`} value={date} aria-label="Data" onChange={(e) => setDate(e.target.value)} />
      </div>
      {docs && !list.length && <Note>{docs.some((d) => !only || d.kind === only) ? 'Nenhum registo corresponde à procura.' : 'Ainda não há registos. Toque em “+ Novo registo diário”.'}</Note>}
      <ul className="space-y-2">
        {shown.map((d) => {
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
      {more}
    </div>
  );
}
