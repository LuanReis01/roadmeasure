/**
 * Percursos GPS no IndexedDB (sem React): criação, gravação ponto a ponto, pausa, conclusão,
 * recuperação e revisão. Todas as posições recebidas são guardadas (aceites e rejeitadas, com o
 * motivo). Um percurso nunca é apagado: "descartar" só muda o estado.
 */
import {
  TRACK_PRESETS,
  TrackFilter,
  buildTrackGeometry,
  filterTrack,
  isUsed,
  type FilterDecision,
  type LonLat,
  type RawFix,
  type TrackMode,
  type TrackPoint,
} from '@roadmeasure/geo';
import { deviceId, userName } from '../pk/identity';
import { measureDb, type Measurement, type TrackEditAction, type TrackEditRow, type TrackPointRow, type TrackPointState, type TrackRow, type TrackStatus } from '../measure/db';
import { createMeasurement, enqueue, updateMeasurement } from '../measure/measureRepo';
import type { RoadPlan } from '../producao/roadPlan';
import { activeProjectId, assertWritable } from '../measure/projects';

export async function createTrack(mode: TrackMode, name: string, road?: RoadPlan): Promise<TrackRow> {
  const projectId = activeProjectId();
  await assertWritable(projectId);
  const now = new Date().toISOString();
  const t: TrackRow = {
    id: crypto.randomUUID(),
    name,
    mode,
    status: 'gravando',
    opts: { ...TRACK_PRESETS[mode] },
    includeGaps: false,
    part: 0,
    startedAt: now,
    endedAt: null,
    updatedAt: now,
    measurementId: null,
    projectId,
    deviceId: deviceId(),
    createdBy: userName() || '—',
    rev: 1,
    ...(road ? { road } : {}),
  };
  await measureDb.tracks.add(t);
  return t;
}

export async function setTrackFields(id: string, patch: Partial<TrackRow>): Promise<TrackRow> {
  return measureDb.transaction('rw', measureDb.tracks, measureDb.outbox, async () => {
    const cur = await measureDb.tracks.get(id);
    if (!cur) throw new Error('Percurso inexistente.');
    const next: TrackRow = { ...cur, ...patch, updatedAt: new Date().toISOString(), rev: cur.rev + 1 };
    await measureDb.tracks.put(next);
    if (next.status === 'terminado') await enqueue('track', id, next.rev);
    return next;
  });
}

export const setTrackStatus = (id: string, status: TrackStatus) => setTrackFields(id, { status, ...(status === 'terminado' || status === 'descartado' ? { endedAt: new Date().toISOString() } : {}) });

export async function trackPoints(trackId: string): Promise<TrackPointRow[]> {
  return measureDb.trackPoints.where('[trackId+seq]').between([trackId, -Infinity], [trackId, Infinity]).toArray();
}

/** Percursos interrompidos (a gravar ou em pausa quando a aplicação foi fechada). */
export async function unfinishedTracks(): Promise<TrackRow[]> {
  return (await measureDb.tracks.where('status').anyOf('gravando', 'pausado').toArray()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listTracks(): Promise<TrackRow[]> {
  return (await measureDb.tracks.toArray()).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export const toRow = (trackId: string, seq: number, part: number, f: RawFix, d: FilterDecision): TrackPointRow => ({
  trackId,
  seq,
  part,
  ...f,
  status: d.status,
  reason: d.reason,
  gap: d.gap,
  ...(d.flags ? { flags: d.flags } : {}),
  excluded: null,
  manual: null,
  orig: null,
});

/** Posição recebida e decisões revistas, à espera de ficarem guardadas no aparelho (`fix` null: só decisões). */
interface WriteJob {
  seq: number;
  part: number;
  fix: RawFix | null;
  out: { seq: number; decision: FilterDecision }[];
}

/** Tentativas seguidas ao pausar ou terminar, e pausa entre elas (ms). */
const FLUSH_TRIES = 4;
const FLUSH_WAIT_MS = 300;
/** Com gravações em falta, volta a tentar sozinho (ms), mesmo sem posições novas. */
const RETRY_MS = 2000;

/**
 * Sessão de gravação: mantém o filtro em memória e grava cada posição (e as decisões revistas)
 * no IndexedDB, por ordem.
 *
 * Uma gravação que falha (ex.: o iPhone fecha a ligação à base de dados, aparelho sem espaço) não
 * perde nada: a posição fica em `jobs` e volta a ser gravada até conseguir. Só sai de lá depois de guardada.
 */
export class TrackSession {
  private filter: TrackFilter;
  private nextSeq = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private jobs: WriteJob[] = [];
  private failed = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Chamado quando muda o número de posições por guardar (0 = tudo guardado). */
  onUnsaved: ((n: number) => void) | null = null;

  private constructor(
    public track: TrackRow,
    filter: TrackFilter,
    nextSeq: number,
  ) {
    this.filter = filter;
    this.nextSeq = nextSeq;
  }

  static async start(mode: TrackMode, name: string, road?: RoadPlan) {
    const t = await createTrack(mode, name, road);
    return new TrackSession(t, new TrackFilter(t.opts), 0);
  }

  /** Retoma um percurso interrompido: reconstrói o estado do filtro a partir dos pontos guardados. */
  static async recover(track: TrackRow) {
    const pts = (await trackPoints(track.id)).filter((p) => p.manual !== 'adicionado');
    const f = new TrackFilter(track.opts);
    let part = pts[0]?.part ?? 0;
    for (const p of pts) {
      if (p.part !== part) {
        part = p.part;
        f.closePart();
        f.startPart();
      }
      f.push(p.orig ? { ...p, lon: p.orig[0], lat: p.orig[1] } : p);
    }
    const s = new TrackSession(track, f, pts.length ? Math.floor(pts[pts.length - 1].seq) + 1 : 0);
    // a parte interrompida (aplicação fechada a gravar) termina aqui: fechá-la como numa pausa
    if (track.status === 'gravando') await s.writeRevisions(f.closePart(), pts.length);
    const lastPt = pts[pts.length - 1];
    if (lastPt) s.lastReceived = { t: lastPt.t, lon: lastPt.orig ? lastPt.orig[0] : lastPt.lon, lat: lastPt.orig ? lastPt.orig[1] : lastPt.lat };
    // ao reabrir fica sempre em pausa; retomar abre uma nova parte (o intervalo não é contado)
    if (track.status !== 'pausado') s.track = await setTrackStatus(track.id, 'pausado');
    return s;
  }

  /** Última posição recebida (para ignorar reentregas exatas da mesma posição). */
  lastReceived: { t: number; lon: number; lat: number } | null = null;

  /**
   * Acrescenta uma posição GPS; devolve as decisões (nova e revistas).
   * Uma reentrega EXATA da última posição recebida (mesma hora e mesmas coordenadas — acontece ao
   * retomar, ao recuperar ou quando o navegador repete a última posição) não é uma nova receção:
   * não é gravada outra vez nem conta. Posições diferentes são sempre gravadas (aceites ou rejeitadas).
   */
  add(fix: RawFix): Promise<{ seq: number; decision: FilterDecision }[]> {
    if (this.track.status !== 'gravando') return Promise.resolve([]);
    const lr = this.lastReceived;
    if (lr && lr.t === fix.t && lr.lon === fix.lon && lr.lat === fix.lat) return Promise.resolve([]);
    this.lastReceived = { t: fix.t, lon: fix.lon, lat: fix.lat };
    const base = this.nextSeq - this.filter.count;
    const res = this.filter.push(fix);
    const seq = this.nextSeq++;
    const out = res.map((r) => ({ seq: base + r.index, decision: r.decision }));
    this.jobs.push({ seq, part: this.track.part, fix, out });
    this.queue = this.queue.then(() => this.drain());
    return this.queue.then(() => out);
  }

  /** Posições recebidas que ainda não ficaram guardadas no aparelho. */
  get unsaved() {
    return this.failed ? this.jobs.length : 0;
  }

  /** Grava tudo o que está à espera, por ordem. Nunca lança erro: o que falhar fica à espera. */
  private async drain(): Promise<void> {
    if (!this.jobs.length) return;
    const batch = [...this.jobs];
    const trackId = this.track.id;
    const write = (again: boolean) =>
      measureDb.transaction('rw', measureDb.trackPoints, async () => {
        for (const j of batch) {
          for (const r of j.out) {
            const where = measureDb.trackPoints.where('[trackId+seq]').equals([trackId, r.seq]);
            const state = { status: r.decision.status, reason: r.decision.reason, gap: r.decision.gap, flags: r.decision.flags ?? null };
            // a repetir: a tentativa anterior pode ter ficado gravada antes do erro (nunca duplica)
            if (j.fix && r.seq === j.seq && !(again && (await where.count()))) await measureDb.trackPoints.add(toRow(trackId, j.seq, j.part, j.fix, r.decision));
            else await where.modify(state);
          }
        }
      });
    clearTimeout(this.retryTimer);
    try {
      try {
        await write(this.failed);
      } catch (e) {
        // ligação à base de dados perdida: reabre-a e tenta logo outra vez
        if (!/quota/i.test(`${(e as Error).name} ${(e as Error).message}`)) measureDb.close({ disableAutoOpen: false });
        await write(true);
      }
      this.jobs.splice(0, batch.length);
      this.failed = false;
      this.onUnsaved?.(0);
    } catch (e) {
      this.failed = true;
      console.warn('percurso GPS: posições por guardar', this.jobs.length, e);
      this.onUnsaved?.(this.jobs.length);
      this.retryTimer = setTimeout(() => (this.queue = this.queue.then(() => this.drain())), RETRY_MS);
    }
  }

  /** Espera que tudo fique guardado; se não for possível, lança um erro claro e nada se perde. */
  private async flush(): Promise<void> {
    for (let i = 0; i < FLUSH_TRIES; i++) {
      await this.queue;
      if (!this.jobs.length) return;
      if (i) await new Promise((r) => setTimeout(r, FLUSH_WAIT_MS));
      this.queue = this.queue.then(() => this.drain());
    }
    await this.queue;
    if (this.jobs.length)
      throw new Error(`Não foi possível guardar ${this.jobs.length} posição(ões) neste aparelho. O percurso continua aberto: não feche a aplicação, liberte espaço no aparelho e tente de novo.`);
  }

  /** Estado de movimento estimado pelo filtro (null sem regras adaptativas ou poucas posições). */
  get motion() {
    return this.filter.motion;
  }

  /** Grava decisões revistas (índices do filtro) dos pontos já guardados. */
  private async writeRevisions(rev: { index: number; decision: FilterDecision }[], filterCount = this.filter.count) {
    if (!rev.length) return;
    const base = this.nextSeq - filterCount;
    const trackId = this.track.id;
    await measureDb.transaction('rw', measureDb.trackPoints, async () => {
      for (const r of rev) {
        await measureDb.trackPoints.where('[trackId+seq]').equals([trackId, base + r.index]).modify({ status: r.decision.status, reason: r.decision.reason, gap: r.decision.gap, flags: r.decision.flags ?? null });
      }
    });
  }

  /** Fecha a parte atual no filtro (última posição "próxima" passa a aceite, só com regras adaptativas). */
  private async closePart() {
    await this.flush();
    const base = this.nextSeq - this.filter.count;
    const out = this.filter.closePart().map((r) => ({ seq: base + r.index, decision: r.decision }));
    if (!out.length) return;
    this.jobs.push({ seq: -1, part: this.track.part, fix: null, out });
    await this.flush();
  }

  async pause() {
    await this.closePart();
    this.track = await setTrackStatus(this.track.id, 'pausado');
  }

  async resume() {
    await this.flush();
    this.filter.startPart();
    this.track = await setTrackFields(this.track.id, { status: 'gravando', part: this.track.part + 1 });
  }

  /** Termina e cria a medição "percurso" (ou atualiza-a, se já existir). */
  async finish(): Promise<Measurement | null> {
    if (this.track.status === 'gravando') await this.closePart();
    else await this.flush();
    return finishTrack(this.track.id);
  }

  async setRoad(road: RoadPlan) {
    this.track = { ...this.track, road };
    await measureDb.tracks.update(this.track.id, { road });
  }

  async discard() {
    await this.queue;
    // o que não se conseguiu guardar já não interessa: descartar tem de ser sempre possível
    clearTimeout(this.retryTimer);
    this.jobs = [];
    this.track = await setTrackStatus(this.track.id, 'descartado');
  }
}

/** Geometria medida de um percurso (com as opções do percurso). */
export async function trackGeometry(trackId: string) {
  const t = await measureDb.tracks.get(trackId);
  const pts = await trackPoints(trackId);
  return { track: t, points: pts, geom: buildTrackGeometry(pts, t?.includeGaps ?? false) };
}

function worstAccuracy(points: TrackPoint[]): number | null {
  const acc = points.filter((p) => isUsed(p) && p.manual !== 'adicionado').map((p) => p.acc);
  return acc.length ? Math.max(...acc) : null;
}

/** Conclui o percurso e cria/atualiza a medição correspondente. */
export async function finishTrack(trackId: string, reason?: string): Promise<Measurement | null> {
  const { track, points, geom } = await trackGeometry(trackId);
  if (!track) return null;
  if (geom.coords.length < 2) {
    await setTrackStatus(trackId, 'terminado');
    return null;
  }
  const fields = { coords: geom.coords, breaks: geom.breaks, gpsAccuracy: worstAccuracy(points) };
  let m: Measurement | null;
  if (track.measurementId) m = await updateMeasurement(track.measurementId, fields, reason ?? 'Revisão do percurso GPS');
  else {
    m = await createMeasurement({
      name: track.name,
      kind: 'percurso',
      origin: 'gps',
      width: null,
      multiplier: 1,
      notes: '',
      road: null,
      pkStart: null,
      pkEnd: null,
      pkQuality: null,
      pkSource: null,
      trackId,
      projectId: track.projectId,
      ...fields,
    });
  }
  await setTrackFields(trackId, { status: track.status === 'descartado' ? 'descartado' : 'terminado', endedAt: track.endedAt ?? new Date().toISOString(), measurementId: m?.id ?? null });
  return m;
}

// —— revisão (E4: cada decisão manual fica no histórico do percurso, com o antes e o depois) ——

const pointState = (p: TrackPointRow): TrackPointState => ({ lon: p.lon, lat: p.lat, status: p.status, reason: p.reason, excluded: p.excluded, manual: p.manual, orig: p.orig });

async function getPoint(trackId: string, seq: number) {
  return measureDb.trackPoints.where('[trackId+seq]').equals([trackId, seq]).first();
}

async function patchPoint(trackId: string, seq: number, patch: Partial<TrackPointRow>) {
  await measureDb.trackPoints.where('[trackId+seq]').equals([trackId, seq]).modify(patch);
}

/**
 * Hora das edições, estritamente crescente neste aparelho: duas edições no mesmo milissegundo
 * ficariam com a mesma hora e a ordem do histórico passaria a depender do identificador aleatório.
 */
let lastEditMs = 0;
export function editTime(now = Date.now()): string {
  lastEditMs = Math.max(now, lastEditMs + 1);
  return new Date(lastEditMs).toISOString();
}

async function logEdit(e: Omit<TrackEditRow, 'id' | 'at' | 'user' | 'deviceId'>) {
  await measureDb.trackEdits.add({ id: crypto.randomUUID(), at: editTime(), user: userName() || '—', deviceId: deviceId(), ...e });
}

/** Altera um ponto e regista a edição (numa só transação: nunca fica uma sem a outra). */
async function editPoint(trackId: string, seq: number, action: TrackEditAction | ((p: TrackPointRow) => TrackEditAction), patch: (p: TrackPointRow) => Partial<TrackPointRow> | null) {
  await measureDb.transaction('rw', measureDb.trackPoints, measureDb.trackEdits, async () => {
    const p = await getPoint(trackId, seq);
    if (!p) return;
    const ch = patch(p);
    if (!ch) return;
    await patchPoint(trackId, seq, ch);
    await logEdit({ trackId, seq, action: typeof action === 'function' ? action(p) : action, before: pointState(p), after: pointState({ ...p, ...ch }) });
  });
}

/** Histórico das edições de um percurso (mais antigas primeiro). */
export async function trackEdits(trackId: string): Promise<TrackEditRow[]> {
  return (await measureDb.trackEdits.where('trackId').equals(trackId).toArray()).sort((a, b) => a.at.localeCompare(b.at));
}

/** Excluir um ponto usado, ou incluir um ponto não usado (decisão manual, sobrepõe-se ao filtro). */
export async function togglePoint(trackId: string, seq: number) {
  await editPoint(trackId, seq, (p) => (isUsed(p) ? 'excluido' : 'incluido'), (p) => ({ excluded: isUsed(p) }));
}

/** Anula a decisão manual de excluir/incluir (o ponto volta a seguir o filtro). */
export async function resetPoint(trackId: string, seq: number) {
  await editPoint(trackId, seq, 'seguir-filtro', (p) => (p.excluded === null ? null : { excluded: null }));
}

/** Move um ponto (guarda a posição original recebida do GPS). */
export async function movePoint(trackId: string, seq: number, to: LonLat) {
  await editPoint(trackId, seq, 'movido', (p) => ({
    lon: to[0],
    lat: to[1],
    orig: p.manual === 'adicionado' ? null : (p.orig ?? [p.lon, p.lat]),
    manual: p.manual === 'adicionado' ? 'adicionado' : 'movido',
    excluded: false,
  }));
}

/**
 * Repõe a posição recebida do GPS de um ponto movido (exatamente a original) e retira as decisões
 * manuais: o ponto volta a seguir o filtro. A edição anterior continua no histórico.
 */
export async function restorePoint(trackId: string, seq: number) {
  await editPoint(trackId, seq, 'reposto', (p) => (p.manual !== 'movido' || !p.orig ? null : { lon: p.orig[0], lat: p.orig[1], orig: null, manual: null, excluded: null }));
}

/** Acrescenta um ponto manual entre o ponto `afterSeq` e o seguinte ponto usado. */
export async function insertPoint(trackId: string, afterSeq: number, at: LonLat) {
  const pts = await trackPoints(trackId);
  const i = pts.findIndex((p) => p.seq === afterSeq);
  if (i < 0) return;
  const a = pts[i];
  const b = pts.slice(i + 1).find((p) => isUsed(p));
  const seq = b ? (a.seq + b.seq) / 2 : a.seq + 0.5;
  const t = b ? Math.round((a.t + b.t) / 2) : a.t + 1000;
  const row: TrackPointRow = { trackId, seq, part: a.part, t, lon: at[0], lat: at[1], acc: 0, speed: null, heading: null, alt: null, status: 'ok', reason: null, gap: false, excluded: null, manual: 'adicionado', orig: null };
  await measureDb.transaction('rw', measureDb.trackPoints, measureDb.trackEdits, async () => {
    await measureDb.trackPoints.add(row);
    await logEdit({ trackId, seq, action: 'acrescentado', before: null, after: pointState(row), note: `a seguir ao ponto ${afterSeq}` });
  });
}

/** Contabilizar ou não as lacunas de sinal (registado no histórico). */
export async function setIncludeGaps(trackId: string, v: boolean) {
  const t = await setTrackFields(trackId, { includeGaps: v });
  await logEdit({ trackId, seq: null, action: 'lacunas', before: null, after: null, note: v ? 'lacunas contadas em linha reta' : 'lacunas não contadas' });
  return t;
}

/** Volta a aplicar os filtros às posições recebidas (mantém as alterações manuais). */
export async function refilter(trackId: string) {
  const t = await measureDb.tracks.get(trackId);
  if (!t) return;
  const pts = (await trackPoints(trackId)).filter((p) => p.manual !== 'adicionado');
  // usar a posição recebida (não a movida) no filtro
  const raw = pts.map((p) => ({ ...p, lon: p.orig ? p.orig[0] : p.lon, lat: p.orig ? p.orig[1] : p.lat }));
  const dec = filterTrack(raw, t.opts);
  const label = (s: string, r: string | null) => (r ? `${s}:${r}` : s);
  const changed: { seq: number; from: string; to: string }[] = [];
  await measureDb.transaction('rw', measureDb.trackPoints, measureDb.trackEdits, async () => {
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k];
      const d = dec[k];
      if (p.status !== d.status || p.reason !== d.reason || p.gap !== d.gap) changed.push({ seq: p.seq, from: label(p.status, p.reason) + (p.gap ? '+lacuna' : ''), to: label(d.status, d.reason) + (d.gap ? '+lacuna' : '') });
      await patchPoint(trackId, p.seq, { status: d.status, reason: d.reason, gap: d.gap, flags: d.flags ?? null });
    }
    await logEdit({ trackId, seq: null, action: 'refiltrado', before: null, after: null, changed, note: `${changed.length} decisão(ões) do filtro alterada(s)` });
  });
}