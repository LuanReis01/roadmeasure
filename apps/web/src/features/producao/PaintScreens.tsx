/** Medir sinalização: escolher a marcação e a ferramenta, confirmar a área e juntar a Pinturas. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { isOrthoKind } from '@roadmeasure/geo';
import { useGpsStore } from '../gps/gpsStore';
import { isStale } from '../gps/follow';
import { measureDb } from '../measure/db';
import { roleOf, unionRole, withRole } from '../measure/lineRole';
import { useMeasureStore } from '../measure/measureStore';
import { readOnlyReason } from '../measure/projects';
import { userName } from '../pk/identity';
import { useSyncStore } from '../sync/syncStore';
import { ensureCatalog, listCatalog } from './catalogRepo';
import { addToSheet, removeLines } from './docRepo';
import BarsForm from './BarsForm';
import { BAR_WIDTH, CATEGORIES, barsQty, POSITION_LABEL, calcText, categoryOf, choosable, configOf, fmt, fmtFactor, hasBars, hasPosition, lineArea, lineName, needsImage, newLine, parseQty, passes, positionFor, qtyText, roundQty, searchCatalog, type CatalogItem, type Category, type LinePosition, type MarkUnit } from './model';
import { usePaintFlow, type Choice, type Stage } from './paintFlow';
import { TOOLS, measuredQty, placeText, runTool } from './paintTools';
import LineChooser from './LineChooser';
import { useProdUi } from './prodUi';
import { RoadSetup, RoadSummary } from './RoadScreens';
import { MarkImage, Note, PositionPicker, btn, btnMain, input, useLive } from './ui';

export default function PaintFlow() {
  const stage = usePaintFlow((s) => s.stage);
  useEffect(() => void ensureCatalog(), []);
  if (stage?.at === 'escolher') return <Picker stage={stage} />;
  if (stage?.at === 'confirmar') return <Confirm key={stage.measurementId ?? 'mao'} stage={stage} />;
  if (stage?.at === 'estrada') return <RoadSetup />;
  if (stage?.at === 'estrada-resumo') return <RoadSummary key={stage.trackId} trackId={stage.trackId} measurementId={stage.measurementId} />;
  if (stage?.at === 'feito') return <Done stage={stage} />;
  if (stage?.at === 'junto') return <Joined stage={stage} />;
  return null;
}
type At<K extends Stage['at']> = Extract<Stage, { at: K }>;
const hashOf = ({ item, variant }: Choice) => (item.images.find((i) => i.label === variant) ?? (item.images.length === 1 ? item.images[0] : undefined))?.hash ?? null;
const variantsOf = (c: CatalogItem) => c.images.filter((i) => i.label).map((i) => i.label);

// ───────────────────────────── escolher ─────────────────────────────

function Picker({ stage }: { stage: At<'escolher'> }) {
  const { open, close } = usePaintFlow.getState();
  const [q, setQ] = useState('');
  const [choice, setChoice] = useState<Choice | null>(stage.choice ?? null);
  const category = stage.category ?? 'linhas';
  const body = useRef<HTMLDivElement>(null);
  const existing = useLive(async () => (stage.measurementId ? (await measureDb.measurements.get(stage.measurementId)) ?? null : null), [stage.measurementId]);
  const unit = existing ? measuredQty(existing).unit : null;
  // a medida já diz se é eixo ou guias: só os tipos dessa posição (as guias não são LBC nem LBT)
  const known = existing ? roleOf(existing) : null;
  const all = useLive(listCatalog, []);
  const usable = useMemo(
    () => (all ?? []).filter((c) => choosable(c) && (!unit || c.unit === unit) && (!known || known === 'ambos' || !hasPosition(c) || positionFor(c) === known)),
    [all, unit, known],
  );
  const list = useMemo(() => (q.trim() ? searchCatalog(usable, q) : usable.filter((c) => categoryOf(c) === category)), [usable, q, category]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);
  useEffect(() => void body.current?.scrollTo(0, 0), [category]);

  // a posição vem do tipo: as guias nas guias, as outras linhas no eixo
  const pick = (item: CatalogItem | null, variant = '') => setChoice(item && { item, variant, position: positionFor(item) });
  const asLines = !q.trim() && category === 'linhas';

  return (
    <div role="dialog" aria-modal="true" aria-label="Escolher a marcação" className="fixed inset-0 z-50 flex flex-col bg-slate-950 [color-scheme:dark] pb-[var(--rm-safe-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-slate-100">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        <h1 className="min-w-0 flex-1 truncate font-semibold">{existing ? `Marcação de “${existing.name}”` : 'O que vai medir?'}</h1>
        <button className={btn} onClick={close} aria-label="Fechar e voltar ao mapa">✕</button>
      </header>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-3xl space-y-3 p-3">
          <input className={input} type="search" value={q} onChange={(e) => (setQ(e.target.value), setChoice(null))} placeholder="Procurar: LBC, seta, STOP, M11…" aria-label="Procurar marcação" />
          {!q.trim() && (
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6" role="group" aria-label="Categoria">
              {(Object.keys(CATEGORIES) as Category[]).map((c) => (
                <button key={c} aria-pressed={category === c} className={`min-h-11 rounded-lg border px-1.5 py-1.5 text-xs font-medium leading-tight ${category === c ? 'border-sky-500 bg-sky-900 text-sky-100' : 'border-slate-600 text-slate-300'}`}
                  onClick={() => (setChoice(null), open(c, stage.measurementId ? { measurementId: stage.measurementId } : {}))}>
                  {CATEGORIES[c]}
                </button>
              ))}
            </div>
          )}
          {all && !list.length && <Note>{unit ? `Nesta categoria não há marcações medidas em ${unit}.` : 'Nenhuma marcação corresponde à procura.'}</Note>}
          {asLines ? <LineChooser list={list} value={choice?.item ?? null} onPick={pick} /> : <Cards list={list} choice={choice} onPick={pick} />}
        </div>
      </div>
      {choice && <Ready key={`${choice.item.id}|${choice.variant}`} choice={choice} onPosition={(position) => setChoice({ ...choice, position })} measurementId={stage.measurementId ?? null} />}
    </div>
  );
}

function Cards({ list, choice, onPick }: { list: CatalogItem[]; choice: Choice | null; onPick: (c: CatalogItem, variant?: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Marcação">
      {list.flatMap((c) => {
        const vs = variantsOf(c);
        // cada símbolo tem o seu cartão: escolhe-se pelo desenho
        return (vs.length ? vs : ['']).map((v) => {
          const on = choice?.item.id === c.id && choice.variant === v;
          const ch = { item: c, variant: v };
          return (
            <button key={`${c.id}|${v}`} role="radio" aria-checked={on} onClick={() => onPick(c, v)} className={`flex flex-col gap-2 rounded-xl border p-2 text-left ${on ? 'border-sky-500 bg-sky-950' : 'border-slate-700'}`}>
              {(needsImage(c) || hashOf(ch)) && <MarkImage hash={hashOf(ch)} of={c.id} variant={v} alt={lineName({ name: c.name, variant: v })} className="h-20 w-full" />}
              <span>
                <span className="block text-sm font-medium leading-tight">{v || c.name}</span>
                <span className="mt-0.5 block text-xs text-slate-400">{[c.code || 'sem código RST', /^setas/i.test(c.group) ? c.group.replace('Sel. ', 'de ') : ''].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          );
        });
      })}
    </div>
  );
}

/** Dados do elemento escolhido e como medi-lo, conforme a unidade do catálogo. */
function Ready({ choice, onPosition, measurementId }: { choice: Choice; onPosition: (p: LinePosition) => void; measurementId: string | null }) {
  const { item: c } = choice;
  const go = usePaintFlow((s) => s.go);
  const [t, setT] = useState('');
  const [err, setErr] = useState('');
  const qty = parseQty(t);
  const whole = c.unit !== 'un' || qty === null || Number.isInteger(qty);
  const missing = hasPosition(c) && !choice.position;
  const bars = hasBars(c) && !measurementId;
  const label: Record<MarkUnit, string> = { ml: 'Comprimento já medido (m)', 'm²': 'Área já medida (m²)', un: 'Quantidade (un)' };
  const typed = (
    <form className="flex items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      if (qty !== null && whole && !missing) go({ at: 'confirmar', choice, measurementId: null, qty, tool: null });
    }}>
      <label className="min-w-0 flex-1 text-xs text-slate-400">
        {label[c.unit]}
        <input className={`${input} mt-1`} inputMode={c.unit === 'un' ? 'numeric' : 'decimal'} value={t} onChange={(e) => setT(e.target.value)} aria-invalid={t !== '' && (qty === null || !whole)} />
      </label>
      <button className={c.unit === 'un' ? btnMain : btn} disabled={qty === null || !whole || missing}>Continuar</button>
    </form>
  );
  return (
    <section aria-label="Marcação escolhida" className="max-h-[65%] shrink-0 overflow-y-auto border-t border-sky-700 bg-slate-900 px-3 py-3 shadow-2xl">
      <div className="mx-auto max-w-3xl space-y-2.5">
        <div className="flex items-center gap-3">
          {(needsImage(c) || hashOf(choice)) && <MarkImage hash={hashOf(choice)} of={c.id} variant={choice.variant} alt={lineName({ name: c.name, variant: choice.variant })} className="h-14 w-16" />}
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight">{lineName({ name: c.name, variant: choice.variant })}</p>
            <p className="text-xs text-slate-400">{[c.code ? `RST ${c.code}` : 'sem código RST', configOf(c)].filter(Boolean).join(' · ')}</p>
            <p className="text-xs text-slate-300">{bars ? <>Largura habitual <b>{fmt(BAR_WIDTH)} m</b></> : <>Fator <b>{fmtFactor(c.factor)}</b> m² por {c.unit}</>}</p>
          </div>
        </div>
        {c.factor === null && <Note tone="warn">Pendente de configuração: o fator ainda não está confirmado. Pode medir, mas a área só se calcula depois.</Note>}
        {hasPosition(c) && (
          <div>
            <p className="mb-1 text-xs text-slate-400">Posição da linha{missing && <b className="text-amber-200"> — escolha para continuar</b>}</p>
            <PositionPicker item={c} value={choice.position} onChange={onPosition} />
          </div>
        )}
        {measurementId && c.unit === 'm²' && c.factor === 1 && <p className="text-xs text-amber-200">O fator é 1: só está certo se contornou apenas a superfície pintada, sem os intervalos.</p>}
        {measurementId ? (
          <button className={`${btnMain} w-full`} disabled={missing} onClick={() => go({ at: 'confirmar', choice, measurementId, qty: null, tool: null })}>Usar esta marcação</button>
        ) : bars ? (
          <BarsForm label="Continuar" onSubmit={(b) => go({ at: 'confirmar', choice, measurementId: null, qty: barsQty(b), tool: null, bars: b })} />
        ) : (
          <>
            {c.unit === 'un' && typed}
            <div className={`grid gap-1.5 ${TOOLS[c.unit].length > 1 ? 'grid-cols-2 sm:grid-cols-3' : ''}`}>
              {TOOLS[c.unit].map(({ tool, label: l }, k) => (
                <button key={tool} disabled={missing} className={k === 0 && c.unit !== 'un' ? btnMain : btn} onClick={() => void runTool(choice, tool).catch((e: Error) => setErr(e.message))}>{l}</button>
              ))}
            </div>
            {c.unit === 'm²' && c.factor === 1 && <p className="text-xs text-amber-200">O fator é 1: contorne só a superfície pintada (cada barra ou quadrado), sem os intervalos.</p>}
            {c.unit !== 'un' && typed}
            {err && <Note tone="error">{err}</Note>}
          </>
        )}
      </div>
    </section>
  );
}

// ───────────────────────────── confirmar ─────────────────────────────

const panel = 'absolute bottom-2 left-2 right-[4.5rem] z-30 max-h-[calc(100%-1rem)] overflow-y-auto rounded-xl border border-amber-500/70 bg-slate-900/97 p-3 text-slate-100 shadow-xl sm:left-1/2 sm:right-auto sm:w-[min(30rem,calc(100%-1rem))] sm:-translate-x-1/2';

function Confirm({ stage }: { stage: At<'confirmar'> }) {
  const { choice, measurementId, tool } = stage;
  const { item: c, variant } = choice;
  const { go, close } = usePaintFlow.getState();
  const { projects, activeProject } = useSyncStore();
  const m = useLive(async () => (measurementId ? (await measureDb.measurements.get(measurementId)) ?? null : null), [measurementId]);
  const [position, setPosition] = useState(choice.position ?? positionFor(c));
  const [zone, setZone] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const suggested = useMemo(() => {
    if (m) return placeText(m);
    const g = useGpsStore.getState();
    return !measurementId && g.fix && g.status === 'ok' && !isStale(g.fix) ? placeText({ kind: 'pontos', coords: [g.fix.lonLat] }) : '';
  }, [m, measurementId]);
  const autoAdd = useRef<(() => void) | null>(null);
  const ran = useRef(false);
  useEffect(() => {
    if (!autoAdd.current || ran.current) return;
    ran.current = true;
    autoAdd.current();
  });
  if (measurementId && m === undefined) return null;

  const measured = m ? measuredQty(m) : null;
  const qty = measured ? roundQty(measured.value) : (stage.qty ?? 0);
  const ok = qty > 0 && (!measured || measured.unit === c.unit);
  const missing = hasPosition(c) && !position;
  const total = { qty: qty * passes(position), position, unit: c.unit, factor: c.factor, bars: stage.bars };
  const project = projects.find((p) => p.id === (m?.projectId ?? activeProject));
  const ro = readOnlyReason(project);

  const add = async () => {
    setBusy(true);
    setErr('');
    try {
      const l = newLine(c, { qty, variant, position, zone: (zone ?? suggested).trim(), notes: notes.trim(), by: userName() || '—', bars: stage.bars, ...(m ? { measurementId: m.id } : {}) });
      const { docId } = await addToSheet(m?.projectId ?? activeProject, l);
      if (m && position) {
        // o mapa mostra a mesma posição; com eixo e guias na mesma medida, mostra as duas
        const role = tool ? position : unionRole(roleOf(m), position);
        if (role !== roleOf(m)) await useMeasureStore.getState().update(m.id, { route: withRole(m.route, role) }).catch(() => useMeasureStore.getState().setNotice('A medição foi adicionada, mas a posição não ficou gravada na medida do mapa.'));
      }
      go({ at: 'feito', choice: { ...choice, position }, lineId: l.id, docId, tool });
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  // medida do mapa com a marcação escolhida: entra logo. Só se para aqui quando há algo a decidir.
  const auto = !!m && ok && !missing && !ro && m.multiplier === 1 && !err;
  autoAdd.current = auto ? () => void add() : null;
  if (auto) return null;

  return (
    <section role="region" aria-label="Confirmar a medição" className={`${panel} space-y-2.5`}>
      <div className="flex items-center gap-3">
        {(needsImage(c) || hashOf(choice)) && <MarkImage hash={hashOf(choice)} of={c.id} variant={variant} alt={lineName({ name: c.name, variant })} className="h-14 w-16" />}
        <div className="min-w-0">
          <p className="text-sm font-semibold leading-tight">{lineName({ name: c.name, variant })}</p>
          <p className="text-xs text-slate-400">{[c.code ? `RST ${c.code}` : 'sem código RST', c.group].join(' · ')}</p>
        </div>
      </div>
      <div className="rounded-lg bg-slate-800 p-2.5 text-center" role="status">
        <p className="text-xs text-slate-300">{calcText(total)}</p>
        <p className="text-2xl font-semibold text-sky-300">{c.factor === null ? 'fator pendente' : `${fmt(lineArea({ factor: c.factor, qty: total.qty }))} m²`}</p>
        <p className="text-[11px] text-slate-400">área efetivamente pintada</p>
      </div>
      {hasPosition(c) && <PositionPicker item={c} value={position} onChange={setPosition} />}
      {position === 'guias' && m && m.multiplier !== 1 && <Note tone="warn">Esta medida do mapa já tem o multiplicador {m.multiplier}. Se ele já conta as duas guias, escolha Eixo ou retire-o no mapa, para não contar a mais.</Note>}
      {!ok && <Note tone="error">A medida não serve para esta marcação (que se mede em {c.unit}).</Note>}
      {m && isOrthoKind(m.kind) && <Note tone="warn">Comprimento estimado na ortofoto, sem precisão topográfica.</Note>}
      {m?.gpsAccuracy != null && <p className="text-xs text-slate-400">Medido com GPS; pior precisão declarada ± {Math.round(m.gpsAccuracy)} m.</p>}
      <label className="block text-xs text-slate-400">
        Localização
        <input className={`${input} mt-1`} maxLength={200} value={zone ?? suggested} onChange={(e) => setZone(e.target.value)} placeholder="Ex.: EN125, sentido Faro" />
      </label>
      <label className="block text-xs text-slate-400">
        Observações (opcional)
        <input className={`${input} mt-1`} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <p className="text-xs text-slate-400">Projeto: {project?.name ?? 'Projeto local'}</p>
      {ro && <Note tone="warn">{ro}</Note>}
      {err && <Note tone="error">{err}</Note>}
      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        <button className={`${btnMain} flex-1 py-3`} disabled={busy || !ok || missing || !!ro} onClick={() => void add()}>Adicionar às medições</button>
        <button className={`${btn} flex-1`} disabled={busy} onClick={close}>Não adicionar</button>
      </div>
      {m && <p className="text-[11px] text-slate-500">Sem adicionar, a medida fica só na lista do mapa, como “{m.name}”. Pode dar-lhe uma marcação mais tarde.</p>}
    </section>
  );
}

/** Tirar da folha o que acabou de entrar; a medida continua no mapa. */
function Undo({ docId, lineIds }: { docId: string; lineIds: string[] }) {
  const [err, setErr] = useState('');
  return (
    <>
      <button className={`${btn} flex-1`} onClick={() => void removeLines(docId, lineIds).then(() => usePaintFlow.getState().close(), (e: Error) => setErr(e.message))}>Retirar da folha</button>
      {err && <Note tone="error">{err}</Note>}
    </>
  );
}

function Joined({ stage }: { stage: At<'junto'> }) {
  const { close } = usePaintFlow.getState();
  const lines = useLive(async () => (await measureDb.prodDocs.get(stage.docId))?.data.lines.filter((l) => stage.lineIds.includes(l.id)) ?? [], [stage.docId, stage.lineIds]);
  const again = () => {
    const s = useMeasureStore.getState();
    const role = s.role;
    close();
    if (stage.kind === 'distancia') s.openTwoPoint();
    else s.startDraw(stage.kind);
    s.setRole(role);
  };
  return (
    <section role="region" aria-label="Medição na folha" className={`${panel} space-y-2.5`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 text-sm" role="status">
          <p className="text-emerald-300">✔ Já está na folha de medições</p>
          {lines?.map((l) => (
            <p key={l.id}>
              {l.position && <b>{POSITION_LABEL[l.position]} · </b>}{lineName(l)}: {qtyText(l)} <b className="whitespace-nowrap text-sky-300">= {l.factor === null ? 'fator pendente' : `${fmt(lineArea(l))} m²`}</b>
            </p>
          ))}
        </div>
        <button className="rounded px-2 py-0.5 text-slate-400 hover:bg-slate-700" onClick={close} aria-label="Fechar">✕</button>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button className={`${btnMain} flex-1`} onClick={again}>Medir outra igual</button>
        <button className={`${btn} flex-1`} onClick={() => (close(), useProdUi.getState().show('medicoes'))}>Ver medições</button>
        <Undo docId={stage.docId} lineIds={stage.lineIds} />
      </div>
    </section>
  );
}

function Done({ stage }: { stage: At<'feito'> }) {
  const { choice, tool } = stage;
  const { open, close } = usePaintFlow.getState();
  const line = useLive(async () => (await measureDb.prodDocs.get(stage.docId))?.data.lines.find((l) => l.id === stage.lineId) ?? null, [stage.docId, stage.lineId]);
  return (
    <section role="region" aria-label="Medição adicionada" className={`${panel} space-y-2.5`}>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-sm" role="status">
          <span className="text-emerald-300">✔ Adicionada a Pinturas.</span> {lineName({ name: choice.item.name, variant: choice.variant })}{line?.position && ` · ${POSITION_LABEL[line.position]}`}
          {line && <b className="whitespace-nowrap text-sky-300"> {line.factor === null ? 'fator pendente' : `${fmt(lineArea(line))} m²`}</b>}
        </p>
        <button className="rounded px-2 py-0.5 text-slate-400 hover:bg-slate-700" onClick={close} aria-label="Fechar">✕</button>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button className={`${btnMain} flex-1`} onClick={() => (tool ? void runTool(choice, tool) : open(categoryOf(choice.item), { choice }))}>Medir outra igual</button>
        <button className={`${btn} flex-1`} onClick={() => open(categoryOf(choice.item))}>Outra marcação</button>
        <button className={`${btn} flex-1`} onClick={() => (close(), useProdUi.getState().show('medicoes'))}>Ver medições</button>
        <Undo docId={stage.docId} lineIds={[stage.lineId]} />
      </div>
    </section>
  );
}
