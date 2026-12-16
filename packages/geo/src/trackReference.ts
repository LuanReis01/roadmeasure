/**
 * E15 — comparação de um percurso gravado com uma linha de REFERÊNCIA conhecida (por exemplo, o
 * bordo da estrada desenhado sobre o ortofotomapa de 25 cm, ou um levantamento topográfico).
 * Mede a distância perpendicular de cada posição usada à referência: erro médio, mediana, P95 e
 * máximo, e a diferença de comprimento no troço comum. As posições cuja projeção cai para lá das
 * pontas da referência não entram (não há referência para elas) e são contadas à parte.
 * Os resultados dependem da qualidade da referência: não são uma garantia de precisão do GPS.
 */
import type { LonLat } from './crs';
import { geodesicDistance } from './geodesic';
import { Route } from './linref';
import { percentile } from './trackMetrics';

export interface ReferenceComparison {
  /** Posições comparadas (dentro do troço da referência). */
  n: number;
  /** Posições fora das pontas da referência (não comparadas). */
  outside: number;
  mean: number;
  median: number;
  p95: number;
  max: number;
  /** Percentagem das posições comparadas a ≤ 2, 5 e 10 m da referência. */
  within: { 2: number; 5: number; 10: number };
  /** Comprimento do percurso entre as posições comparadas e da referência no mesmo troço (m). */
  trackLength: number;
  referenceLength: number;
  /** Diferença relativa do comprimento (percurso − referência) / referência, em %. null se troço < 10 m. */
  lengthDiffPct: number | null;
}

/** Folga nas pontas (m): uma projeção a menos disto da ponta conta como fora da referência. */
const END_TOL = 0.5;

export function compareToReference(points: LonLat[], reference: LonLat[]): ReferenceComparison | null {
  if (reference.length < 2) return null;
  const route = new Route(reference);
  const offsets: number[] = [];
  const along: number[] = [];
  const used: LonLat[] = [];
  let outside = 0;
  for (const p of points) {
    const pr = route.project(p);
    if (pr.along <= END_TOL || pr.along >= route.length - END_TOL) {
      // sobre a ponta: só conta se a posição estiver mesmo em cima dela (perpendicular indefinida)
      if (pr.offset > END_TOL) {
        outside++;
        continue;
      }
    }
    offsets.push(pr.offset);
    along.push(pr.along);
    used.push(p);
  }
  if (!offsets.length) return { n: 0, outside, mean: NaN, median: NaN, p95: NaN, max: NaN, within: { 2: 0, 5: 0, 10: 0 }, trackLength: 0, referenceLength: 0, lengthDiffPct: null };
  const sorted = [...offsets].sort((a, b) => a - b);
  const pct = (m: number) => (100 * offsets.filter((o) => o <= m).length) / offsets.length;
  let trackLength = 0;
  for (let i = 1; i < used.length; i++) trackLength += geodesicDistance(used[i - 1], used[i]);
  const referenceLength = Math.max(...along) - Math.min(...along);
  return {
    n: offsets.length,
    outside,
    mean: offsets.reduce((a, b) => a + b, 0) / offsets.length,
    median: percentile(offsets, 50),
    p95: percentile(offsets, 95),
    max: sorted[sorted.length - 1],
    within: { 2: pct(2), 5: pct(5), 10: pct(10) },
    trackLength,
    referenceLength,
    lengthDiffPct: referenceLength >= 10 ? (100 * (trackLength - referenceLength)) / referenceLength : null,
  };
}
