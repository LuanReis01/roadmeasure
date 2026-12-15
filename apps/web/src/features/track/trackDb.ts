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
import { measureDb, type Measurement, type TrackPointRow, type TrackRow, type TrackStatus } from '../measure/db';
import { createMeasurement, enqueue, updateMeasurement } from '../measure/measureRepo';
import { activeProjectId, assertWritable } from '../measure/projects';

export async function createTrack(mode: TrackMode, name: string): Promise<TrackRow> {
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

/**
 * Sessão de gravação: mantém o filtro em memória e grava cada posição (e as decisões revistas)
 * no IndexedDB, por ordem.
 */
export class TrackSession {
  private filter: TrackFilter;
  private nextSeq = 0;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    public track: TrackRow,
    filter: TrackFilter,
    nextSeq: number,
  ) {
    this.filter = filter;
    this.nextSeq = nextSeq;
  }

  static async start(mode: TrackMode, name: string) {
    const t = await createTrack(mode, name);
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
    const trackId = this.track.id;
    const part = this.track.part;
    const out = res.map((r) => ({ seq: base + r.index, decision: r.decision }));
    this.queue = this.queue.then(() =>
      measureDb.transaction('rw', measureDb.trackPoints, async () => {
        for (const r of out) {
          if (r.seq === seq) await measureDb.trackPoints.add(toRow(trackId, seq, part, fix, r.decision));
          else await measureDb.trackPoints.where('[trackId+seq]').equals([trackId, r.seq]).modify({ status: r.decision.status, reason: r.decision.reason, gap: r.decision.gap, flags: r.decision.flags ?? null });
        }
      }),
    );
    return this.queue.then(() => out);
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
    await this.queue;
    await this.writeRevisions(this.filter.closePart());
  }

  async pause() {
    await this.closePart();
    this.track = await setTrackStatus(this.track.id, 'pausado');
  }

  async resume() {
    await this.queue;
    this.filter.startPart();
    this.track = await setTrackFields(this.track.id, { status: 'gravando', part: this.track.part + 1 });
  }

  /** Termina e cria a medição "percurso" (ou atualiza-a, se já existir). */
  async finish(): Promise<Measurement | null> {
    if (this.track.status === 'gravando') await this.closePart();
    else await this.queue;
    return finishTrack(this.track.id);
  }

  async discard() {
    await this.queue;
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

// —— revisão ——

async function patchPoint(trackId: string, seq: number, patch: Partial<TrackPointRow>) {
  await measureDb.trackPoints.where('[trackId+seq]').equals([trackId, seq]).modify(patch);
}

/** Excluir um ponto usado, ou incluir um ponto não usado (decisão manual, sobrepõe-se ao filtro). */
export async function togglePoint(trackId: string, seq: number) {
  const p = await measureDb.trackPoints.where('[trackId+seq]').equals([trackId, seq]).first();
  if (p) await patchPoint(trackId, seq, { excluded: isUsed(p) });
}

/** Anula a decisão manual (o ponto volta a seguir o filtro). */
export async function resetPoint(trackId: string, seq: number) {
  await patchPoint(trackId, seq, { excluded: null });
}

/** Move um ponto (guarda a posição original recebida do GPS). */
export async function movePoint(trackId: string, seq: number, to: LonLat) {
  const p = await measureDb.trackPoints.where('[trackId+seq]').equals([trackId, seq]).first();
  if (!p) return;
  await patchPoint(trackId, seq, { lon: to[0], lat: to[1], orig: p.manual === 'adicionado' ? null : (p.orig ?? [p.lon, p.lat]), manual: p.manual === 'adicionado' ? 'adicionado' : 'movido', excluded: false });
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
  await measureDb.trackPoints.add({ trackId, seq, part: a.part, t, lon: at[0], lat: at[1], acc: 0, speed: null, heading: null, alt: null, status: 'ok', reason: null, gap: false, excluded: null, manual: 'adicionado', orig: null });
}

/** Volta a aplicar os filtros às posições recebidas (mantém as alterações manuais). */
export async function refilter(trackId: string) {
  const t = await measureDb.tracks.get(trackId);
  if (!t) return;
  const pts = (await trackPoints(trackId)).filter((p) => p.manual !== 'adicionado');
  // usar a posição recebida (não a movida) no filtro
  const raw = pts.map((p) => ({ ...p, lon: p.orig ? p.orig[0] : p.lon, lat: p.orig ? p.orig[1] : p.lat }));
  const dec = filterTrack(raw, t.opts);
  await measureDb.transaction('rw', measureDb.trackPoints, async () => {
    for (let k = 0; k < pts.length; k++) await patchPoint(trackId, pts[k].seq, { status: dec[k].status, reason: dec[k].reason, gap: dec[k].gap, flags: dec[k].flags ?? null });
  });
}
