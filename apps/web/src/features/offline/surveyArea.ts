/**
 * E12 — "pacote por levantamento": a área sem rede calculada a partir do que o levantamento já tem
 * no aparelho (medições, percursos, elementos do inventário e fotografias com posição).
 *
 * Só LÊ a base de medições (nunca escreve). As posições são as guardadas — nada é inventado:
 * pontos excluídos na revisão ou rejeitados pelo filtro não contam, e os percursos são partidos
 * nas lacunas de sinal (não se cobre a linha reta de uma lacuna).
 */
import { geodesicDistance, type LonLat } from '@roadmeasure/geo';
import { measureDb, type ElementRow, type Measurement, type PhotoRow, type TrackPointRow, type TrackRow } from '../measure/db';

export interface SurveyGeomInput {
  measurements: Pick<Measurement, 'coords' | 'deletedAt' | 'trackId'>[];
  tracks: Pick<TrackRow, 'id' | 'status' | 'measurementId'>[];
  /** pontos dos percursos sem medição (ordenados por seq dentro de cada percurso) */
  trackPoints: Pick<TrackPointRow, 'trackId' | 'lon' | 'lat' | 'status' | 'excluded' | 'gap'>[];
  elements: Pick<ElementRow, 'coords' | 'archivedAt'>[];
  photos: Pick<PhotoRow, 'position' | 'deletedAt'>[];
}

export interface SurveyGeom {
  lines: LonLat[][];
  counts: { medicoes: number; percursos: number; elementos: number; fotografias: number };
}

const valid = (p: LonLat | undefined): p is LonLat => !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

/** Retira vértices a menos de `minM` do anterior (mantém sempre o último): os percursos GPS são densos. */
export function thinLine(coords: LonLat[], minM: number): LonLat[] {
  const pts = coords.filter(valid);
  if (pts.length <= 2) return pts;
  const out: LonLat[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) if (geodesicDistance(out[out.length - 1], pts[i]) >= minM) out.push(pts[i]);
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Linhas (e pontos, como linhas de um vértice) do levantamento. `minM` controla a simplificação
 * (normalmente ¼ da distância ao eixo: o corredor continua a cobrir tudo).
 */
export function surveyGeometry(d: SurveyGeomInput, minM: number): SurveyGeom {
  const lines: LonLat[][] = [];
  const counts = { medicoes: 0, percursos: 0, elementos: 0, fotografias: 0 };
  const push = (c: LonLat[]) => {
    const t = thinLine(c, minM);
    if (t.length) lines.push(t);
    return t.length > 0;
  };
  for (const m of d.measurements) if (!m.deletedAt && push(m.coords)) counts.medicoes++;
  // percursos sem medição (a gravar, pausados ou terminados sem medição); os descartados não contam
  const withMeasure = new Set(d.measurements.filter((m) => !m.deletedAt && m.trackId).map((m) => m.trackId));
  const open = new Set(d.tracks.filter((t) => t.status !== 'descartado' && !t.measurementId && !withMeasure.has(t.id)).map((t) => t.id));
  const byTrack = new Map<string, LonLat[][]>();
  for (const p of d.trackPoints) {
    if (!open.has(p.trackId)) continue;
    const use = p.excluded === false || (p.excluded !== true && p.status === 'ok');
    if (!use) continue;
    const parts = byTrack.get(p.trackId) ?? (byTrack.set(p.trackId, [[]]).get(p.trackId) as LonLat[][]);
    if (p.gap && parts[parts.length - 1].length) parts.push([]);
    parts[parts.length - 1].push([p.lon, p.lat]);
  }
  for (const parts of byTrack.values()) {
    let any = false;
    for (const part of parts) any = push(part) || any;
    if (any) counts.percursos++;
  }
  for (const e of d.elements) if (!e.archivedAt && push(e.coords)) counts.elementos++;
  for (const f of d.photos) if (!f.deletedAt && f.position && push([[f.position.lon, f.position.lat]])) counts.fotografias++;
  return { lines, counts };
}

/** Lê os dados do levantamento na base local (só leitura). */
export async function loadSurveyGeometry(projectId: string, minM: number): Promise<SurveyGeom> {
  const [measurements, tracks, elements, photos] = await Promise.all([
    measureDb.measurements.where('projectId').equals(projectId).toArray(),
    measureDb.tracks.filter((t) => t.projectId === projectId).toArray(),
    measureDb.elements.filter((e) => e.projectId === projectId || (e.surveys ?? []).includes(projectId)).toArray(),
    measureDb.photos.where('projectId').equals(projectId).toArray(),
  ]);
  const withMeasure = new Set(measurements.filter((m) => !m.deletedAt && m.trackId).map((m) => m.trackId));
  const open = tracks.filter((t) => t.status !== 'descartado' && !t.measurementId && !withMeasure.has(t.id));
  const trackPoints = (
    await Promise.all(open.map((t) => measureDb.trackPoints.where('[trackId+seq]').between([t.id, -Infinity], [t.id, Infinity]).toArray()))
  ).flat();
  return surveyGeometry({ measurements, tracks, trackPoints, elements, photos }, minM);
}
