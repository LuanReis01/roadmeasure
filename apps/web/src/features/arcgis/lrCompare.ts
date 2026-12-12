/**
 * Comparação dos motores de referenciação linear com os MESMOS dados (eixo + referências):
 *  A — motor RoadMeasure (@roadmeasure/geo: geodésico no elipsoide, calibração com controlo de qualidade);
 *  B — operadores ArcGIS Maps SDK + regras Create Routes (LENGTH) / Calibrate Routes (DISTANCE) — ver lrArcgis.ts.
 */
import { Route, calibrateReferences, geodesicDistance, type LonLat, type ObservedRef } from '@roadmeasure/geo';
import { arcgisLengths, calibrateRouteDistance, createRouteLength, pkAtPoint, pointsAtPk, type CalibPoint } from './lrArcgis';

export interface CompareCase {
  id: string;
  title: string;
  road: string;
  axis: LonLat[];
  refs: CalibPoint[];
  /** Pontos a localizar (→ PK) e PK a posicionar (→ ponto). */
  probes: LonLat[];
  pks: number[];
}

export interface CompareRow {
  check: string;
  a: string;
  b: string;
  diff: string;
  ok: boolean;
  note?: string;
}

export interface CompareResult {
  caseId: string;
  title: string;
  rows: CompareRow[];
  /** Diferenças numéricas (para testes): máximo |ΔPK| em pontos e distância máxima entre posições de PK. */
  maxPkDiff: number;
  maxPosDiff: number;
}

const f = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
const dist = geodesicDistance;

export function runComparison(c: CompareCase, tolerance = { pk: 0.5, pos: 0.5 }): CompareResult {
  const rows: CompareRow[] = [];
  const axisA = new Route(c.axis);
  const lens = arcgisLengths(c.axis);

  // — eixo e medidas acumuladas —
  rows.push({
    check: 'Comprimento do eixo (m)',
    a: `${f(axisA.length)} (geodésico, elipsoide GRS80)`,
    b: `${f(lens.planarTm06)} (planar PT-TM06) · ${f(lens.geodetic)} (geodetic)`,
    diff: `${f(lens.planarTm06 - axisA.length)} (${f(((lens.planarTm06 - axisA.length) / axisA.length) * 1e6, 0)} ppm)`,
    ok: Math.abs(lens.geodetic - axisA.length) < 0.01,
    note: 'Medida acumulada antes da calibração: o ArcGIS Pro usa o comprimento no sistema da rota (planar). O geodésico do ArcGIS coincide com o RoadMeasure.',
  });

  // — A: RoadMeasure —
  const obs: ObservedRef[] = c.refs.map((r, i) => ({
    id: `ref${i}`,
    road: c.road,
    pk: r.pk,
    lonLat: r.lonLat,
    accuracy: 5,
    direction: null,
    heading: null,
    status: 'por-validar',
    createdAt: '2026-12-11T00:00:00Z',
  }));
  const calA = calibrateReferences(new Map([[c.road, [c.axis]]]), obs);
  const runA = calA.runs[0]?.route ?? null;

  // — B: ArcGIS —
  const routeB = calibrateRouteDistance(createRouteLength(c.axis), c.refs);

  // projeção das referências
  c.refs.forEach((r, i) => {
    const pa = calA.projections.get(`ref${i}`);
    const lb = routeB.located.find((l) => l.pk === r.pk);
    rows.push({
      check: `Projeção da referência ${r.pk} (afastamento m)`,
      a: f(pa?.offset),
      b: f(lb?.offset),
      diff: pa && lb ? f(lb.offset - pa.offset, 3) : '—',
      ok: !!pa && !!lb && Math.abs(lb.offset - pa.offset) < 0.05,
    });
  });

  // controlo de qualidade / sentido
  rows.push({
    check: 'Validação das referências',
    a: calA.issues.length ? calA.issues.map((i) => i.code).join(', ') : 'sem problemas',
    b: 'sem validação (calibra qualquer sequência)',
    diff: calA.issues.length ? 'RoadMeasure deteta; ArcGIS não' : '—',
    ok: true,
  });
  rows.push({
    check: 'Sentido da quilometragem',
    a: runA ? runA.direction : 'sem troço calibrado',
    b: routeB.located.length > 1 ? (routeB.located[routeB.located.length - 1].pk > routeB.located[0].pk ? 'crescente' : 'decrescente') : '—',
    diff: '—',
    ok: true,
  });

  // PK de pontos (Locate Features Along Routes)
  let maxPkDiff = 0;
  for (const p of c.probes) {
    const a = runA ? runA.locate(p) : null;
    const pkA = a && !a.extrapolated ? a.pk : null;
    const pkB = pkAtPoint(routeB, p);
    const d = pkA !== null && pkB !== null ? pkB - pkA : null;
    if (d !== null) maxPkDiff = Math.max(maxPkDiff, Math.abs(d));
    rows.push({
      check: `PK de um ponto (${p[1].toFixed(5)}, ${p[0].toFixed(5)})`,
      a: f(pkA),
      b: f(pkB),
      diff: f(d, 3),
      ok: (pkA === null) === (pkB === null) && (d === null || Math.abs(d) <= tolerance.pk),
      note: pkA === null && pkB === null ? 'fora do intervalo calibrado nos dois' : undefined,
    });
  }

  // posição de PK (Make Route Event Layer)
  let maxPosDiff = 0;
  for (const pk of c.pks) {
    const alongA = runA?.alongAt(pk) ?? null;
    const ptA = alongA !== null && runA ? runA.route.pointAt(alongA) : null;
    const ptsB = pointsAtPk(routeB, pk);
    const d = ptA && ptsB.length ? Math.min(...ptsB.map((q) => dist(ptA, q))) : null;
    if (d !== null) maxPosDiff = Math.max(maxPosDiff, d);
    rows.push({
      check: `Posição do PK ${pk}`,
      a: ptA ? `${ptA[1].toFixed(6)}, ${ptA[0].toFixed(6)}` : '—',
      b: ptsB.length ? ptsB.map((q) => `${q[1].toFixed(6)}, ${q[0].toFixed(6)}`).join(' | ') : '—',
      diff: d !== null ? `${f(d, 3)} m` : '—',
      ok: (ptA === null) === (ptsB.length === 0) && (d === null || d <= tolerance.pos) && ptsB.length <= 1,
      note: ptsB.length > 1 ? `ArcGIS devolve ${ptsB.length} posições (medidas não monótonas)` : undefined,
    });
  }
  return { caseId: c.id, title: c.title, rows, maxPkDiff, maxPosDiff };
}
