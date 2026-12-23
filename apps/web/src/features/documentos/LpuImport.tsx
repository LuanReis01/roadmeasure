/** Do ficheiro ao auto de medições: escolher as folhas e as colunas, conferir os artigos e associar as marcações. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParts } from '../../components/parts';
import type { ProdDoc } from '../producao/types';
import { Note, btn, btnMain, input } from '../producao/ui';
import { projectLines } from './auto';
import { saveLpu } from './docsRepo';
import ItemForm from './ItemForm';
import { carryOver, markKey, type LpuData, type LpuItem } from './lpuModel';
import { ROLE_NAME, articles, bestTable, buildItems, parseTable, review, type Layout, type Role } from './lpuParse';
import { eurUnit } from './money';
import { FullScreen, MarkPicker, itemName } from './pickers';
import { suggestLinks } from './suggest';
import { readTables, type Table } from './table';
import { unitKind } from './units';
import { useMarks } from './useMarks';

const maxId = (items: LpuItem[]) => Math.max(0, ...items.map((i) => Number(i.id.slice(1)) || 0));
const letter = (i: number): string => (i < 26 ? '' : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

interface Props {
  projectId: string;
  projectName: string;
  file: File;
  current: LpuData | undefined;
  docs: ProdDoc[];
  onClose: () => void;
  onDone: (lost: number) => void;
}

export default function LpuImport({ projectId, projectName, file, current, docs, onClose, onDone }: Props) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [tables, setTables] = useState<Table[]>([]);
  const [layouts, setLayouts] = useState<Layout[]>([]);
  const [on, setOn] = useState<number[]>([]);
  const [items, setItems] = useState<LpuItem[]>([]);
  const [step, setStep] = useState<'conferir' | 'ligar'>('conferir');
  const [edit, setEdit] = useState<string | null>(null);
  const [fixed, setFixed] = useState(false);
  const [links, setLinks] = useState<Record<string, string[]>>({});
  const [picking, setPicking] = useState<LpuItem | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const lines = useMemo(() => projectLines(docs, projectId), [docs, projectId]);
  const marks = useMarks(lines);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = new Uint8Array(await file.arrayBuffer());
      const { tables: t } = await readTables(b);
      const parsed = t.map(parseTable);
      const best = bestTable(parsed);
      if (!alive) return;
      setBytes(b);
      setTables(t);
      setLayouts(parsed.map((p) => p.layout));
      setOn([best]);
      setItems(parsed[best]?.items ?? []);
      setLeaving(false);
    })().catch((e: Error) => alive && setErr(e.message));
    return () => void (alive = false);
  }, [file]);

  const rebuild = (sheets: number[], l: Layout[]) => {
    let from = 0;
    const next: LpuItem[] = [];
    for (const i of sheets) {
      next.push(...buildItems(tables[i], l[i], from));
      from += tables[i].rows.length;
    }
    setOn(sheets);
    setLayouts(l);
    setItems(next);
    setEdit(null);
    setFixed(false);
  };

  const arts = useMemo(() => articles(items), [items]);
  const warnings = useMemo(() => review(items), [items]);
  const carried = useMemo(() => (current ? carryOver(current, items) : null), [current, items]);

  const toLinks = () => {
    const suggested = suggestLinks(items, marks.filter((m) => !current?.ignored.includes(m.key)));
    if (carried) {
      // o que a pessoa já tinha decidido vale mais do que a sugestão
      const kept = new Map(items.map((it, i) => [it.id, carried.links[carried.items[i].id]]));
      const decided = new Set([...kept.values()].flatMap((l) => l ?? []));
      setLinks(Object.fromEntries(items.map((it) => [it.id, kept.get(it.id) ?? (suggested[it.id] ?? []).filter((k) => !decided.has(k))])));
    } else setLinks(suggested);
    setStep('ligar');
  };

  const save = async () => {
    if (!bytes || busy) return;
    setBusy(true);
    setErr('');
    try {
      const { lost } = await saveLpu(projectId, { file: { name: file.name, mime: file.type, bytes }, items, links: Object.fromEntries(items.map((i) => [i.id, links[i.id] ?? []])) });
      onDone(lost);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const put = (it: LpuItem) => {
    setItems((l) => (l.some((x) => x.id === it.id) ? l.map((x) => (x.id === it.id ? it : x)) : [...l, it]));
    setEdit(null);
    setFixed(true);
  };
  const leave = () => (err && !bytes ? onClose() : setLeaving(true));
  const title = step === 'conferir' ? '1 de 2 · Conferir os artigos' : '2 de 2 · Associar as marcações';

  return (
    <FullScreen
      title={bytes ? title : 'Lista de preços unitários'}
      onClose={leave}
      footer={
        leaving ? (
          <>
            <p className="flex-1 self-center text-sm">Sair sem guardar a lista?</p>
            <button className={btn} onClick={() => setLeaving(false)}>Continuar aqui</button>
            <button className={btn} onClick={onClose}>Sair</button>
          </>
        ) : !bytes ? undefined : step === 'conferir' ? (
          <button className={`${btnMain} flex-1`} disabled={!arts.length || !!edit} onClick={toLinks}>Está certo, continuar com {arts.length} artigo(s)</button>
        ) : (
          <>
            <button className={btn} disabled={busy} onClick={() => setStep('conferir')}>← Artigos</button>
            <button className={`${btnMain} flex-1`} disabled={busy} onClick={() => void save()}>{busy ? 'A guardar…' : current ? 'Guardar a lista nova' : 'Guardar e criar o auto de medições'}</button>
          </>
        )
      }
    >
      <p className="text-xs text-slate-400">{file.name} · projeto <b className="text-slate-200">{projectName}</b></p>
      {err && <Note tone="error">{err}</Note>}
      {!bytes && !err && <Note>A ler o ficheiro…</Note>}
      {bytes && step === 'conferir' && (
        <>
          <Check {...{ tables, layouts, on, rebuild, fixed }} />
          {arts.length ? (
            <p className="text-sm"><b>{arts.length} artigo(s)</b> em {items.length - arts.length} capítulo(s). Confira se as quantidades e os preços estão certos. Toque numa linha para a corrigir.</p>
          ) : (
            <Note tone="warn">Não encontrei artigos com unidade e preço. Escolha acima as colunas certas{tables.length > 1 ? ' ou outra folha do livro' : ''}.</Note>
          )}
          {warnings.map((w) => <Note key={w} tone="warn">{w}</Note>)}
          {!!carried?.lost.length && <Note tone="warn">{carried.lost.length} quantidade(s) escrita(s) à mão são de artigos que esta lista já não tem: deixam de contar no auto. A lista anterior fica guardada no histórico.</Note>}
          <Items items={items} edit={edit} setEdit={setEdit} put={put} drop={(id) => (setItems((l) => l.filter((x) => x.id !== id)), setEdit(null), setFixed(true))} />
        </>
      )}
      {bytes && step === 'ligar' && <Links items={items} links={links} marks={new Map(marks.map((m) => [m.key, m.name]))} measured={new Set(lines.map((l) => markKey(l.line)))} ignored={current?.ignored ?? []} onPick={setPicking} />}
      {picking && (
        <MarkPicker
          item={picking}
          marks={marks}
          value={links[picking.id] ?? []}
          others={othersOf(items, links, picking.id)}
          onClose={() => setPicking(null)}
          onSave={(keys) => (setLinks((l) => ({ ...l, [picking.id]: keys })), setPicking(null))}
        />
      )}
    </FullScreen>
  );
}

/** Marcação → artigos em que já conta, sem contar com `except`. */
export function othersOf(items: LpuItem[], links: Record<string, string[]>, except: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const it of items) if (it.id !== except) for (const k of links[it.id] ?? []) out.set(k, [out.get(k), it.code || it.text.slice(0, 30)].filter(Boolean).join(', '));
  return out;
}

/** Folhas do livro e o que está em cada coluna. */
function Check({ tables, layouts, on, rebuild, fixed }: { tables: Table[]; layouts: Layout[]; on: number[]; rebuild: (sheets: number[], l: Layout[]) => void; fixed: boolean }) {
  const roles = Object.keys(ROLE_NAME) as Role[];
  const set = (t: number, role: Role, col: number) => rebuild(on, layouts.map((l, i) => (i !== t ? l : { ...l, cols: { ...(Object.fromEntries(roles.map((r) => [r, l.cols[r] === col && col >= 0 ? -1 : l.cols[r]])) as Layout['cols']), [role]: col } })));
  return (
    <details className="rounded-xl border border-slate-700 bg-slate-900" open={!on.length || undefined}>
      <summary className="cursor-pointer px-3 py-3 text-sm">{tables.length > 1 ? 'Folhas e colunas do ficheiro' : 'Colunas do ficheiro'} <span className="text-xs text-slate-400">— só se algo estiver trocado</span></summary>
      <div className="space-y-3 border-t border-slate-800 p-3">
        {fixed && <Note tone="warn">Se mudar aqui, a lista volta a ser lida do ficheiro e as correções que fez perdem-se.</Note>}
        {tables.length > 1 && (
          <fieldset className="space-y-1">
            <legend className="text-xs text-slate-400">Folhas do livro com artigos</legend>
            {tables.map((t, i) => (
              <label key={i} className="flex min-h-11 items-center gap-3 text-sm">
                <input type="checkbox" className="h-5 w-5" checked={on.includes(i)} onChange={(e) => rebuild(e.target.checked ? [...on, i].sort((a, b) => a - b) : on.filter((x) => x !== i), layouts)} />
                {t.name || `Folha ${i + 1}`}
              </label>
            ))}
          </fieldset>
        )}
        {on.map((t) => {
          const { header, cols } = layouts[t];
          const n = tables[t].rows.reduce((m, r) => Math.max(m, r.length), 0);
          const sample = (c: number) => (header >= 0 && tables[t].rows[header][c]?.t) || tables[t].rows.slice(header + 1).find((r) => r[c]?.t)?.[c].t || 'vazia';
          return (
            <div key={t} className="space-y-2">
              {on.length > 1 && <p className="text-sm font-semibold">{tables[t].name}</p>}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {roles.map((r) => (
                  <label key={r} className="block min-w-0 text-xs text-slate-400">
                    {ROLE_NAME[r]}
                    <select className={`${input} mt-1`} value={cols[r]} onChange={(e) => set(t, r, Number(e.target.value))}>
                      <option value={-1}>não existe</option>
                      {Array.from({ length: n }, (_, c) => <option key={c} value={c}>{letter(c)} · {sample(c).slice(0, 24)}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </details>
  );
}

function Items({ items, edit, setEdit, put, drop }: { items: LpuItem[]; edit: string | null; setEdit: (id: string | null) => void; put: (i: LpuItem) => void; drop: (id: string) => void }) {
  const { shown, more } = useParts(items, '');
  const blank = useRef<LpuItem | null>(null);
  const isNew = edit !== null && !items.some((i) => i.id === edit);
  return (
    <>
      <ul className="space-y-1.5">
        {shown.map((it) => (
          <li key={it.id}>
            {edit === it.id ? (
              <ItemForm item={it} onSave={put} onCancel={() => setEdit(null)} onDelete={() => drop(it.id)} />
            ) : it.kind === 'capitulo' ? (
              <button className="w-full px-1 pt-3 text-left text-sm font-semibold text-slate-200" onClick={() => setEdit(it.id)}>{itemName(it)}</button>
            ) : (
              <button className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-left hover:border-slate-500" onClick={() => setEdit(it.id)}>
                <span className="block text-sm">{it.code && <b>{it.code} </b>}{it.text || <i className="text-amber-300">sem designação</i>}</span>
                <span className="mt-1 flex justify-between gap-2 text-xs text-slate-400">
                  <span>{it.qty === null ? '' : it.qty.toLocaleString('pt-PT', { useGrouping: true, maximumFractionDigits: 3 })} {it.unit || <i className="text-amber-300">sem unidade</i>}</span>
                  <b className={it.price === null ? 'text-amber-300' : 'text-sky-300'}>{eurUnit(it.price)}</b>
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {more}
      {isNew && blank.current ? (
        <ItemForm item={blank.current} onSave={put} onCancel={() => setEdit(null)} />
      ) : (
        <button className={`${btn} w-full`} onClick={() => {
          blank.current = { id: `a${maxId(items) + 1}`, kind: 'artigo', code: '', text: '', unit: '', qty: null, price: null };
          setEdit(blank.current.id);
        }}>+ Acrescentar um artigo em falta</button>
      )}
    </>
  );
}

function Links({ items, links, marks, measured, ignored, onPick }: { items: LpuItem[]; links: Record<string, string[]>; marks: Map<string, string>; measured: Set<string>; ignored: string[]; onPick: (i: LpuItem) => void }) {
  const arts = articles(items);
  const onMap = arts.filter((i) => unitKind(i.unit));
  const byHand = arts.length - onMap.length;
  const used = new Map<string, number>();
  for (const i of arts) for (const k of links[i.id] ?? []) used.set(k, (used.get(k) ?? 0) + 1);
  const twice = [...used].filter(([, n]) => n > 1).length;
  const loose = [...measured].filter((k) => !used.has(k) && !ignored.includes(k)).length;
  const { shown, more } = useParts(onMap, '');
  return (
    <>
      <p className="text-sm">Cada medição entra sozinha no artigo da sua marcação. Já escolhi as que a designação indica: <b>confira, porque são só sugestões</b>, e toque num artigo para mudar.</p>
      {loose > 0 && <Note tone="warn">{loose} marcação(ões) já medida(s) neste projeto ainda não têm artigo. Pode associá-las agora ou depois, no auto.</Note>}
      {twice > 0 && <Note tone="warn">{twice} marcação(ões) estão em mais do que um artigo: cada medição conta em todos eles.</Note>}
      {!onMap.length && <Note tone="warn">Nenhum artigo tem uma unidade que se meça no mapa (ml, m² ou un). Todas as quantidades terão de ser escritas à mão no auto.</Note>}
      <ul className="space-y-2">
        {shown.map((it) => {
          const l = links[it.id] ?? [];
          return (
            <li key={it.id}>
              <button className={`w-full rounded-xl border bg-slate-900 p-3 text-left hover:border-sky-500 ${l.length ? 'border-sky-800' : 'border-slate-700'}`} onClick={() => onPick(it)}>
                <span className="block text-sm">{it.code && <b>{it.code} </b>}<span className="line-clamp-2 inline">{it.text}</span> <span className="text-xs text-slate-400">({it.unit})</span></span>
                <Chips names={l.map((k) => marks.get(k) ?? k)} />
              </button>
            </li>
          );
        })}
      </ul>
      {more}
      {byHand > 0 && <Note>{byHand} artigo(s) medem-se noutras unidades (vg, horas, dias…): a quantidade escreve-se à mão no auto.</Note>}
    </>
  );
}

export function Chips({ names }: { names: string[] }) {
  if (!names.length) return <span className="mt-2 block text-xs text-amber-300">Sem marcações · tocar para escolher</span>;
  return (
    <span className="mt-2 flex flex-wrap gap-1.5">
      {names.slice(0, 4).map((n) => <span key={n} className="rounded-full bg-sky-950 px-2 py-0.5 text-xs text-sky-200">{n}</span>)}
      {names.length > 4 && <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-300">+{names.length - 4}</span>}
    </span>
  );
}
