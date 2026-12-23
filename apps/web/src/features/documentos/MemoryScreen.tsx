/** Pinturas → Memória de cálculo: todas as contas do projeto, para consultar e corrigir. Sem preços. */
import { useMemo, useState } from 'react';
import { useParts } from '../../components/parts';
import { readOnlyReason } from '../measure/projects';
import { userName } from '../pk/identity';
import { listCatalog } from '../producao/catalogRepo';
import { docNumber, lockReason, today, updateLine } from '../producao/docRepo';
import { XLSX, clean, download } from '../producao/exportFiles';
import { EditLine, newer } from '../producao/LinesTable';
import { LineDetail, lineActions } from '../producao/Measures';
import { STATUS_LABEL, fmt, fmtDay, lineName } from '../producao/model';
import { useProdUi } from '../producao/prodUi';
import type { ProdDoc } from '../producao/types';
import { Note, btn, btnMain, input, useLive } from '../producao/ui';
import { useSyncStore } from '../sync/syncStore';
import { ALL, monthRange, monthsOf, projectLines } from './auto';
import { getLpu } from './docsRepo';
import { computeMemory, whyNot, type MemoGroup, type MemoRow } from './memory';
import { KIND_NOTE, buildMemoryXlsx } from './memoryExport';
import { PeriodSelect, periodText } from './Period';
import { norm } from './units';

export default function MemoryScreen({ project, docs }: { project: string; docs: ProdDoc[] }) {
  const p = useSyncStore((s) => s.projects.find((x) => x.id === project));
  const lpu = useLive(async () => (project ? ((await getLpu(project))?.data ?? null) : null), [project]);
  const { period, setPeriod, go } = useProdUi();
  const month = period ?? '';
  const range = useMemo(() => (month ? monthRange(month) : ALL), [month]);
  const lines = useMemo(() => projectLines(docs, project), [docs, project]);
  const months = useMemo(() => [today().slice(0, 7), ...(lpu ? monthsOf(lpu, lines) : lines.map((l) => l.date.slice(0, 7)))], [lpu, lines]);
  const [text, setText] = useState('');
  const groups = useMemo(() => {
    const all = lpu === undefined ? [] : computeMemory(lpu, lines, range);
    const words = norm(text).split(' ').filter(Boolean);
    if (!words.length) return all;
    // procura no artigo (fica inteiro) ou nas medições dele
    const has = (s: string) => words.every((w) => norm(s).includes(w));
    return all.map((g) => (has(`${g.code} ${g.title}`) ? g : { ...g, rows: g.rows.filter((r) => r.from && has(`${lineName(r.from.line)} ${r.from.line.zone} ${r.from.line.by} ${docNumber(r.from.doc)}`)) })).filter((g) => g.rows.length);
  }, [lpu, lines, range, text]);
  const { shown, more } = useParts(groups, `${project}|${month}|${text}`, 20);
  if (lpu === undefined) return null;
  if (!p) return <div className="mx-auto max-w-2xl p-3"><Note>A memória de cálculo é de uma empreitada. Escolha uma em cima.</Note></div>;

  const count = new Set(groups.flatMap((g) => g.rows.map((r) => r.id))).size;
  const exportXlsx = () => download(buildMemoryXlsx(groups, { project: p.name, period: periodText(month, range), range, by: userName() || '—', at: new Date() }), `${clean(`Memoria_de_calculo_${month || 'total'}_${p.name}`)}.xlsx`, XLSX);

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 pb-24">
      <section className="space-y-3 rounded-2xl border border-sky-800 bg-slate-900 p-4">
        <h2 className="text-lg font-semibold">Memória de cálculo</h2>
        <PeriodSelect label="Período" months={months} value={month} onChange={setPeriod} />
        <p className="text-xs text-slate-400">
          {lpu ? 'Por artigo da lista do projeto, com as mesmas quantidades do auto.' : 'Este projeto ainda não tem lista de preços: as contas vão por marcação, em área pintada (m²).'} Toque numa medição para ver o detalhe ou corrigir.
        </p>
        <div className={`grid gap-2 ${lpu ? 'sm:grid-cols-2' : ''}`}>
          <button className={btnMain} disabled={!!text || !groups.length} onClick={exportXlsx}>Exportar em Excel</button>
          {lpu && <button className={btn} onClick={() => go('auto')}>Auto de medições</button>}
        </div>
      </section>
      <input type="search" className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="Procurar artigo, marcação, local ou pessoa" aria-label="Procurar na memória de cálculo" />
      {groups.length ? <p className="px-1 text-xs text-slate-400">{count} linha(s) de cálculo</p> : <Note>{text ? 'Nada corresponde à procura.' : month ? 'Não há medições neste período.' : 'Ainda não há medições neste projeto. As que fizer no mapa aparecem aqui sozinhas.'}</Note>}
      {shown.map((g) => <Group key={g.key} g={g} month={!!month} partial={!!text} project={p.name} readOnly={readOnlyReason(p)} />)}
      {more}
    </div>
  );
}

function Group({ g, month, partial, project, readOnly }: { g: MemoGroup; month: boolean; partial: boolean; project: string; readOnly: string | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const { shown, more } = useParts(g.rows, g.key, 20);
  const total = month ? g.qty.period : g.qty.total;
  return (
    <section className="overflow-hidden rounded-xl border border-slate-700 bg-slate-900">
      <header className="flex items-start justify-between gap-3 bg-slate-800 p-3">
        <h3 className="min-w-0 text-sm font-semibold">
          {g.code && `${g.code} `}<span className="font-normal">{g.title}</span>
          {KIND_NOTE[g.kind] && <span className="block text-xs font-normal text-amber-300">{KIND_NOTE[g.kind]}</span>}
        </h3>
        <p className="shrink-0 text-right text-sm font-semibold text-sky-300">{fmt(total)} {g.unit}</p>
      </header>
      <ul>
        {shown.map((r) => <Row key={r.id} r={r} unit={g.unit} open={open === r.id} toggle={() => setOpen(open === r.id ? null : r.id)} project={project} readOnly={readOnly} />)}
      </ul>
      {more && <div className="px-3 pb-2">{more}</div>}
      {(month || partial) && <footer className="border-t border-slate-700 px-3 py-2 text-right text-xs text-slate-400">
        {partial && <span className="block">O total conta todas as medições do artigo, não só as mostradas.</span>}
        {month && <>Neste período <b className="text-slate-100">{fmt(g.qty.period)}</b> · anterior {fmt(g.qty.before)} · acumulado <b className="text-slate-100">{fmt(g.qty.total)}</b> {g.unit}</>}
      </footer>}
    </section>
  );
}

function Row({ r, unit, open, toggle, project, readOnly }: { r: MemoRow; unit: string; open: boolean; toggle: () => void; project: string; readOnly: string | null }) {
  const right = (
    <span className="shrink-0 text-right text-sm">
      {r.qty === null ? <span className="text-xs text-amber-300">não conta:<br />{whyNot(r.from!.line)}</span> : <b>{fmt(r.qty)} {unit}</b>}
    </span>
  );
  if (!r.from)
    return (
      <li className="flex items-start justify-between gap-3 border-t border-slate-800 px-3 py-2 first:border-0">
        <span className="min-w-0 text-sm">Quantidade escrita à mão<span className="block text-xs text-slate-400">{fmtDay(r.date)} · {r.entry!.by}{r.entry!.notes && ` · ${r.entry!.notes}`}</span></span>
        {right}
      </li>
    );
  const { line: l, doc } = r.from;
  return (
    <li className="border-t border-slate-800 first:border-0">
      <button className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left pointer-coarse:min-h-11" aria-expanded={open} onClick={toggle}>
        <span className="min-w-0">
          <span className="block text-sm">{r.calc}</span>
          <span className="block text-xs text-slate-400">{fmtDay(r.date)} · {lineName(l)}{l.zone && ` · ${l.zone}`}</span>
          <span className="block text-xs text-slate-500">{docNumber(doc)} · {STATUS_LABEL[doc.status]} · {l.by}</span>
        </span>
        {right}
      </button>
      {open && <Edit r={r} project={project} readOnly={readOnly} />}
    </li>
  );
}

function Edit({ r, project, readOnly }: { r: MemoRow; project: string; readOnly: string | null }) {
  const { line: l, doc } = r.from!;
  const [err, setErr] = useState('');
  const catalog = useLive(async () => new Map((await listCatalog()).map((c) => [c.id, c])), []);
  const run = (fn: () => Promise<unknown>) => {
    setErr('');
    void fn().catch((e: Error) => setErr(e.message));
  };
  const why = readOnly ?? lockReason(doc);
  return (
    <div className="border-t border-slate-800">
      <LineDetail l={l} doc={doc} project={project} item={catalog?.get(l.elementId)} canEdit={!why} onQty={(qty) => run(() => updateLine(doc.id, l.id, { qty }))} onOpen={useProdUi.getState().openDoc} />
      {err && <div className="p-2"><Note tone="error">{err}</Note></div>}
      {why ? <p className="px-3 pb-3 text-xs text-slate-400">{why}{!readOnly && ' Para corrigir, abra a folha.'}</p> : <EditLine l={l} a={lineActions(doc, run)} newer={newer(l, catalog)} />}
    </div>
  );
}
