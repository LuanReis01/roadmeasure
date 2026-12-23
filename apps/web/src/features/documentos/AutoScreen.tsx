/** Auto de medições do projeto: a lista de preços, preenchida pelas medições das folhas. */
import { useMemo, useState } from 'react';
import { useParts } from '../../components/parts';
import { measureDb } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { userName } from '../pk/identity';
import { docNumber, today } from '../producao/docRepo';
import { XLSX, clean, download } from '../producao/exportFiles';
import { STATUS_LABEL, fmt, fmtDay, lineName, parseQty } from '../producao/model';
import { useProdUi } from '../producao/prodUi';
import type { ProdDoc } from '../producao/types';
import { Note, btn, btnMain, input, useLive } from '../producao/ui';
import { useSyncStore } from '../sync/syncStore';
import { isRealProject, priceViewers, seesPrices } from './access';
import { ALL, computeAuto, monthRange, monthsOf, projectLines, type Auto, type AutoRow, type Unlinked } from './auto';
import { buildAutoXlsx } from './autoExport';
import { docId, editLpu } from './docsRepo';
import ItemForm from './ItemForm';
import { Chips, othersOf } from './LpuImport';
import type { LpuData, LpuItem } from './lpuModel';
import { eur, eurUnit } from './money';
import { PeriodSelect, periodText } from './Period';
import { ArticlePicker, MarkPicker, itemName } from './pickers';
import { suggestion, type Mark } from './suggest';
import { norm } from './units';
import { useMarks } from './useMarks';

const q = (v: number, unit: string) => `${fmt(v)} ${unit}`;

export default function AutoScreen({ project, docs }: { project: string; docs: ProdDoc[] }) {
  const p = useSyncStore((s) => s.projects.find((x) => x.id === project));
  const data = useLive(async () => ({ set: await measureDb.prodSettings.get(project), doc: await measureDb.projDocs.get(docId(project)) }), [project]);
  if (!data) return null;
  const go = useProdUi.getState().go;
  const edits = seesPrices(p, data.set);
  if (!isRealProject(p) || !data.doc || data.doc.deletedAt)
    return (
      <div className="mx-auto max-w-2xl space-y-3 p-3">
        <Note>{isRealProject(p) ? `Este projeto ainda não tem auto de medições: falta a lista de preços unitários (LPU).${edits ? ' Carregue-a em Documentos.' : ''}` : 'O auto de medições é de um projeto. Escolha um em cima, ou crie-o em Documentos.'}</Note>
        <button className={`${btnMain} w-full py-3`} onClick={() => go('documentos')}>Abrir Documentos</button>
      </div>
    );
  return <AutoView key={project} projectId={project} projectName={p.name} d={data.doc.data} conflict={!!data.doc.conflict} readOnly={readOnlyReason(p)} prices={edits && data.doc.prices !== false} docs={docs} />;
}

function AutoView({ projectId, projectName, d, conflict, readOnly, prices, docs }: { projectId: string; projectName: string; d: LpuData; conflict: boolean; readOnly: string | null; prices: boolean; docs: ProdDoc[] }) {
  const lines = useMemo(() => projectLines(docs, projectId), [docs, projectId]);
  const marks = useMarks(lines);
  const byKey = useMemo(() => new Map(marks.map((m) => [m.key, m])), [marks]);
  const now = today().slice(0, 7);
  const months = useMemo(() => [now, ...monthsOf(d, lines)], [d, lines, now]);
  const setMonth = useProdUi((s) => s.setPeriod);
  const month = useProdUi((s) => s.period) ?? now;
  const range = useMemo(() => (month ? monthRange(month) : ALL), [month]);
  const a = useMemo(() => computeAuto(d, lines, range), [d, lines, range]);
  const [open, setOpen] = useState<string | null>(null);
  const [picking, setPicking] = useState<LpuItem | null>(null);
  const [placing, setPlacing] = useState<Unlinked | null>(null);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [only, setOnly] = useState(false);
  const [err, setErr] = useState('');
  // quem não vê preços consulta: alterar a lista sem eles apagava-os
  const locked = !!readOnly || conflict || !prices;

  const edit = (what: string, change: (d: LpuData) => void) => {
    setErr('');
    return editLpu(projectId, what, change).then(
      () => (void useSyncStore.getState().syncNow(), true),
      (e: Error) => (setErr(e.message), false),
    );
  };
  const link = (key: string, itemId: string) => {
    setPlacing(null);
    void edit('Marcação associada a um artigo', (x) => {
      x.links[itemId] = [...new Set([...(x.links[itemId] ?? []), key])];
      x.ignored = x.ignored.filter((k) => k !== key);
    });
  };
  const ignore = (key: string, on: boolean) => {
    setPlacing(null);
    void edit(on ? 'Marcação deixada fora do auto' : 'Marcação volta a contar', (x) => void (x.ignored = on ? [...new Set([...x.ignored, key])] : x.ignored.filter((k) => k !== key)));
  };

  const rows = useMemo(() => new Map(a.rows.map((r) => [r.item.id, r])), [a]);
  const list = useMemo(() => {
    const words = norm(text).split(' ').filter(Boolean);
    if (!words.length && !only) return d.items;
    return d.items.filter((i) => i.kind === 'artigo' && words.every((w) => norm(itemName(i)).includes(w)) && (!only || rows.get(i.id)!.qty.total > 0 || rows.get(i.id)!.unconverted > 0));
  }, [d.items, text, only, rows]);
  const { shown, more } = useParts(list, `${text}|${only}`);
  const placingMark = placing && byKey.get(placing.key);

  const exportXlsx = () => {
    download(buildAutoXlsx(d, a, { project: projectName, period: periodText(month, range), range, by: userName() || '—', at: new Date(), prices }), `${clean(`Auto_de_medicoes_${month || 'total'}_${projectName}`)}.xlsx`, XLSX);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 pb-24">
      {conflict && <Note tone="warn">Há duas versões desta lista de preços. <button className="underline" onClick={() => useProdUi.getState().go('documentos')}>Escolha em Documentos</button> com qual fica, para poder alterar o auto.</Note>}
      {readOnly && <Note tone="warn">{readOnly}</Note>}
      {err && <Note tone="error">{err}</Note>}
      <section className="space-y-3 rounded-2xl border border-sky-800 bg-slate-900 p-4">
        <h2 className="text-lg font-semibold">Auto de medições</h2>
        <PeriodSelect label="Período do auto" months={months} value={month} onChange={setMonth} />
        {prices ? <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {month && <Figure label="Neste período" value={eur(a.value.period)} strong />}
          <Figure label="Acumulado" value={eur(a.value.total)} strong={!month} />
          {month && <Figure label="Anterior" value={eur(a.value.before)} />}
          {a.planned > 0 && <Figure label="Previsto na lista" value={eur(a.planned)} />}
        </dl> : <p className="text-xs text-slate-400">Quantidades, sem valores: só {priceViewers()} veem os preços.</p>}
        <p className="text-xs text-slate-400">{a.counted ? `${a.counted} medição(ões) contadas, ${a.approved} já aprovada(s).` : 'Ainda não há medições neste auto: as que fizer no projeto entram aqui sozinhas.'}{prices && a.noPrice > 0 && ` ${a.noPrice} artigo(s) com quantidade mas sem preço não entram no valor.`}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <button className={btnMain} onClick={exportXlsx}>Exportar em Excel</button>
          <button className={btn} onClick={() => (setMonth(month), useProdUi.getState().go('memoria'))}>Memória de cálculo</button>
        </div>
      </section>

      {a.unlinked.length > 0 && (
        <section className="space-y-2 rounded-2xl border border-amber-700 bg-amber-950/30 p-3">
          <h2 className="font-semibold text-amber-100">Medições por associar ({a.unlinked.length})</h2>
          <p className="text-xs text-amber-200">Estas marcações foram medidas mas não têm artigo, por isso ainda não contam. {prices ? 'Só é preciso escolher uma vez.' : `Quem escolhe o artigo: ${priceViewers()}.`}</p>
          <ul className="space-y-2">{a.unlinked.map((u) => <Loose key={u.key} u={u} mark={byKey.get(u.key)} items={d.items} locked={locked} onLink={(id) => link(u.key, id)} onOther={() => setPlacing(u)} />)}</ul>
        </section>
      )}

      <div className="flex gap-2">
        <input type="search" className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="Procurar artigo" aria-label="Procurar artigos" />
        <button className={`${btn} shrink-0 ${only ? '!border-sky-500 bg-sky-950' : ''}`} aria-pressed={only} onClick={() => setOnly(!only)}>Só executados</button>
      </div>
      {!list.length && <Note>{only ? 'Ainda não há artigos com quantidades.' : 'Nenhum artigo corresponde à procura.'}</Note>}
      <ul className="space-y-2">
        {shown.map((it) => {
          const r = rows.get(it.id);
          if (!r) return <li key={it.id} className="px-1 pt-3 text-sm font-semibold text-slate-200">{itemName(it)}</li>;
          return (
            <li key={it.id} className="rounded-xl border border-slate-700 bg-slate-900">
              <button className="w-full p-3 text-left" aria-expanded={open === it.id} onClick={() => setOpen(open === it.id ? null : it.id)}>
                <span className={`text-sm ${open === it.id ? '' : 'line-clamp-2'}`}>{it.code && <b>{it.code} </b>}{it.text}</span>
                <span className="mt-1.5 flex items-end justify-between gap-2">
                  <span className="text-xs text-slate-400">
                    <b className={r.qty.total ? 'text-slate-100' : ''}>{q(r.qty.total, it.unit)}</b>{it.qty !== null && ` de ${q(it.qty, it.unit)}`}{month && r.qty.period !== 0 && <span className="block text-sky-300">+{q(r.qty.period, it.unit)} neste período</span>}
                  </span>
                  {prices && <b className={`shrink-0 text-sm ${r.value ? (r.qty.total ? 'text-sky-300' : 'text-slate-500') : 'text-amber-300'}`}>{eur(r.value ? r.value.total : null)}</b>}
                </span>
                {it.qty ? <Bar done={r.qty.total / it.qty} /> : null}
                {r.unconverted > 0 && <span className="mt-1 block text-xs text-amber-300">{r.unconverted} medição(ões) não contam: ver porquê</span>}
              </button>
              {open === it.id && <Detail r={r} prices={prices} month={!!month} marks={byKey} links={d.links[it.id] ?? []} shared={a.shared} locked={locked} edit={edit} onPick={() => setPicking(it)} />}
            </li>
          );
        })}
      </ul>
      {more}
      {!locked && !text && !only && (adding ? (
        <ItemForm item={{ id: '', kind: 'artigo', code: '', text: '', unit: '', qty: null, price: null }} onCancel={() => setAdding(false)} onSave={(it) => {
          void edit('Artigo acrescentado', (x) => void x.items.push({ ...it, id: `a${Math.max(0, ...x.items.map((i) => Number(i.id.slice(1)) || 0)) + 1}` })).then((ok) => ok && setAdding(false));
        }} />
      ) : (
        <button className={`${btn} w-full`} onClick={() => setAdding(true)}>+ Acrescentar um artigo</button>
      ))}

      {a.ignored.length > 0 && (
        <details className="rounded-xl border border-slate-800">
          <summary className="cursor-pointer px-3 py-3 text-sm text-slate-400">Fora deste auto ({a.ignored.length})</summary>
          <ul className="space-y-2 p-3 pt-0">
            {a.ignored.map((u) => (
              <li key={u.key} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1">{u.name} <span className="text-xs text-slate-400">· {u.lines.length} medição(ões)</span></span>
                {!locked && <button className={btn} onClick={() => ignore(u.key, false)}>Voltar a contar</button>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="rounded-xl border border-slate-800">
        <summary className="cursor-pointer px-3 py-3 text-sm text-slate-400">Como são feitas as contas</summary>
        <ul className="list-disc space-y-1 px-8 pb-3 text-xs text-slate-300">
          <li>Contam todas as medições das folhas e dos registos diários deste projeto, aprovadas ou não. As canceladas, rejeitadas e eliminadas não contam.</li>
          <li>Artigo em <b>ml</b>: comprimento medido (nas guias, os dois lados). Artigo em <b>m²</b>: área efetivamente pintada. Artigo em <b>un</b>: quantidade contada.</li>
          <li>Passadeiras em ml: barras × comprimento; em un: cada passadeira. Barras de paragem em un: cada barra.</li>
          {prices && <li>O valor é a quantidade acumulada × preço, arredondado ao cêntimo. O do período é o acumulado menos o anterior, por isso a soma dos meses dá sempre o total.</li>}
        </ul>
      </details>

      {picking && (
        <MarkPicker item={picking} marks={marks} value={d.links[picking.id] ?? []} others={othersOf(d.items, d.links, picking.id)} onClose={() => setPicking(null)} onSave={(keys) => {
          const id = picking.id;
          setPicking(null);
          void edit('Marcações do artigo alteradas', (x) => {
            if (keys.length) x.links[id] = keys;
            else delete x.links[id];
          });
        }} />
      )}
      {placing && placingMark && <ArticlePicker mark={placingMark} items={d.items} onClose={() => setPlacing(null)} onPick={(id) => link(placing.key, id)} onIgnore={() => ignore(placing.key, true)} />}
    </div>
  );
}

const Figure = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div><dt className="text-xs text-slate-400">{label}</dt><dd className={strong ? 'text-xl font-semibold text-sky-300' : 'text-base font-semibold'}>{value}</dd></div>
);

function Bar({ done }: { done: number }) {
  const over = done > 1.0000001;
  return (
    <span className="mt-2 flex items-center gap-2 text-xs text-slate-400">
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800"><span className={`block h-full rounded-full ${over ? 'bg-amber-400' : 'bg-sky-500'}`} style={{ width: `${Math.min(100, done * 100)}%` }} /></span>
      <span className={over ? 'text-amber-300' : ''}>{(done * 100).toLocaleString('pt-PT', { maximumFractionDigits: 1 })}%{over && ' · acima do previsto'}</span>
    </span>
  );
}

function Loose({ u, mark, items, locked, onLink, onOther }: { u: Unlinked; mark: Mark | undefined; items: LpuItem[]; locked: boolean; onLink: (itemId: string) => void; onOther: () => void }) {
  const s = useMemo(() => mark && suggestion(mark, items), [mark, items]);
  return (
    <li className="space-y-2 rounded-xl border border-slate-700 bg-slate-900 p-3">
      <p className="text-sm"><b>{u.name}</b> <span className="text-xs text-slate-400">· {fmt(u.lines.reduce((n, l) => n + l.line.qty, 0))} {u.line.unit} em {u.lines.length} medição(ões)</span></p>
      {!locked && (
        <div className="flex flex-col gap-2 sm:flex-row">
          {s && <button className={`${btnMain} flex-1 text-left`} onClick={() => onLink(s.id)}><span className="line-clamp-2">Entra em {itemName(s)}</span></button>}
          <button className={s ? btn : `${btnMain} flex-1`} onClick={onOther}>{s ? 'Outro artigo' : 'Escolher o artigo'}</button>
        </div>
      )}
    </li>
  );
}

function Detail({ r, prices, month, marks, links, shared, locked, edit, onPick }: { r: AutoRow; prices: boolean; month: boolean; marks: Map<string, Mark>; links: string[]; shared: Auto['shared']; locked: boolean; edit: (what: string, change: (d: LpuData) => void) => Promise<boolean>; onPick: () => void }) {
  const { item: it, qty, value } = r;
  const [mode, setMode] = useState<'' | 'editar' | 'quantidade'>('');
  const { shown, more } = useParts(r.lines, it.id, 20);
  const twice = links.filter((k) => shared.has(k)).length;
  const cells: [string, string, string][] = [
    ...(month ? ([['Anterior', q(qty.before, it.unit), eur(value && value.before)], ['Neste período', q(qty.period, it.unit), eur(value && value.period)]] as [string, string, string][]) : []),
    ['Acumulado', q(qty.total, it.unit), eur(value && value.total)],
    ...(it.qty !== null ? ([['Por executar', q(it.qty - qty.total, it.unit), '']] as [string, string, string][]) : []),
  ];
  if (mode === 'editar')
    return (
      <div className="border-t border-slate-800 p-3">
        <ItemForm
          item={it}
          onCancel={() => setMode('')}
          onSave={(n) => void edit(`Artigo ${it.code || it.text.slice(0, 30)} corrigido`, (x) => void (x.items = x.items.map((i) => (i.id === it.id ? n : i)))).then((ok) => ok && setMode(''))}
        />
      </div>
    );
  return (
    <div className="space-y-3 border-t border-slate-800 p-3 text-sm">
      {prices && <p className="text-xs text-slate-400">Preço unitário: <b className="text-slate-100">{eurUnit(it.price)}</b> / {it.unit || '—'}</p>}
      <table className="w-full text-xs"><tbody>{cells.map(([a, b, c]) => <tr key={a} className="border-t border-slate-800 first:border-0"><th scope="row" className="py-1.5 text-left font-normal text-slate-400">{a}</th><td className="py-1.5 text-right">{b}</td>{prices && <td className="py-1.5 pl-3 text-right font-semibold">{c}</td>}</tr>)}</tbody></table>
      {r.kind ? (
        <div>
          <p className="text-xs text-slate-400">Marcações que entram neste artigo</p>
          {locked ? <Chips names={links.map((k) => marks.get(k)?.name ?? k)} /> : <button className="w-full text-left pointer-coarse:min-h-11" onClick={onPick} aria-label="Alterar as marcações deste artigo"><Chips names={links.map((k) => marks.get(k)?.name ?? k)} />{links.length > 0 && <span className="mt-1.5 block text-xs text-sky-300 underline">Alterar marcações</span>}</button>}
          {twice > 0 && <p className="mt-1 text-xs text-amber-300">{twice} destas marcações contam também noutro artigo.</p>}
        </div>
      ) : (
        <Note>A unidade “{it.unit || 'sem unidade'}” não se mede no mapa: a quantidade escreve-se à mão.</Note>
      )}
      {r.lines.length > 0 && (
        <div>
          <p className="text-xs text-slate-400">Medições</p>
          <ul>
            {shown.map(({ from, qty: n }) => (
              <li key={from.line.id} className="flex items-start justify-between gap-2 border-t border-slate-800 py-1.5 text-xs first:border-0">
                <span className="min-w-0">{fmtDay(from.date)} · {lineName(from.line)}<span className="block text-slate-500">{docNumber(from.doc)} · {STATUS_LABEL[from.doc.status]}{from.line.zone && ` · ${from.line.zone}`}</span></span>
                {n === null ? <span className="shrink-0 text-amber-300">{it.unit && from.line.factor === null ? 'fator pendente' : `medida em ${from.line.unit}`}</span> : <b className="shrink-0">{q(n, it.unit)}</b>}
              </li>
            ))}
          </ul>
          {more}
        </div>
      )}
      {r.entries.length > 0 && (
        <div>
          <p className="text-xs text-slate-400">Quantidades escritas à mão</p>
          <ul>
            {r.entries.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-2 border-t border-slate-800 py-1.5 text-xs first:border-0">
                <span className="min-w-0 flex-1">{fmtDay(e.date)} · {e.by}{e.notes && <span className="block text-slate-500">{e.notes}</span>}</span>
                <b>{q(e.qty, it.unit)}</b>
                {!locked && <button className="rounded px-2 py-1 text-red-300 pointer-coarse:min-h-11" aria-label={`Apagar ${q(e.qty, it.unit)} de ${fmtDay(e.date)}`} onClick={() => void edit(`Quantidade à mão apagada: ${q(e.qty, it.unit)} de ${fmtDay(e.date)}`, (x) => void (x.entries = x.entries.filter((y) => y.id !== e.id)))}>✕</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!locked && (mode === 'quantidade' ? (
        <EntryForm unit={it.unit} onCancel={() => setMode('')} onSave={(n, date, notes) => void edit('Quantidade escrita à mão', (x) => void x.entries.push({ id: crypto.randomUUID(), itemId: it.id, date, qty: n, notes, by: userName() || '—', at: new Date().toISOString() })).then((ok) => ok && setMode(''))} />
      ) : (
        <div className="flex gap-2">
          <button className={`${btn} flex-1`} onClick={() => setMode('quantidade')}>+ Quantidade à mão</button>
          <button className={`${btn} flex-1`} onClick={() => setMode('editar')}>Corrigir artigo</button>
        </div>
      ))}
    </div>
  );
}

function EntryForm({ unit, onSave, onCancel }: { unit: string; onSave: (qty: number, date: string, notes: string) => void; onCancel: () => void }) {
  const [v, setV] = useState({ qty: '', date: today(), notes: '' });
  const n = parseQty(v.qty);
  return (
    <form className="space-y-2 rounded-xl border border-sky-700 p-3" onSubmit={(e) => (e.preventDefault(), n !== null && v.date && onSave(n, v.date, v.notes.trim()))}>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-slate-400">Quantidade ({unit || 'sem unidade'})<input className={`${input} mt-1`} inputMode="decimal" value={v.qty} onChange={(e) => setV({ ...v, qty: e.target.value })} /></label>
        <label className="block text-xs text-slate-400">Data<input type="date" className={`${input} mt-1`} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></label>
      </div>
      <label className="block text-xs text-slate-400">Nota (opcional)<input className={`${input} mt-1`} maxLength={300} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></label>
      <div className="flex gap-2"><button type="button" className={`${btn} flex-1`} onClick={onCancel}>Cancelar</button><button className={`${btnMain} flex-1`} disabled={n === null || !v.date}>Juntar ao auto</button></div>
    </form>
  );
}
