/**
 * Referenciação linear com os operadores geométricos do ArcGIS Maps SDK for JavaScript
 * (executados localmente, sem serviços nem licença). Usado na comparação com o motor RoadMeasure.
 *
 * O que é ArcGIS e o que não é:
 * - ArcGIS (operadores reais do SDK): projeção WGS84 → PT-TM06 (projectOperator), comprimento
 *   planar (lengthOperator), ponto mais próximo na rota (proximityOperator) e localização de uma
 *   medida M na rota (locateBetweenOperator, "locate along" OGC).
 * - Regras documentadas das ferramentas do ArcGIS Pro, aplicadas aqui sobre esses resultados:
 *   Create Routes com medida LENGTH (M = comprimento acumulado no sistema da rota) e Calibrate
 *   Routes com método DISTANCE e apenas "interpolar entre" pontos de calibração.
 *   Isto NÃO é a execução das ferramentas do ArcGIS Pro: essa execução é feita pelo script
 *   docs/arcgis/lr_compare_pro.py, num ArcGIS Pro licenciado.
 */
import Point from '@arcgis/core/geometry/Point.js';
import Polyline from '@arcgis/core/geometry/Polyline.js';
import SpatialReference from '@arcgis/core/geometry/SpatialReference.js';
import * as projectOp from '@arcgis/core/geometry/operators/projectOperator.js';
import * as proximityOp from '@arcgis/core/geometry/operators/proximityOperator.js';
import * as locateBetweenOp from '@arcgis/core/geometry/operators/locateBetweenOperator.js';
import * as lengthOp from '@arcgis/core/geometry/operators/lengthOperator.js';
import * as geodeticLengthOp from '@arcgis/core/geometry/operators/geodeticLengthOperator.js';
import type { LonLat } from '@roadmeasure/geo';

export const WGS84 = new SpatialReference({ wkid: 4326 });
/** ETRS89 / Portugal TM06 */
export const PT_TM06 = new SpatialReference({ wkid: 3763 });

export async function loadArcgisOperators(): Promise<void> {
  if (!projectOp.projectIsLoaded()) await projectOp.projectLoad();
  if (!geodeticLengthOp.geodeticLengthIsLoaded()) await geodeticLengthOp.geodeticLengthLoad();
}

/** Rota com M (vértices em PT-TM06): [x, y, m]. */
export interface ArcgisRoute {
  line: Polyline;
  /** Medida inicial e final. */
  mMin: number;
  mMax: number;
}

const toTm06 = (p: LonLat) => projectOp.projectExecute(new Point({ x: p[0], y: p[1], spatialReference: WGS84 }), PT_TM06) as Point;
const toWgs = (p: Point): LonLat => {
  const q = projectOp.projectExecute(p, WGS84) as Point;
  return [q.x, q.y];
};

/** Create Routes (medida LENGTH): M = comprimento planar acumulado em PT-TM06. */
export function createRouteLength(axis: LonLat[]): ArcgisRoute {
  const line = projectOp.projectExecute(new Polyline({ paths: [axis.map((p) => [p[0], p[1]])], spatialReference: WGS84 }), PT_TM06) as Polyline;
  let m = 0;
  const path = line.paths[0].map((v, i, a) => {
    if (i) m += Math.hypot(v[0] - a[i - 1][0], v[1] - a[i - 1][1]);
    return [v[0], v[1], m];
  });
  return { line: new Polyline({ hasM: true, paths: [path], spatialReference: PT_TM06 }), mMin: 0, mMax: m };
}

/** Comprimento planar (lengthOperator) e geodésico (geodeticLengthOperator) do ArcGIS. */
export function arcgisLengths(axis: LonLat[]): { planarTm06: number; geodetic: number } {
  const wgs = new Polyline({ paths: [axis.map((p) => [p[0], p[1]])], spatialReference: WGS84 });
  const tm = projectOp.projectExecute(wgs, PT_TM06) as Polyline;
  return { planarTm06: lengthOp.lengthExecute(tm), geodetic: geodeticLengthOp.geodeticLengthExecute(wgs, { curveType: 'geodesic' }) };
}

/** Locate Features Along Routes (pontos): medida M e afastamento do ponto mais próximo na rota. */
export function locateOnRoute(route: ArcgisRoute, p: LonLat): { m: number; offset: number; segment: number; beyondEnd: boolean } {
  const pt = toTm06(p);
  const res = proximityOp.proximityGetNearestCoordinate(route.line, pt);
  const c = res.coordinate;
  const path = route.line.paths[0];
  // segmento que contém a coordenada devolvida pelo ArcGIS (para interpolar M nesse segmento)
  let best = { seg: 0, t: 0, d: Infinity };
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, ay] = path[i];
    const [bx, by] = path[i + 1];
    const L2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = L2 ? Math.max(0, Math.min(1, ((c.x - ax) * (bx - ax) + (c.y - ay) * (by - ay)) / L2)) : 0;
    const d = Math.hypot(ax + t * (bx - ax) - c.x, ay + t * (by - ay) - c.y);
    if (d < best.d) best = { seg: i, t, d };
  }
  const m = path[best.seg][2] + best.t * (path[best.seg + 1][2] - path[best.seg][2]);
  // ponto que se projeta para lá de uma extremidade da rota (não perpendicular a nenhum segmento)
  const beyondEnd = (best.seg === 0 && best.t === 0) || (best.seg === path.length - 2 && best.t === 1);
  return { m, offset: res.distance, segment: best.seg, beyondEnd };
}

export interface CalibPoint {
  pk: number;
  lonLat: LonLat;
}

/**
 * Calibrate Routes (método DISTANCE, só "interpolar entre"): os pontos de calibração são
 * localizados na rota e os M dos vértices entre pontos consecutivos são reinterpolados
 * linearmente. Fora do intervalo os M são marcados como NaN (sem extrapolação), para a
 * comparação. NOTA: o ArcGIS Pro, sem "extrapolar antes/depois", MANTÉM aí os M antigos.
 * Não há controlo de qualidade: pontos fora de sequência produzem M não monótonos.
 */
export function calibrateRouteDistance(route: ArcgisRoute, points: CalibPoint[]): ArcgisRoute & { located: { pk: number; m: number; offset: number }[] } {
  const located = points.map((p) => ({ pk: p.pk, ...locateOnRoute(route, p.lonLat) })).sort((a, b) => a.m - b.m);
  const path = route.line.paths[0];
  const out = path.map(([x, y, m]) => {
    for (let k = 0; k < located.length - 1; k++) {
      const a = located[k];
      const b = located[k + 1];
      if (m >= a.m && m <= b.m && b.m > a.m) return [x, y, a.pk + ((m - a.m) * (b.pk - a.pk)) / (b.m - a.m)];
    }
    return [x, y, NaN]; // fora do intervalo: removido abaixo (a rota fica recortada aos pontos de calibração)
  });
  // os pontos de calibração passam a vértices (medida exata no ponto)
  const withCal: number[][] = [];
  for (let i = 0; i < out.length; i++) {
    withCal.push(out[i]);
    if (i === out.length - 1) continue;
    const cal = located
      .filter((l) => l.segment === i)
      .map((l) => {
        const [ax, ay, am] = path[i];
        const [bx, by, bm] = path[i + 1];
        const t = bm > am ? (l.m - am) / (bm - am) : 0;
        return { t, v: [ax + t * (bx - ax), ay + t * (by - ay), l.pk] };
      })
      .filter((c) => c.t > 1e-9 && c.t < 1 - 1e-9)
      .sort((a, b) => a.t - b.t);
    for (const c of cal) withCal.push(c.v);
  }
  // vértices exatamente nos pontos de calibração das extremidades (t = 0 ou 1) já ficam com M finito
  for (const l of located) {
    const [i, t] = segOf(path, l.m);
    if (t <= 1e-9 || t >= 1 - 1e-9) withCal[withCal.findIndex((v) => v[0] === path[t <= 1e-9 ? i : i + 1][0] && v[1] === path[t <= 1e-9 ? i : i + 1][1])][2] = l.pk;
  }
  const clipped = withCal.filter((v) => Number.isFinite(v[2]));
  const ms = clipped.map((v) => v[2]);
  return {
    line: new Polyline({ hasM: true, paths: [clipped], spatialReference: PT_TM06 }),
    mMin: Math.min(...ms),
    mMax: Math.max(...ms),
    located: located.map(({ pk, m, offset }) => ({ pk, m, offset })),
  };
}

/** Segmento [índice, fração] de uma medida M numa rota com M crescente. */
function segOf(path: number[][], m: number): [number, number] {
  for (let i = 0; i < path.length - 1; i++) if (m >= path[i][2] && m <= path[i + 1][2]) return [i, path[i + 1][2] > path[i][2] ? (m - path[i][2]) / (path[i + 1][2] - path[i][2]) : 0];
  return [path.length - 2, 1];
}

/** Medida (PK) de um ponto numa rota calibrada; null fora do intervalo calibrado. */
export function pkAtPoint(route: ArcgisRoute, p: LonLat): number | null {
  const r = locateOnRoute(route, p);
  return Number.isFinite(r.m) && !r.beyondEnd ? r.m : null;
}

/**
 * Make Route Event Layer (evento pontual): pontos onde a rota tem a medida `pk`
 * (locateBetweenOperator com início = fim). Pode haver vários se os M não forem monótonos.
 */
export function pointsAtPk(route: ArcgisRoute, pk: number): LonLat[] {
  const g = locateBetweenOp.locateBetweenExecuteMany([route.line], pk, pk)[0];
  if (!g) return [];
  const pts: Point[] =
    g.type === 'point'
      ? [g as Point]
      : g.type === 'multipoint'
        ? (g as unknown as { points: number[][] }).points.map((c) => new Point({ x: c[0], y: c[1], spatialReference: PT_TM06 }))
        : [];
  return pts.map(toWgs);
}
