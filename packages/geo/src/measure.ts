/**
 * Medições: comprimentos e áreas geodésicos (elipsoide WGS84, algoritmo de Karney / GeographicLib),
 * com valores planos em PT-TM06 apenas para comparação, e validação de geometrias.
 */
import { Geodesic } from 'geographiclib-geodesic';
import { lonLatToPtTm06, type LonLat, type XY } from './crs';
import { geodesicDistance, polylineLength } from './geodesic';
import { halfRoundabout, roundabout } from './circle';

const geod = Geodesic.WGS84;

/** Remove o vértice de fecho (igual ao primeiro), se existir. */
export function openRing(ring: LonLat[]): LonLat[] {
  if (ring.length > 1) {
    const a = ring[0];
    const b = ring[ring.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) return ring.slice(0, -1);
  }
  return ring;
}

/** Área (m², sempre positiva) e perímetro (m) geodésicos de um polígono simples. */
export function geodesicPolygon(ring: LonLat[]): { area: number; perimeter: number } {
  const pts = openRing(ring);
  if (pts.length < 3) return { area: 0, perimeter: pts.length === 2 ? 2 * geodesicDistance(pts[0], pts[1]) : 0 };
  const poly = geod.Polygon(false);
  for (const p of pts) poly.AddPoint(p[1], p[0]);
  // reverse = false, sign = true → área com sinal (sentido); usa-se o valor absoluto
  const r = poly.Compute(false, true);
  return { area: Math.abs(r.area ?? 0), perimeter: r.perimeter };
}

/** Comprimento plano (m) em PT-TM06 — só para comparação com o valor geodésico. */
export function planarLengthPtTm06(coords: LonLat[]): number {
  const xy = coords.map(lonLatToPtTm06);
  let s = 0;
  for (let i = 1; i < xy.length; i++) s += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
  return s;
}

/** Área plana (m²) em PT-TM06 (fórmula de Gauss) — só para comparação. */
export function planarAreaPtTm06(ring: LonLat[]): number {
  const xy = openRing(ring).map(lonLatToPtTm06);
  let s = 0;
  for (let i = 0; i < xy.length; i++) {
    const a = xy[i];
    const b = xy[(i + 1) % xy.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

function orient(a: XY, b: XY, c: XY): number {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(v) < 1e-9 ? 0 : Math.sign(v);
}
function onSegment(a: XY, b: XY, p: XY): boolean {
  return Math.min(a[0], b[0]) - 1e-9 <= p[0] && p[0] <= Math.max(a[0], b[0]) + 1e-9 && Math.min(a[1], b[1]) - 1e-9 <= p[1] && p[1] <= Math.max(a[1], b[1]) + 1e-9;
}
function segmentsIntersect(p1: XY, p2: XY, q1: XY, q2: XY): boolean {
  const o1 = orient(p1, p2, q1);
  const o2 = orient(p1, p2, q2);
  const o3 = orient(q1, q2, p1);
  const o4 = orient(q1, q2, p2);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && onSegment(p1, p2, q1)) || (o2 === 0 && onSegment(p1, p2, q2)) || (o3 === 0 && onSegment(q1, q2, p1)) || (o4 === 0 && onSegment(q1, q2, p2));
}

/** Verdadeiro se o polígono tem lados que se cruzam (ou tocam fora dos vértices partilhados). */
export function isSelfIntersecting(ring: LonLat[]): boolean {
  const pts = openRing(ring).map(lonLatToPtTm06);
  const n = pts.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a1 = pts[i];
    const a2 = pts[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      // lados adjacentes partilham um vértice — não contam
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue;
      if (segmentsIntersect(a1, a2, pts[j], pts[(j + 1) % n])) return true;
    }
  }
  return false;
}

/**
 * - linha: polilinha desenhada; comprimento = soma dos segmentos.
 * - area: polígono; área e perímetro.
 * - pontos: contagem de elementos (não mede distâncias).
 * - distancia: medição por pontos — exatamente 2 pontos, distância geodésica em linha reta
 *   (não é a distância ao longo da estrada).
 * - percurso: trajetória GPS; comprimento = soma dos segmentos válidos (os segmentos indicados
 *   em `breaks` — pausas e lacunas de sinal — não são contabilizados).
 * - rotunda: pontos no contorno de uma rotunda, marcados sobre a ortofoto; comprimento = perímetro
 *   do círculo ajustado (ver circle.ts).
 * - meia-rotunda: pontos por ordem ao longo de um arco; comprimento = comprimento do arco do 1.º ao
 *   último ponto.
 */
export type MeasureKind = 'linha' | 'area' | 'pontos' | 'distancia' | 'percurso' | 'rotunda' | 'meia-rotunda';

/** Medições sobre a ortofoto (estimativas por imagem aérea). */
export const ORTHO_KINDS: readonly MeasureKind[] = ['rotunda', 'meia-rotunda'];
export const isOrthoKind = (k: MeasureKind): k is 'rotunda' | 'meia-rotunda' => k === 'rotunda' || k === 'meia-rotunda';

/** Versão do método de cálculo (guardada com cada medição para auditoria). */
export const CALC_VERSION = 1;

export interface MeasureResult {
  kind: MeasureKind;
  vertices: number;
  /** Comprimento (linha/distância/percurso) ou perímetro (área), geodésico, m. */
  length: number;
  /** Área geodésica, m² (só polígonos). */
  area: number;
  /** Comprimento de cada segmento (m). */
  segments: number[];
  /** Percurso: comprimento (m) dos segmentos não contabilizados (pausas/lacunas). */
  excludedLength: number;
  /** Valores planos PT-TM06 para comparação. */
  planarLength: number;
  planarArea: number;
  /** Problemas que impedem um resultado válido. */
  errors: string[];
}

/**
 * Calcula todas as grandezas de uma geometria em desenho ou guardada.
 * `breaks` (só percurso): índices i em que o segmento (i-1 → i) não conta (pausa ou lacuna).
 * `dist` (E14, opcional): a mesma distância geodésica, mas com memória (percursos longos em gravação).
 */
export function measure(kind: MeasureKind, coords: LonLat[], breaks: readonly number[] = [], dist: (a: LonLat, b: LonLat) => number = geodesicDistance): MeasureResult {
  const pts = kind === 'area' ? openRing(coords) : coords;
  const errors: string[] = [];
  const segments: number[] = [];
  if (kind !== 'pontos') {
    for (let i = 1; i < pts.length; i++) segments.push(dist(pts[i - 1], pts[i]));
    if (kind === 'area' && pts.length >= 3) segments.push(dist(pts[pts.length - 1], pts[0]));
  }
  let length = 0;
  let area = 0;
  let planarLength = 0;
  let planarArea = 0;
  let excludedLength = 0;
  if (kind === 'linha') {
    if (pts.length < 2) errors.push('Uma linha precisa de pelo menos 2 pontos.');
    length = polylineLength(pts);
    planarLength = pts.length >= 2 ? planarLengthPtTm06(pts) : 0;
  } else if (kind === 'distancia') {
    if (pts.length !== 2) errors.push('A medição por pontos precisa de exatamente 2 pontos (inicial e final).');
    length = pts.length === 2 ? segments[0] : 0;
    planarLength = pts.length === 2 ? planarLengthPtTm06(pts) : 0;
  } else if (kind === 'percurso') {
    if (pts.length < 2) errors.push('Um percurso precisa de pelo menos 2 pontos.');
    const skip = new Set(breaks);
    const xy = pts.map(lonLatToPtTm06);
    for (let i = 1; i < pts.length; i++) {
      if (skip.has(i)) excludedLength += segments[i - 1];
      else {
        length += segments[i - 1];
        planarLength += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
      }
    }
  } else if (kind === 'area') {
    if (pts.length < 3) errors.push('Uma área precisa de pelo menos 3 pontos.');
    else if (isSelfIntersecting(pts)) errors.push('O polígono tem lados que se cruzam — a área não é válida.');
    const g = geodesicPolygon(pts);
    length = g.perimeter;
    area = g.area;
    if (pts.length >= 3) {
      planarLength = planarLengthPtTm06([...pts, pts[0]]);
      planarArea = planarAreaPtTm06(pts);
    }
  } else if (kind === 'rotunda' || kind === 'meia-rotunda') {
    const c = kind === 'rotunda' ? roundabout(pts) : halfRoundabout(pts);
    errors.push(...c.errors);
    length = c.length;
    planarLength = c.length;
  } else if (pts.length < 1) {
    errors.push('Sem pontos.');
  }
  return { kind, vertices: pts.length, length, area, segments, excludedLength, planarLength, planarArea, errors };
}

const nf = (d: number) => new Intl.NumberFormat('pt-PT', { minimumFractionDigits: d, maximumFractionDigits: d });

/** "1 234,56 m" ou "12,346 km". */
export function formatLength(m: number): string {
  return m >= 10000 ? `${nf(3).format(m / 1000)} km` : `${nf(2).format(m)} m`;
}

/** "123,45 m²" ou "1,2346 ha". */
export function formatArea(m2: number): string {
  return m2 >= 100000 ? `${nf(4).format(m2 / 10000)} ha` : `${nf(2).format(m2)} m²`;
}

