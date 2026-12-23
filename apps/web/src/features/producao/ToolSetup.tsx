/**
 * Depois de escolher como medir (menu Medir): o que se mede, tudo num só ecrã, e começar.
 * Linhas: eixo/guias → tipo e espessura. Área, contar e passadeiras: a marcação, pelo desenho.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LineRole } from '../measure/lineRole';
import { hasEixo, hasGuias } from '../measure/lineRole';
import { useMeasureStore } from '../measure/measureStore';
import BarsForm from './BarsForm';
import { ensureCatalog, listCatalog } from './catalogRepo';
import LineChooser from './LineChooser';
import MarkCards, { hashOf } from './MarkCards';
import { CATEGORIES, barsQty, categoryOf, fmtFactor, lineFor, lineName, needsImage, positionFor, searchCatalog, type CatalogItem, type Category, type LinePosition } from './model';
import { usePaintFlow, type Choice, type PaintTool, type SetupTool } from './paintFlow';
import { beginLine, beginMark } from './paintTools';
import { lastLines, lastMark, rememberMark } from './toolMark';
import { TOOL_INFO, itemsFor, rolesFor, unitOf } from './tools';
import { MarkImage, Note, btn, btnMain, input, useLive } from './ui';

export default function ToolSetup({ tool, choice }: { tool: SetupTool; choice?: Choice }) {
  const all = useLive(listCatalog, []);
  useEffect(() => void ensureCatalog(), []);
  const list = useMemo(() => itemsFor(tool, all ?? []), [tool, all]);
  const [err, setErr] = useState('');
  const run = (p: Promise<unknown>) => void p.catch((e: Error) => setErr(e.message));
  if (!all) return null;
  const error = err && <Note tone="error">{err}</Note>;
  if (unitOf(tool) === 'ml') return <Lines tool={tool as PaintTool} list={list} run={run} error={error} />;
  return <Marks tool={tool as 'area' | 'pontos' | 'barras'} list={list} first={choice} run={run} error={error} />;
}
interface Props {
  list: CatalogItem[];
  run: (p: Promise<unknown>) => void;
  error: ReactNode;
}

function Shell({ tool, children, footer }: { tool: SetupTool; children: ReactNode; footer: ReactNode }) {
  const { close, setMenu } = usePaintFlow.getState();
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);
  return (
    <div role="dialog" aria-modal="true" aria-label={`${TOOL_INFO[tool].label}: o que vai medir`} className="fixed inset-0 z-50 flex flex-col bg-slate-950 [color-scheme:dark] pb-[var(--rm-safe-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-slate-100">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        <button className={btn} onClick={() => (close(), setMenu(true))} aria-label="Voltar às formas de medir">‹</button>
        <h1 className="min-w-0 flex-1 truncate font-semibold">{TOOL_INFO[tool].label}</h1>
        <button className={btn} onClick={close} aria-label="Fechar e voltar ao mapa">✕</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-3xl space-y-4 p-3">{children}</div>
      </div>
      <footer className="max-h-[60%] shrink-0 overflow-y-auto border-t border-sky-700 bg-slate-900 px-3 py-3 shadow-2xl">
        <div className="mx-auto max-w-3xl space-y-2.5">{footer}</div>
      </footer>
    </div>
  );
}

// ───────────────────────────── linhas ─────────────────────────────

const ROLES: Record<LineRole | 'so', { label: string; hint: string }> = {
  eixo: { label: 'Eixo', hint: 'LBC, LBT e outras' },
  guias: { label: 'Guias', hint: 'Os dois lados: conta × 2' },
  ambos: { label: 'Eixo + guias', hint: 'As duas de uma vez' },
  so: { label: 'Só medir', hint: 'Não vai para a folha' },
};
const TITLE: Record<LinePosition, string> = { guias: 'Guias: tipo e espessura', eixo: 'Eixo: tipo e espessura' };
const h2 = 'mb-2 text-sm font-semibold text-slate-100';
const picked = (on: boolean) => (on ? 'border-sky-500 bg-sky-900 text-sky-50' : 'border-slate-600 text-slate-200');

function Lines({ tool, list, run, error }: Props & { tool: PaintTool }) {
  // undefined = ainda não disse o que mede; null = só medir
  const [role, setRole] = useState<LineRole | null>();
  // null = a meio da escolha (falta a espessura ou o traço)
  const [types, setTypes] = useState<Partial<Record<LinePosition, CatalogItem | null>>>(() => {
    const last = lastLines();
    return { eixo: lineFor(list, last.eixo, 'eixo'), guias: lineFor(list, last.guias, 'guias') };
  });
  const track = tool === 'track-pe' || tool === 'track-carro';
  const roadable = tool === 'linha' || tool === 'distancia';
  // a Linha começa sempre à mão; nos 2 pontos vale a última escolha
  const [road, setRoad] = useState(() => tool === 'distancia' && useMeasureStore.getState().followRoad);
  // eixo + guias num percurso escolhem-se no ecrã próprio, onde o eixo pode mudar pelo caminho
  const byRoad = track && role === 'ambos';
  const need = ([['guias', hasGuias(role ?? null)], ['eixo', hasEixo(role ?? null)]] as const).flatMap(([p, on]) => (on && !byRoad ? [p] : []));
  const ready = role !== undefined && need.every((p) => types[p]);
  const go = () => run(beginLine(tool, role ?? null, { eixo: types.eixo ?? undefined, guias: types.guias ?? undefined }, roadable ? road : undefined));
  return (
    <Shell tool={tool} footer={
      <>
        {role === undefined ? <p className="text-sm text-slate-300">Escolha o que vai medir.</p> : role === null ? <p className="text-sm text-slate-300">A medida fica só no mapa.</p> : byRoad ? <p className="text-sm text-slate-300">A seguir escolhe as guias e o eixo do início.</p> : need.map((p) => {
          const c = types[p];
          return (
            <p key={p} className="text-sm leading-tight">
              {need.length > 1 && <span className="text-slate-400">{p === 'guias' ? 'Guias: ' : 'Eixo: '}</span>}
              {c ? <><b>{c.name}</b><span className="text-slate-400"> · fator {fmtFactor(c.factor)}{p === 'guias' && ' · × 2'}</span></> : <span className="text-amber-200">Falta o tipo e a espessura{p === 'guias' ? ' das guias' : ' do eixo'}.</span>}
            </p>
          );
        })}
        {need.some((p) => types[p]?.factor === null) && <Note tone="warn">Pendente de configuração: o fator ainda não está confirmado. Pode medir, mas a área só se calcula depois.</Note>}
        {roadable && ready && (
          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Traçado">
            {[false, true].map((v) => (
              <button key={String(v)} role="radio" aria-checked={road === v} onClick={() => setRoad(v)} className={`min-h-11 rounded-lg border px-2 py-2 text-sm ${picked(road === v)}`}>
                {v ? 'Ajustar à estrada' : tool === 'linha' ? 'À mão' : 'Linha reta'}
              </button>
            ))}
          </div>
        )}
        {tool === 'distancia' && ready && <p className="text-xs text-slate-400">Depois de iniciar: no 1.º ponto toque em <b className="text-slate-200">Adicionar ponto</b> e no último em <b className="text-slate-200">Ponto final</b>.</p>}
        {error}
        <button className={`${btnMain} w-full py-3`} disabled={!ready} onClick={go}>{byRoad ? 'Continuar' : track ? 'Iniciar percurso' : tool === 'distancia' ? 'Iniciar' : 'Marcar no mapa'}</button>
      </>
    }>
      <section aria-label="O que vai medir">
        <h2 className={h2}>1. O que vai medir?</h2>
        <div role="radiogroup" aria-label="O que vai medir" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {rolesFor(tool).map((r) => (
            <button key={r ?? 'so'} role="radio" aria-checked={role === r} onClick={() => setRole(r)} className={`min-h-14 rounded-xl border px-3 py-2 text-left ${picked(role === r)}`}>
              <span className="block text-sm font-semibold">{ROLES[r ?? 'so'].label}</span>
              <span className="block text-xs text-slate-400">{ROLES[r ?? 'so'].hint}</span>
            </button>
          ))}
        </div>
      </section>
      {need.map((p, i) => (
        <LineType key={p} step={i + 2} position={p} list={list} value={types[p] ?? null} short={need.length > 1} onPick={(c) => setTypes((t) => ({ ...t, [p]: c }))} />
      ))}
    </Shell>
  );
}

/** `short`: com as duas posições, a que fica escolhida encolhe para uma linha, para a outra caber no ecrã. */
function LineType({ step, position, list, value, short, onPick }: { step: number; position: LinePosition; list: CatalogItem[]; value: CatalogItem | null; short: boolean; onPick: (c: CatalogItem | null) => void }) {
  const [open, setOpen] = useState(!value);
  const mine = useMemo(() => list.filter((c) => positionFor(c) === position), [list, position]);
  return (
    <section aria-label={TITLE[position]}>
      <h2 className={h2}>{step}. {TITLE[position]}</h2>
      {short && value && !open ? (
        <button className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-sky-700 bg-slate-900 px-3 py-2 text-left text-sm" onClick={() => setOpen(true)}>
          <span className="min-w-0 flex-1">{value.name}</span>
          <span className="shrink-0 text-sky-300 underline">Mudar</span>
        </button>
      ) : (
        <LineChooser list={mine} value={value} onPick={(c) => (onPick(c), c && setOpen(false))} />
      )}
    </section>
  );
}

// ───────────────────────────── área, contar, passadeiras e barras ─────────────────────────────

/** Por esta ordem: na Área, a Yellow Box e as raias são o mais usado. */
const ORDER: Category[] = ['outras', 'setas', 'simbolos', 'inscricoes', 'transversais', 'linhas'];

function Marks({ tool, list, first, run, error }: Props & { tool: 'area' | 'pontos' | 'barras'; first?: Choice }) {
  // null = só medir; undefined = por escolher
  const [choice, setChoice] = useState<Choice | null | undefined>(() => first ?? lastMark(tool, list) ?? undefined);
  const cats = ORDER.filter((k) => list.some((c) => categoryOf(c) === k));
  const [chosen, setCat] = useState<Category | undefined>(() => (choice ? categoryOf(choice.item) : undefined));
  const cat = chosen ?? cats[0];
  const [q, setQ] = useState('');
  const shown = q.trim() ? searchCatalog(list, q) : list.filter((c) => categoryOf(c) === cat);
  const c = choice?.item;
  return (
    <Shell tool={tool} footer={
      <>
        {choice && c ? (
          <div className="flex items-center gap-3">
            {(needsImage(c) || hashOf(choice)) && <MarkImage hash={hashOf(choice)} of={c.id} variant={choice.variant} alt={lineName({ name: c.name, variant: choice.variant })} className="h-12 w-14" />}
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-tight">{lineName({ name: c.name, variant: choice.variant })}</p>
              {tool !== 'barras' && <p className="text-xs text-slate-400">fator {fmtFactor(c.factor)} m² por {c.unit}</p>}
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-300">{choice === null ? 'Fica só no mapa, sem marcação.' : 'Escolha a marcação.'}</p>
        )}
        {c && c.factor === null && <Note tone="warn">Pendente de configuração: o fator ainda não está confirmado. Pode medir, mas a área só se calcula depois.</Note>}
        {tool === 'area' && c?.factor === 1 && <p className="text-xs text-amber-200">O fator é 1: contorne só a superfície pintada, sem os intervalos.</p>}
        {error}
        {tool === 'barras' ? (
          choice && <BarsForm label="Continuar" onSubmit={(bars) => {
            rememberMark(tool, choice);
            usePaintFlow.getState().go({ at: 'confirmar', choice, measurementId: null, qty: barsQty(bars), tool: null, bars });
          }} />
        ) : (
          <button className={`${btnMain} w-full py-3`} disabled={choice === undefined} onClick={() => run(beginMark(tool, choice ?? null))}>{tool === 'area' ? 'Contornar no mapa' : 'Marcar no mapa, um a um'}</button>
        )}
      </>
    }>
      {tool !== 'barras' && (
        <button aria-pressed={choice === null} className={`min-h-11 w-full rounded-xl border px-3 py-2 text-left ${picked(choice === null)}`} onClick={() => setChoice(null)}>
          <span className="block text-sm font-semibold">{tool === 'area' ? 'Só medir' : 'Só contar'}</span>
          <span className="block text-xs text-slate-400">Não vai para a folha</span>
        </button>
      )}
      {list.length > 12 && <input className={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar: seta, STOP, M15…" aria-label="Procurar marcação" />}
      {cats.length > 1 && !q.trim() && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categoria">
          {cats.map((k) => (
            <button key={k} aria-pressed={cat === k} onClick={() => setCat(k)} className={`min-h-11 flex-1 whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-medium ${picked(cat === k)}`}>{tool === 'area' && k === 'outras' ? 'Yellow Box e raias' : CATEGORIES[k]}</button>
          ))}
        </div>
      )}
      {!shown.length && <Note>Nenhuma marcação corresponde à procura.</Note>}
      <MarkCards list={shown} choice={choice ?? null} onPick={(item, variant = '') => setChoice({ item, variant })} />
    </Shell>
  );
}
