/**
 * Métricas de qualidade de uma trajetória medida face a uma trajetória de referência (E3).
 * Servem para comparar filtros com trajetórias sintéticas (testes) e, na E15, com percursos de
 * referência medidos no terreno. Não são apresentadas como precisão garantida.
 */
import type { LonLat } from './crs';
import { geodesicDistance } from './geodesic';

/** Projeção local equiretangular (m) em torno de `o`: suficiente para trajetórias de alguns km. */
function toLocal(o: LonLat, p: LonLat): [number, number] {
  const R = 6_371_008.8;
  const k = Math.PI / 180;
  return [(p[0] - o[0]) * k * R * Math.cos(o[1] * k), (p[1] - o[1]) * k * R];
}

/** Distância (m) de um ponto à polilinha de referência. */
export function distanceToPolyline(p: LonLat, line: LonLat[]): number {
  if (!line.length) return NaN;
  const o = line[0];
  const [px, py] = toLocal(o, p);
  let best = Infinity;
  for (let i = 0; i < line.length; i++) {
    const [ax, ay] = toLocal(o, line[i]);
    if (i === line.length - 1) {
      best = Math.min(best, Math.hypot(px - ax, py - ay));
      break;
    }
    const [bx, by] = toLocal(o, line[i + 1]);
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return best;
}

/** Comprimento geodésico (m) de uma polilinha, sem os segmentos em `breaks` (índice do ponto final). */
export function partsLength(coords: LonLat[], breaks: number[] = []): number {
  const skip = new Set(breaks);
  let s = 0;
  for (let i = 1; i < coords.length; i++) if (!skip.has(i)) s += geodesicDistance(coords[i - 1], coords[i]);
  return s;
}

/** Percentil (0–100) por interpolação linear; NaN sem valores. */
export function percentile(values: number[], p: number): number {
  if (!values.length) return NaN;
  const v = [...values].sort((a, b) => a - b);
  const r = (p / 100) * (v.length - 1);
  const lo = Math.floor(r);
  const hi = Math.ceil(r);
  return v[lo] + (v[hi] - v[lo]) * (r - lo);
}

export interface TrackErrorMetrics {
  /** Nº de pontos avaliados (vértices da trajetória medida). */
  n: number;
  /** Distância de cada ponto à referência (m): média, mediana, percentil 95 e máximo. */
  mean: number;
  median: number;
  p95: number;
  max: number;
  /** Comprimento da referência e da trajetória medida (m). */
  refLength: number;
  length: number;
  /** Diferença de distância (m, medida − referência) e em percentagem da referência. */
  lengthDiff: number;
  lengthDiffPct: number;
}

/**
 * Compara a trajetória medida (vértices e quebras não contadas) com a referência.
 * O erro é a distância de cada vértice à polilinha de referência (erro lateral).
 */
export function trackErrorMetrics(reference: LonLat[], measured: LonLat[], breaks: number[] = []): TrackErrorMetrics {
  const errs = measured.map((p) => distanceToPolyline(p, reference));
  const refLength = partsLength(reference);
  const length = partsLength(measured, breaks);
  return {
    n: errs.length,
    mean: errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : NaN,
    median: percentile(errs, 50),
    p95: percentile(errs, 95),
    max: errs.length ? Math.max(...errs) : NaN,
    refLength,
    length,
    lengthDiff: length - refLength,
    lengthDiffPct: refLength > 0 ? ((length - refLength) / refLength) * 100 : NaN,
  };
}

/**
 * Distância falsa acumulada parado: comprimento medido entre vértices cuja hora cai dentro dos
 * intervalos em que se sabe que não houve deslocação.
 */
export function stationaryFalseDistance(coords: LonLat[], times: number[], still: [number, number][], breaks: number[] = []): number {
  const skip = new Set(breaks);
  const inside = (t: number) => still.some(([a, b]) => t >= a && t <= b);
  let s = 0;
  for (let i = 1; i < coords.length; i++) if (!skip.has(i) && inside(times[i - 1]) && inside(times[i])) s += geodesicDistance(coords[i - 1], coords[i]);
  return s;
}
