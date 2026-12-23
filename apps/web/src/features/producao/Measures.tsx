/** Pinturas → Medições: todas as medições de sinalização, separadas em Manual e Spray. */
import { useMemo, useState } from 'react';
import { measureDb } from '../measure/db';
import { zoomTo } from '../measure/MeasurePanel';
import { useMeasureStore } from '../measure/measureStore';
import { readOnlyReason } from '../measure/projects';
import { useSyncStore } from '../sync/syncStore';
import { listCatalog } from './catalogRepo';
import { docNumber, lockReason, refreshLine, removeLine, setPosition, updateLine } from './docRepo';
import ClearAll from '../measure/ClearAll';
import { clearLines, looseLines, undoClear } from './looseClear';
import LinesTable, { type LineActions } from './LinesTable';
import { CATEGORIES, POSITION_LABEL, STATUS_LABEL, TYPE_LABEL, categoryOf, configOf, fmt, fmtDay, fmtFactor, hasPosition, lineArea, lineName, measuredOf, passes, qtyText, roundQty, totals, type CatalogItem, type Category, type MarkType, type ProdLine } from './model';
import { usePaintFlow } from './paintFlow';
import { measuredQty } from './paintTools';
import { useProdUi } from './prodUi';
import { NO_FILTER, dashRows } from './prodStats';
import type { ProdDoc } from './types';
import { Note, btn, btnMain, input, useLive } from './ui';

/** Corrigir ou retirar uma medição de uma folha que ainda se pode alterar. */
export const lineActions = (d: ProdDoc, run: (fn: () => Promise<unknown>) => unknown): LineActions => ({
  update: (id, p) => void run(() => updateLine(d.id, id, p)),
  remove: (id) => confirm('Retirar esta medição das Pinturas? Fica registado no histórico. A medida no mapa não é apagada.') && void run(() => removeLine(d.id, id)),
  position: (id, p) => void run(() => setPosition(d.id, id, p)),
  refresh: (id, c) => void run(() => refreshLine(d.id, id, c)),
});

export default function Measures({ docs, project }: { docs: ProdDoc[]; project: string }) {
  const projects = useSyncStore((s) => s.projects);
  const { close, openDoc } = useProdUi.getState();
  const [type, setType] = useState<MarkType | ''>('');
  const [cat, setCat] = useState<Category | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const catalog = useLive(async () => new Map((await listCatalog()).map((c) => [c.id, c])), []);
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const rows = useMemo(
    () =>
      dashRows(docs, { ...NO_FILTER, project, from, to })
        .filter((r) => !cat || categoryOf(r.line) === cat)
        .sort((a, b) => b.line.at.localeCompare(a.line.at)),
    [docs, project, from, to, cat],
  );
  const docOf = useMemo(() => new Map(rows.map((r) => [r.line.id, r.doc])), [rows]);
  const t = useMemo(() => totals(rows.map((r) => r.line)), [rows]);
  const shown = useMemo(() => rows.filter((r) => !type || r.line.type === type), [rows, type]);
  const loose = useMemo(() => looseLines(shown), [shown]);
  const drawing = useMeasureStore((s) => !!s.draft);
  const filtered = !!(from || to || cat);
  const name = (id: string) => names.get(id)?.name ?? '—';

  const run = async (fn: () => Promise<unknown>) => {
    setErr('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  /** Só se altera aqui o que ainda está em rascunho; o resto corrige-se na folha, com motivo. */
  const actions = (l: ProdLine): LineActions | undefined => {
    const d = docOf.get(l.id);
    if (!d || lockReason(d) || readOnlyReason(names.get(d.projectId))) return undefined;
    return lineActions(d, run);
  };
  const exportAs = (format: 'pdf' | 'xlsx') =>
    void run(async () => {
      const { exportSheet } = await import('./exportFiles');
      await exportSheet(shown.map((r) => ({ ...r, project: name(r.doc.projectId) })), { from, to }, format);
    });

  const exportModel = () =>
    void run(async () => {
      const { exportFolha } = await import('./exportFiles');
      await exportFolha(shown.map((r) => ({ ...r, project: name(r.doc.projectId) })), { from, to });
    });

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 pb-24">
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Tipo de pintura">
        {([['manual', 'Manual', t.manual], ['spray', 'Spray', t.spray], ['', 'Total geral', t.total]] as const).map(([k, l, v]) => (
          <button key={l} aria-pressed={type === k} onClick={() => setType(k)} className={`rounded-xl border p-2.5 text-left ${type === k ? 'border-sky-500 bg-sky-950' : 'border-slate-700 bg-slate-900'}`}>
            <span className="block text-xs text-slate-400">{l}</span>
            <span className="block font-semibold sm:text-lg">{fmt(v)} m²</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <label className="block min-w-0 text-xs text-slate-400">
          De
          <input type="date" className={`${input} mt-1`} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="block min-w-0 text-xs text-slate-400">
          Até
          <input type="date" className={`${input} mt-1`} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="col-span-2 block min-w-0 text-xs text-slate-400 sm:col-span-1">
          Categoria
          <select className={`${input} mt-1`} value={cat} onChange={(e) => setCat(e.target.value as Category | '')}>
            <option value="">Todas</option>
            {(Object.keys(CATEGORIES) as Category[]).map((c) => <option key={c} value={c}>{CATEGORIES[c]}</option>)}
          </select>
        </label>
      </div>
      {filtered && <button className="text-xs text-sky-300 underline" onClick={() => (setFrom(''), setTo(''), setCat(''))}>Limpar filtros</button>}
      {err && <Note tone="error">{err}</Note>}
      {t.pending > 0 && <Note tone="warn">{t.pending} medição(ões) com o fator pendente de configuração não entram nos totais.</Note>}

      <button
        className={`${btnMain} w-full py-3`}
        onClick={() => {
          close();
          usePaintFlow.getState().setMenu(true);
        }}
      >
        + Medir no mapa
      </button>
      {shown.length > 0 && (
        <LinesTable
          lines={shown.map((r) => r.line)}
          catalog={catalog}
          actions={actions}
          meta={(l) => [fmtDay(docOf.get(l.id)!.data.date), project ? '' : name(docOf.get(l.id)!.projectId)].filter(Boolean).join(' · ')}
          detail={(l) => {
            const d = docOf.get(l.id)!;
            return <LineDetail l={l} doc={d} project={name(d.projectId)} item={catalog?.get(l.elementId)} canEdit={!!actions(l)} onQty={(qty) => void run(() => updateLine(d.id, l.id, { qty }))} onOpen={openDoc} />;
          }}
        />
      )}
      <ClearAll
        count={loose.length}
        label={project ? 'Apagar todas' : 'Apagar todas as avulsas'}
        hint={`Medições avulsas, sem projeto${filtered || type ? ' (só as mostradas)' : ''}. Apaga também as linhas e áreas no mapa. Pode desfazer. As folhas já submetidas não mudam.`}
        busy={drawing ? 'Acabe ou cancele primeiro a medição em curso no mapa.' : null}
        clear={async () => {
          const done = await clearLines(loose);
          if (done.measurementIds.includes(useMeasureStore.getState().selectedId ?? '')) useMeasureStore.getState().select(null);
          await useMeasureStore.getState().load();
          return done;
        }}
        undo={async (done) => {
          await undoClear(done);
          await useMeasureStore.getState().load();
        }}
        size={(done) => done.lines.length}
        reset={project}
      />
      {shown.length > 0 ? (
        <section className="space-y-2 rounded-xl border border-slate-700 bg-slate-900 p-3">
          <h3 className="font-semibold">Folha de Medição</h3>
          <p className="text-xs text-slate-400">Com as {shown.length} medição(ões) mostradas{type ? ` (${TYPE_LABEL[type]})` : ''}.</p>
          <button className={`${btnMain} w-full`} disabled={busy} onClick={exportModel}>Folha da empresa (Excel)</button>
          <div className="grid grid-cols-2 gap-2">
            <button className={btn} disabled={busy} onClick={() => exportAs('pdf')}>Exportar PDF</button>
            <button className={btn} disabled={busy} onClick={() => exportAs('xlsx')}>Excel detalhado</button>
          </div>
        </section>
      ) : (
        <Note>{rows.length && type ? `Não há medições de pintura ${TYPE_LABEL[type]}.` : filtered ? 'Não há medições com estes filtros.' : 'Ainda não há medições. No mapa, toque em Medir e escolha o tipo de sinalização.'}</Note>
      )}
    </div>
  );
}

export function LineDetail({ l, doc, project, item, canEdit, onQty, onOpen }: { l: ProdLine; doc: ProdDoc; project: string; item?: CatalogItem; canEdit: boolean; onQty: (q: number) => void; onOpen: (id: string) => void }) {
  const m = useLive(async () => (l.measurementId ? (await measureDb.measurements.get(l.measurementId)) ?? null : null), [l.measurementId]);
  const now = m && !m.deletedAt ? roundQty(measuredQty(m).value) : null;
  const showOnMap = async () => {
    if (!m) return;
    if (useSyncStore.getState().activeProject !== m.projectId) await useSyncStore.getState().setActive(m.projectId);
    await useMeasureStore.getState().load();
    useProdUi.getState().close();
    useMeasureStore.getState().select(m.id);
    zoomTo(m);
  };
  const config = l.config ?? (item ? configOf(item) : '');
  const rows: [string, string][] = [
    ['Data', new Date(l.at).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' })],
    ['Empreitada', project],
    ['Localização', l.zone || doc.data.local || '—'],
    ['Tipo de pintura', TYPE_LABEL[l.type]],
    ['Código RST', l.code || 'sem código'],
    ['Grupo', l.group],
    ['Designação', lineName(l)],
    ['Configuração', config || '—'],
    ...(hasPosition(l) ? ([['Posição', l.position ? POSITION_LABEL[l.position] : 'não indicada (conta uma vez)']] as [string, string][]) : []),
    ['Quantidade', l.position === 'guias' ? `${qtyText(l)} = ${fmt(l.qty, 0)} ${l.unit}` : l.bars ? `${qtyText(l)} = ${fmt(l.qty)} ${l.unit}` : qtyText(l)],
    ['Fator aplicado', fmtFactor(l.factor)],
    ['Área pintada', l.factor === null ? 'fator pendente' : `${fmt(lineArea(l))} m²`],
    ['Registada por', l.by],
  ];
  return (
    <div className="space-y-2 bg-slate-800/40 p-2.5 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-xs leading-5 text-slate-400">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {now !== null && l.partOf !== undefined && now !== l.partOf && (
        <Note tone="warn">O percurso no mapa tem agora {fmt(now, 0)} m; quando esta medição foi feita tinha {fmt(l.partOf, 0)} m. Confirme o comprimento deste tipo de eixo.</Note>
      )}
      {now !== null && l.partOf === undefined && now !== measuredOf(l) && (
        <Note tone="warn">
          A medida no mapa é agora de {fmt(now, 0)} {l.unit}. Esta medição mantém {fmt(measuredOf(l), 0)} {l.unit}{l.position === 'guias' && ' em cada guia'}.{' '}
          {canEdit && <button className="underline" onClick={() => onQty(now * passes(l.position))}>Usar a medida do mapa</button>}
        </Note>
      )}
      {m?.deletedAt && <Note>A medida foi apagada do mapa. A medição de pintura mantém-se.</Note>}
      <div className="grid grid-cols-2 gap-2">
        <button className={btn} disabled={!m || !!m.deletedAt} onClick={() => void showOnMap()}>
          {!l.measurementId ? 'Sem medida no mapa' : m === null ? 'Mapa: ainda não recebida' : 'Ver no mapa'}
        </button>
        <button className={btn} onClick={() => onOpen(doc.id)}>Folha {docNumber(doc)} · {STATUS_LABEL[doc.status]}</button>
      </div>
    </div>
  );
}
