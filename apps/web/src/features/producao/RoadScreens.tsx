/** Eixo + guias num percurso: escolher os tipos antes de arrancar e calcular no fim. */
import { useCallback, useMemo, useState } from 'react';
import { buildTrackGeometry, type TrackMode } from '@roadmeasure/geo';
import { measureDb } from '../measure/db';
import { withRole } from '../measure/lineRole';
import { useMeasureStore } from '../measure/measureStore';
import { readOnlyReason } from '../measure/projects';
import { userName } from '../pk/identity';
import { useSyncStore } from '../sync/syncStore';
import { trackPoints } from '../track/trackDb';
import { trackStats, useTrackStore } from '../track/trackStore';
import { listCatalog } from './catalogRepo';
import { addAllToSheet } from './docRepo';
import LinePicker from './LinePicker';
import { POSITION_LABEL, fmt, fmtFactor, lineArea, lineFor, parseQty, qtyText, type CatalogItem, type LinePosition } from './model';
import { usePaintFlow } from './paintFlow';
import { placeText } from './paintTools';
import { useProdUi } from './prodUi';
import { axisTotals, roadArea, roadLines, stretchesOf, tidy, type Stretch } from './roadPlan';
import { lastLines } from './toolMark';
import { Field, Note, btn, btnMain, input, useLive } from './ui';

const LAST = 'roadmeasure.pinturas.estrada';
const readLast = (): { guia?: string; eixo?: string } => {
  try {
    return JSON.parse(localStorage.getItem(LAST) ?? '{}') as { guia?: string; eixo?: string };
  } catch {
    return {};
  }
};
const shell = 'fixed inset-0 z-50 flex flex-col bg-slate-950 [color-scheme:dark] pb-[var(--rm-safe-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-slate-100';

/** `mode`: já se escolheu a pé ou de carro no menu Medir. */
export function RoadSetup({ mode }: { mode?: TrackMode }) {
  const { close } = usePaintFlow.getState();
  const all = useLive(listCatalog, []);
  // no 1.º percurso valem os tipos já usados noutra forma de medir
  const last = useMemo(() => {
    const l = lastLines();
    return { guia: l.guias, eixo: l.eixo, ...readLast() };
  }, []);
  const [sel, setSel] = useState<{ guia?: CatalogItem | null; eixo?: CatalogItem | null }>({});
  const [open, setOpen] = useState<'guia' | 'eixo' | null>(null);
  const closePicker = useCallback(() => setOpen(null), []);
  const byId = (id: string | undefined, p: LinePosition) => (id === '' ? null : all ? lineFor(all, id, p) : undefined);
  const guia = sel.guia !== undefined ? sel.guia : byId(last.guia, 'guias');
  const eixo = sel.eixo !== undefined ? sel.eixo : byId(last.eixo, 'eixo');
  const ready = guia !== undefined && eixo !== undefined && !!(guia || eixo);
  const start = (mode: TrackMode) => {
    if (!ready) return;
    localStorage.setItem(LAST, JSON.stringify({ guia: guia?.id ?? '', eixo: eixo?.id ?? '' }));
    close();
    void useTrackStore.getState().start(mode, { guia: guia ?? null, eixo: [{ t: Date.now(), at: null, item: eixo ?? null }] });
  };
  const row = (k: 'guia' | 'eixo', title: string, hint: string, c: CatalogItem | null | undefined, none: string) => (
    <section className="space-y-2 rounded-xl border border-slate-700 bg-slate-900 p-3">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-xs text-slate-400">{hint}</p>
      <p className={`text-sm ${c === undefined ? 'text-amber-200' : 'font-semibold text-sky-200'}`}>{c === undefined ? 'Por escolher' : c ? `${c.name} · fator ${fmtFactor(c.factor)}` : none}</p>
      <button className={`${c === undefined ? btnMain : btn} w-full`} onClick={() => setOpen(k)}>{c === undefined ? 'Escolher' : 'Mudar'}</button>
    </section>
  );
  return (
    <div role="dialog" aria-modal="true" aria-label="Eixo + guias em percurso" className={shell}>
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        <h1 className="min-w-0 flex-1 truncate font-semibold">Eixo + guias em percurso</h1>
        <button className={btn} onClick={close} aria-label="Fechar e voltar ao mapa">✕</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-xl space-y-3 p-3">
          {row('guia', '1. Guias', 'Iguais em todo o percurso. Contam × 2 (lado direito e lado esquerdo).', guia, 'Sem guias')}
          {row('eixo', '2. Eixo no início', 'Pode mudar o tipo sempre que quiser durante o percurso.', eixo, 'Sem eixo')}
          {guia === null && eixo === null && <Note tone="warn">Escolha as guias ou o eixo.</Note>}
          {mode !== 'pe' && <p className="text-xs text-slate-400">Pare o carro em segurança antes de mudar o tipo do eixo. Não é preciso pôr o percurso em pausa.</p>}
        </div>
      </div>
      <footer className="shrink-0 border-t border-slate-700 bg-slate-900 p-3">
        <div className="mx-auto flex max-w-xl gap-2">
          {mode ? (
            <button className={`${btnMain} flex-1 py-3`} disabled={!ready} onClick={() => start(mode)}>{mode === 'pe' ? 'Iniciar a pé' : 'Iniciar de carro'}</button>
          ) : (
            <>
              <button className={`${btnMain} flex-[2] py-3`} disabled={!ready} onClick={() => start('carro')}>Iniciar de carro</button>
              <button className={`${btn} flex-1`} disabled={!ready} onClick={() => start('pe')}>A pé</button>
            </>
          )}
        </div>
      </footer>
      {open && (
        <LinePicker position={open === 'guia' ? 'guias' : 'eixo'} title={open === 'guia' ? 'Tipo das guias' : 'Tipo do eixo no início'} value={(open === 'guia' ? guia : eixo) ?? null} none={open === 'guia' ? 'Sem guias' : 'Sem eixo'} onClose={closePicker}>
          {(c) => <button className={`${btnMain} w-full py-3`} disabled={c === undefined} onClick={() => (setSel({ ...sel, [open]: c }), setOpen(null))}>Usar</button>}
        </LinePicker>
      )}
    </div>
  );
}

const metres = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',');

export function RoadSummary({ trackId, measurementId }: { trackId: string; measurementId: string }) {
  const { close } = usePaintFlow.getState();
  const projects = useSyncStore((s) => s.projects);
  const data = useLive(async () => {
    const [track, m, points] = await Promise.all([measureDb.tracks.get(trackId), measureDb.measurements.get(measurementId), trackPoints(trackId)]);
    return track?.road && m ? { m, road: track.road, gap: track.includeGaps ? 0 : trackStats(track, points).gapLength, ...stretchesOf(track.road, buildTrackGeometry(points, track.includeGaps), points) } : null;
  }, [trackId, measurementId]);
  const [edited, setEdited] = useState<Stretch[] | null>(null);
  const [guiaEdit, setGuia] = useState<CatalogItem | null>();
  const [open, setOpen] = useState<number | 'guia' | null>(null);
  const closePicker = useCallback(() => setOpen(null), []);
  const [zone, setZone] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const suggested = useMemo(() => (data ? placeText(data.m) : ''), [data]);
  if (!data) return null;
  const { m, total } = data;
  const list = edited ?? data.stretches;
  const guia = guiaEdit !== undefined ? guiaEdit : data.road.guia;
  const lines = roadLines(guia, list, total, { measurementId: m.id, zone: (zone ?? suggested).trim(), notes: notes.trim(), by: userName() || '—' });
  const project = projects.find((p) => p.id === m.projectId);
  const ro = readOnlyReason(project);
  const pending = lines.filter((l) => l.factor === null).length;
  const end = (i: number) => list[i + 1]?.start ?? total;

  const setStart = (i: number, text: string) => {
    const v = parseQty(text);
    if (v === null || v <= list[i - 1].start || v >= end(i)) return setErr(`O troço ${i + 1} tem de começar entre ${metres(list[i - 1].start)} m e ${metres(end(i))} m. Não foi mudado.`);
    setErr('');
    setEdited(list.map((s, k) => (k === i ? { ...s, start: v } : s)));
  };
  const split = (i: number) => setEdited([...list.slice(0, i + 1), { start: Math.round((list[i].start + end(i)) / 2), item: list[i].item }, ...list.slice(i + 1)]);
  const drop = (i: number) => setEdited(list.filter((_, k) => k !== i));

  const add = async () => {
    setBusy(true);
    setErr('');
    try {
      await addAllToSheet(m.projectId, lines);
      // o mapa passa a mostrar eixo e guias, e o total conta só o eixo que está pintado
      const eixoM = axisTotals(list, total).reduce((s, x) => s + (x.item ? x.length : 0), 0);
      const role = guia ? (eixoM > 0 ? 'ambos' : 'guias') : 'eixo';
      const partial = role !== 'guias' && total - eixoM > 0.01 ? Math.round(eixoM * 100) / 100 : undefined;
      await useMeasureStore.getState().update(m.id, { route: withRole(m.route, role, partial) }).catch(() => useMeasureStore.getState().setNotice('As medições foram adicionadas, mas a posição não ficou gravada na medida do mapa.'));
      setDone(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Cálculo das guias e do eixo" className={shell}>
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        <h1 className="min-w-0 flex-1 truncate font-semibold">{m.name}: guias e eixo</h1>
        <button className={btn} onClick={close} aria-label="Fechar e voltar ao mapa">✕</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-xl space-y-3 p-3">
          <section className="rounded-xl border border-slate-700 bg-slate-900 p-3" aria-label="Resultado">
            <p className="text-sm text-slate-300">Percurso: <b>{fmt(total, 2, 2)} m</b></p>
            <ul className="divide-y divide-slate-800">
              {lines.map((l) => (
                <li key={`${l.elementId}|${l.position}`} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block"><b>{POSITION_LABEL[l.position!]}</b> · {l.name}</span>
                    <span className="block text-xs text-slate-400">{qtyText(l)} × {fmtFactor(l.factor)}</span>
                  </span>
                  <b className="shrink-0 text-sky-300">{l.factor === null ? 'fator pendente' : `${fmt(lineArea(l))} m²`}</b>
                </li>
              ))}
            </ul>
            <p className="flex justify-between border-t border-slate-600 pt-2 font-semibold"><span>Área total</span><span className="text-sky-300">{fmt(roadArea(lines))} m²</span></p>
            {data.gap >= 1 && <Note tone="warn">{fmt(data.gap, 0, 0)} m ficaram sem sinal GPS e não estão contados. Para os contar em linha reta, abra a medida no mapa, toque em “Rever pontos” e ligue “Contabilizar lacuna”.</Note>}
            {pending > 0 && <Note tone="warn">{pending} tipo(s) com o fator pendente não entram no total.</Note>}
          </section>
          {done ? (
            <Note>✔ {lines.length} medição(ões) adicionada(s) a Pinturas.</Note>
          ) : (
            <>
              <section className="space-y-2 rounded-xl border border-slate-700 bg-slate-900 p-3">
                <h2 className="font-semibold">Troços do eixo</h2>
                <p className="text-xs text-slate-400">Se mudou o tipo tarde demais ou se esqueceu, corrija aqui.</p>
                <ol className="space-y-2">
                  {list.map((s, i) => (
                    <li key={`${i}-${list.length}`} className="space-y-2 rounded-lg border border-slate-700 p-2">
                      <p className="text-sm">
                        <b>{i + 1}. {s.item?.name ?? 'Sem eixo'}</b>
                        <span className="block text-xs text-slate-400">dos {fmt(s.start, 0, 0)} aos {fmt(end(i), 0, 0)} m · {fmt(end(i) - s.start, 2, 2)} m</span>
                      </p>
                      {i > 0 && <Field label="Começa aos (m)" inputMode="decimal" value={metres(s.start)} onSave={(t) => setStart(i, t)} />}
                      <div className="flex flex-wrap gap-2">
                        <button className={`${btn} flex-1`} onClick={() => setOpen(i)}>Mudar o tipo</button>
                        <button className={`${btn} flex-1`} disabled={end(i) - s.start < 2} onClick={() => split(i)}>Dividir</button>
                        {i > 0 && <button className={`${btn} flex-1`} onClick={() => drop(i)}>Juntar ao anterior</button>}
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="text-sm">Guias: <b>{guia?.name ?? 'sem guias'}</b> <button className="p-1 text-sky-300 underline" onClick={() => setOpen('guia')}>Mudar</button></p>
              </section>
              <label className="block text-xs text-slate-400">
                Localização
                <input className={`${input} mt-1`} maxLength={200} value={zone ?? suggested} onChange={(e) => setZone(e.target.value)} placeholder="Ex.: EN125, sentido Faro" />
              </label>
              <label className="block text-xs text-slate-400">
                Observações (opcional)
                <input className={`${input} mt-1`} maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
              <p className="text-xs text-slate-400">Projeto: {project?.name ?? 'Projeto local'}. Comprimento medido com GPS{m.gpsAccuracy !== null ? `; pior precisão declarada ± ${Math.round(m.gpsAccuracy)} m` : ''}.</p>
            </>
          )}
        </div>
      </div>
      <footer className="shrink-0 border-t border-slate-700 bg-slate-900 p-3">
        <div className="mx-auto max-w-xl space-y-2">
          {ro && <Note tone="warn">{ro}</Note>}
          {err && <Note tone="error">{err}</Note>}
          {done ? (
            <div className="flex gap-2">
              <button className={`${btnMain} flex-1 py-3`} onClick={() => (close(), useProdUi.getState().show('medicoes'))}>Ver medições</button>
              <button className={`${btn} flex-1`} onClick={close}>Voltar ao mapa</button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button className={`${btnMain} flex-[2] py-3`} disabled={busy || !lines.length || !!ro} onClick={() => void add()}>Adicionar às medições</button>
              <button className={`${btn} flex-1`} disabled={busy} onClick={close}>Agora não</button>
            </div>
          )}
        </div>
      </footer>
      {open !== null && (
        <LinePicker position={open === 'guia' ? 'guias' : 'eixo'} title={open === 'guia' ? 'Tipo das guias' : `Tipo do troço ${open + 1}`} value={open === 'guia' ? guia : list[open].item} none={open === 'guia' ? 'Sem guias' : 'Sem eixo'} onClose={closePicker}>
          {(c) => (
            <button className={`${btnMain} w-full py-3`} disabled={c === undefined} onClick={() => {
              if (open === 'guia') setGuia(c);
              else setEdited(tidy(list.map((s, k) => (k === open ? { ...s, item: c! } : s)), total));
              setOpen(null);
            }}>Usar</button>
          )}
        </LinePicker>
      )}
    </div>
  );
}
