/**
 * Estado do percurso GPS em curso e da revisão de um percurso.
 * A gravação continua enquanto a aplicação estiver aberta (mesmo com o painel fechado); se a
 * aplicação for fechada, o percurso fica guardado e é proposto para retomar ao reabrir.
 */
import { create } from 'zustand';
import { buildTrackGeometry, geodesicDistance, measure, noFixPeriods, type LonLat, type MotionState, type RawFix, type TrackMode } from '@roadmeasure/geo';
import { singleFlight } from '../../store/singleFlight';
import { useGpsStore, type GpsFix } from '../gps/gpsStore';
import { useMeasureStore } from '../measure/measureStore';
import { measureDb, type TrackPointRow, type TrackRow } from '../measure/db';
import type { RoadPlan } from '../producao/roadPlan';
import { trackPaint, usePaintFlow } from '../producao/paintFlow';
import {
  TrackSession,
  finishTrack,
  insertPoint,
  listTracks,
  movePoint,
  refilter,
  resetPoint,
  restorePoint,
  setIncludeGaps,
  togglePoint,
  toRow,
  trackPoints,
  unfinishedTracks,
} from './trackDb';

type WakeLockLike = { release(): Promise<void>; addEventListener?(type: 'release', cb: () => void): void };

interface TrackState {
  session: TrackSession | null;
  /** Percurso mostrado (em gravação ou em revisão). */
  track: TrackRow | null;
  points: TrackPointRow[];
  unfinished: TrackRow[];
  /** Revisão: ponto selecionado e ação pendente no mapa. */
  reviewing: boolean;
  selectedSeq: number | null;
  mapAction: 'mover' | 'inserir' | null;
  wakeLock: boolean;
  /** Posições recebidas que ainda não ficaram guardadas no aparelho (0 = tudo guardado). */
  unsaved: number;
  /** A pausar, terminar ou descartar: um segundo toque não repete a ação. */
  ending: boolean;
  error: string | null;
  /** Estado de movimento estimado pelo filtro durante a gravação (E3; null sem dados suficientes). */
  motion: MotionState | null;

  checkUnfinished(): Promise<void>;
  restoreSelected(): Promise<void>;
  /** `road`: medir eixo + guias, com o tipo do eixo a mudar pelo caminho. */
  start(mode: TrackMode, road?: RoadPlan): Promise<void>;
  setRoad(fn: (p: RoadPlan) => RoadPlan): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  finish(): Promise<void>;
  discard(): Promise<void>;
  recover(t: TrackRow): Promise<void>;
  openReview(trackId: string): Promise<void>;
  closeReview(apply: boolean): Promise<void>;
  selectPoint(seq: number | null): void;
  setMapAction(a: 'mover' | 'inserir' | null): void;
  toggleSelected(): Promise<void>;
  resetSelected(): Promise<void>;
  mapClick(p: LonLat): Promise<void>;
  setIncludeGaps(v: boolean): Promise<void>;
  refilterAll(): Promise<void>;
}

let unsubGps: (() => void) | null = null;
let wake: WakeLockLike | null = null;

async function acquireWake(set: (p: Partial<TrackState>) => void) {
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<WakeLockLike> } }).wakeLock;
    if (!wl) return set({ wakeLock: false });
    if (wake) return set({ wakeLock: true });
    const w = await wl.request('screen');
    wake = w;
    // libertado pelo sistema (página escondida, bateria fraca…): mostrar e voltar a pedir ao regressar
    w.addEventListener?.('release', () => {
      if (wake === w) {
        wake = null;
        set({ wakeLock: false });
      }
    });
    set({ wakeLock: true });
  } catch {
    set({ wakeLock: false });
  }
}
function releaseWake(set: (p: Partial<TrackState>) => void) {
  void wake?.release().catch(() => undefined);
  wake = null;
  set({ wakeLock: false });
}

/** Posição recebida → posição gravada (com a hora de receção e a marca de regresso do segundo plano). */
export const fixToRaw = (f: GpsFix, resumed = false): RawFix => ({
  t: f.timestamp,
  lon: f.lonLat[0],
  lat: f.lonLat[1],
  acc: f.accuracy,
  speed: f.speed,
  heading: f.heading,
  alt: f.altitude,
  altAcc: f.altitudeAccuracy,
  rx: f.receivedAt,
  ...(resumed ? { resumed: true } : {}),
});

/**
 * Segundo plano: o navegador deixa de entregar posições quando o ecrã bloqueia ou a aplicação
 * fica escondida, e liberta o bloqueio do ecrã. Ao voltar, a 1.ª posição é marcada (abre uma
 * lacuna) e o bloqueio do ecrã é pedido de novo.
 */
let hiddenWhileRecording = false;

/**
 * E14: comprimento do segmento que CHEGA a cada ponto, guardado no próprio objeto do ponto (os
 * objetos mantêm-se entre posições durante a gravação). Só é reaproveitado se as coordenadas forem
 * exatamente as mesmas; um ponto movido é um objeto novo. Resultado idêntico ao cálculo completo.
 */
const segMemo = new WeakMap<TrackPointRow, { ax: number; ay: number; bx: number; by: number; d: number }>();
/** E14: o mesmo estado dos pontos não é resumido duas vezes (painel e gravação pedem-no em conjunto). */
const statsMemo = new WeakMap<TrackPointRow[], { gaps: boolean; value: ReturnType<typeof computeTrackStats> }>();

/** Resumo de um percurso a partir dos pontos (com memória por estado dos pontos). */
export function trackStats(track: TrackRow | null, points: TrackPointRow[]) {
  const gaps = track?.includeGaps ?? false;
  const hit = statsMemo.get(points);
  if (hit && hit.gaps === gaps) return hit.value;
  const value = computeTrackStats(gaps, points);
  statsMemo.set(points, { gaps, value });
  return value;
}

function computeTrackStats(includeGaps: boolean, points: TrackPointRow[]) {
  const geom = buildTrackGeometry(points, includeGaps);
  const bySeq = new Map(points.map((p) => [p.seq, p]));
  let k = 0;
  const dist = (a: LonLat, b: LonLat) => {
    const o = bySeq.get(geom.seqs[++k]);
    const c = o && segMemo.get(o);
    if (c && c.ax === a[0] && c.ay === a[1] && c.bx === b[0] && c.by === b[1]) return c.d;
    const d = geodesicDistance(a, b);
    if (o) segMemo.set(o, { ax: a[0], ay: a[1], bx: b[0], by: b[1], d });
    return d;
  };
  const r = measure('percurso', geom.coords, geom.breaks, dist);
  const byPart = new Map<number, { a: number; b: number }>();
  for (const p of points) {
    const x = byPart.get(p.part);
    if (!x) byPart.set(p.part, { a: p.t, b: p.t });
    else {
      x.a = Math.min(x.a, p.t);
      x.b = Math.max(x.b, p.t);
    }
  }
  let ms = 0;
  for (const v of byPart.values()) ms += v.b - v.a;
  const gapLen = geom.breaks.reduce((s, idx, k) => (geom.breakKinds[k] === 'lacuna' ? s + r.segments[idx - 1] : s), 0);
  return {
    geom,
    distance: r.length,
    excluded: r.excludedLength,
    gapLength: gapLen,
    gaps: geom.breakKinds.filter((k) => k === 'lacuna').length,
    pauses: geom.breakKinds.filter((k) => k === 'pausa').length,
    used: geom.coords.length,
    received: points.filter((p) => p.manual !== 'adicionado').length,
    rejected: points.filter((p) => p.status === 'rejeitado').length,
    /** Regressos do segundo plano durante a gravação (cada um abre uma lacuna). */
    resumes: points.filter((p) => p.resumed).length,
    /** Períodos sem posições recebidas (> NO_FIX_S), por parte; nada é inventado para os preencher. */
    noFix: noFixPeriods(points),
    /** Posições com avisos de validação (velocidade/rumo/altitude ignorados). */
    flagged: points.filter((p) => p.flags && p.flags.length).length,
    seconds: ms / 1000,
  };
}

export const useTrackStore = create<TrackState>((set, get) => {
  /** Uma ação de cada vez sobre a gravação; se falhar, o percurso continua aberto e o motivo aparece. */
  const once = async (fn: (s: TrackSession) => Promise<void>) => {
    const s = get().session;
    if (!s || get().ending) return;
    set({ ending: true, error: null });
    try {
      await fn(s);
      set({ ending: false });
    } catch (e) {
      const text = (e as Error).message;
      set({ ending: false, error: text });
      // não terminou: as posições que chegaram entretanto continuam a contar
      for (const raw of held.splice(0)) feed(raw);
      alert(text);
    } finally {
      held.length = 0;
    }
  };
  /** Posições recebidas enquanto se pausa ou termina. */
  const held: RawFix[] = [];
  const feed = (raw: RawFix) => {
    const sess = get().session;
    if (!sess || sess.track.status !== 'gravando') return;
    void sess.add(raw).then((out) => {
      if (!out.length || get().session !== sess) return;
      const pts = [...get().points];
      for (const r of out) {
        const k = pts.findIndex((x) => x.seq === r.seq);
        if (k >= 0) pts[k] = { ...pts[k], status: r.decision.status, reason: r.decision.reason, gap: r.decision.gap, flags: r.decision.flags ?? null };
        else pts.push(toRow(sess.track.id, r.seq, sess.track.part, raw, r.decision));
      }
      set({ points: pts, motion: sess.motion });
    });
  };
  const listen = () => {
    const current = get().session;
    if (current) current.onUnsaved = (n) => get().session === current && set({ unsaved: n });
    unsubGps?.();
    hiddenWhileRecording = false;
    let lastT = 0;
    unsubGps = useGpsStore.subscribe((s, p) => {
      const f = s.fix;
      if (!f || f === p.fix || f.timestamp === lastT) return;
      lastT = f.timestamp;
      const sess = get().session;
      if (!sess || sess.track.status !== 'gravando') return;
      const raw = fixToRaw(f, hiddenWhileRecording);
      hiddenWhileRecording = false;
      if (get().ending) held.push(raw);
      else feed(raw);
    });
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (get().session?.track.status !== 'gravando') return;
      if (document.visibilityState === 'hidden') hiddenWhileRecording = true;
      // o navegador liberta o bloqueio do ecrã quando a página fica escondida: pedir de novo
      else void acquireWake(set);
    });
  }
  const stopListening = () => {
    unsubGps?.();
    unsubGps = null;
  };

  return {
    session: null,
    motion: null,
    track: null,
    points: [],
    unfinished: [],
    reviewing: false,
    selectedSeq: null,
    mapAction: null,
    wakeLock: false,
    unsaved: 0,
    ending: false,
    error: null,

    async checkUnfinished() {
      if (get().session) return;
      set({ unfinished: await unfinishedTracks() });
    },

    start: singleFlight(async (mode: TrackMode, road?: RoadPlan) => {
      if (get().session) return;
      // maior número + 1: apagar um percurso não faz repetir o nome de outro
      const n = Math.max(0, ...(await listTracks()).map((t) => Number(/^Percurso (\d{1,6})$/.exec(t.name)?.[1] ?? 0))) + 1;
      let sess: TrackSession;
      try {
        sess = await TrackSession.start(mode, `Percurso ${n}`, road);
      } catch (e) {
        // ex.: projeto ativo só de leitura
        set({ error: (e as Error).message });
        alert((e as Error).message);
        usePaintFlow.getState().abandon();
        return;
      }
      trackPaint.started(sess.track.id);
      set({ session: sess, track: sess.track, points: [], reviewing: false, selectedSeq: null, error: null, unsaved: 0, unfinished: [] });
      useGpsStore.getState().start();
      useGpsStore.getState().setFollow(true);
      listen();
      await acquireWake(set);
    }),

    async setRoad(fn) {
      const s = get().session;
      if (!s?.track.road) return;
      const next = fn(s.track.road);
      if (next === s.track.road) return;
      const saved = s.setRoad(next);
      set({ track: s.track });
      await saved;
    },

    pause: () =>
      once(async (s) => {
        await s.pause();
        // o fecho da parte pode ter revisto a última posição (E3): recarregar
        set({ track: s.track, points: await trackPoints(s.track.id), motion: null });
        releaseWake(set);
      }),

    resume: () =>
      once(async (s) => {
        await s.resume();
        set({ track: s.track });
        useGpsStore.getState().start();
        listen();
        await acquireWake(set);
      }),

    finish: () =>
      once(async (s) => {
        // só se deixa de ouvir o GPS depois de o percurso estar mesmo terminado: se falhar, continua a gravar
        const m = await s.finish();
        stopListening();
        releaseWake(set);
        const track = (await listTracks()).find((t) => t.id === s.track.id) ?? s.track;
        set({ session: null, track, motion: null, unsaved: 0 });
        await useMeasureStore.getState().load();
        if (m) useMeasureStore.getState().select(m.id);
        else set({ error: 'O percurso tem menos de 2 pontos válidos — não foi criada nenhuma medição. Os pontos recebidos ficaram guardados.' });
        // abrir a revisão logo a seguir
        await get().openReview(s.track.id);
      }),

    discard: () =>
      once(async (s) => {
        await s.discard();
        stopListening();
        releaseWake(set);
        trackPaint.discarded(s.track.id);
        set({ session: null, track: null, points: [], motion: null, unsaved: 0 });
      }),

    recover: singleFlight(async (t: TrackRow) => {
      if (get().session) return;
      const sess = await TrackSession.recover(t);
      trackPaint.recovered(t.id);
      set({ session: sess, track: sess.track, points: await trackPoints(t.id), unfinished: [], reviewing: false });
      listen();
    }),

    async openReview(trackId) {
      if (get().session) return;
      const t = (await listTracks()).find((x) => x.id === trackId) ?? null;
      set({ track: t, points: await trackPoints(trackId), reviewing: true, selectedSeq: null, mapAction: null });
    },

    async closeReview(apply) {
      const t = get().track;
      if (apply && t) {
        const before = t.measurementId ? await measureDb.measurements.get(t.measurementId) : undefined;
        const after = await finishTrack(t.id, 'Revisão do percurso GPS');
        await useMeasureStore.getState().load();
        if (before && after) await import('../producao/sheetFollow').then((s) => s.askChanged(before, after));
      }
      set({ reviewing: false, track: null, points: [], selectedSeq: null, mapAction: null, error: null });
      // só agora a distância é a definitiva: segue para a marcação escolhida, se havia uma
      if (!t) return;
      const m = useMeasureStore.getState().list.find((x) => x.trackId === t.id) ?? null;
      if (t.road && m) {
        // já calculado antes (revisão reaberta): não volta a pedir
        const done = (await measureDb.prodDocs.toArray()).some((d) => !d.deletedAt && d.data.lines.some((l) => l.measurementId === m.id));
        if (!done) usePaintFlow.getState().go({ at: 'estrada-resumo', trackId: t.id, measurementId: m.id });
      } else trackPaint.reviewed(t.id, m?.id ?? null);
    },

    selectPoint(seq) {
      set({ selectedSeq: seq, mapAction: null });
    },
    setMapAction(a) {
      set({ mapAction: a });
    },

    async toggleSelected() {
      const { track, selectedSeq } = get();
      if (!track || selectedSeq === null) return;
      await togglePoint(track.id, selectedSeq);
      set({ points: await trackPoints(track.id) });
    },
    async restoreSelected() {
      const { track, selectedSeq } = get();
      if (!track || selectedSeq === null) return;
      await restorePoint(track.id, selectedSeq);
      set({ points: await trackPoints(track.id) });
    },
    async resetSelected() {
      const { track, selectedSeq } = get();
      if (!track || selectedSeq === null) return;
      await resetPoint(track.id, selectedSeq);
      set({ points: await trackPoints(track.id) });
    },

    async mapClick(p) {
      const { track, selectedSeq, mapAction } = get();
      if (!track || selectedSeq === null || !mapAction) return;
      if (mapAction === 'mover') await movePoint(track.id, selectedSeq, p);
      else await insertPoint(track.id, selectedSeq, p);
      set({ points: await trackPoints(track.id), mapAction: null });
    },

    async setIncludeGaps(v) {
      const t = get().track;
      if (!t) return;
      set({ track: await setIncludeGaps(t.id, v) });
    },

    async refilterAll() {
      const t = get().track;
      if (!t) return;
      await refilter(t.id);
      set({ points: await trackPoints(t.id) });
    },
  };
});
