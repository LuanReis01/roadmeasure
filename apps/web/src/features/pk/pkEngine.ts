/**
 * Motor de PK: junta a geometria oficial (IP) com os dados de PK ativos — referências OBSERVADAS
 * pelos utilizadores (base própria) e conjuntos importados — e responde a "que estrada e que PK
 * estão neste ponto?" e "onde fica o PK X da estrada Y?".
 *
 * Os PK entre referências são CALCULADOS por interpolação ao longo do eixo; fora do intervalo entre
 * referências não é calculado nenhum valor (sem extrapolação).
 */
import {
  CalibratedRoute,
  Route,
  SegmentIndex,
  calibrateFromMarkers,
  calibrateReferences,
  chainLines,
  formatPk,
  geodesicDistance,
  recalibrateRoute,
  segmentBearing,
  type CalibQuality,
  type CalibRun,
  type LonLat,
  type ObservedRef,
  type NearestHit,
  type PkQuality,
  type PkResult,
  type RefCalibration,
  type RecalResult,
  type RefIssue,
  type RoadCandidate,
} from '@roadmeasure/geo';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type { PkAxisRow, PkDataset, PkMarkerRow } from './db';
import type { RrnData, RrnProps } from './rrnData';
import { toObserved, type PkReference } from './refsModel';
import { OSM_CALIB_OPTS, OSM_SOURCE_ID, OSM_SOURCE_NAME, mergeObservedIntoOsm, osmToRefs, type OsmPkData } from './osmPk';

/** Prioridade quando há várias fontes no mesmo local. */
/** Distância máxima (m) entre faixas de rodagem separadas da mesma estrada. */
export const CARRIAGEWAY_TOL = 60;

const QUALITY_RANK: Record<PkQuality, number> = { oficial: 0, observado: 1, manual: 2, 'nao-oficial': 3 };

export const QUALITY_LABEL: Record<PkQuality, string> = {
  oficial: 'Oficial (origem declarada)',
  observado: 'Referências observadas',
  'nao-oficial': 'Não oficial',
  manual: 'Referência manual',
};

export const QUALITY_COLOR: Record<PkQuality, string> = {
  oficial: '#16a34a',
  observado: '#0891b2',
  'nao-oficial': '#f97316',
  manual: '#a855f7',
};

export const CALIB_LABEL: Record<CalibQuality, string> = { boa: 'Boa', razoavel: 'Razoável', fraca: 'Fraca' };
export const CALIB_COLOR: Record<CalibQuality, string> = { boa: '#22c55e', razoavel: '#eab308', fraca: '#f97316' };

/** De onde vem o PK apresentado (nunca se apresenta uma estimativa como PK confirmado). */
export type PkState = 'original' | 'estimado' | 'recalibrado' | 'confirmado';
export const STATE_LABEL: Record<PkState, string> = {
  original: 'PK original',
  estimado: 'PK estimado',
  recalibrado: 'PK recalibrado',
  confirmado: 'Confirmado no terreno',
};
export const STATE_COLOR: Record<PkState, string> = { original: '#16a34a', estimado: '#64748b', recalibrado: '#c026d3', confirmado: '#0891b2' };
export type Confidence = 'alta' | 'média' | 'baixa';
/** Distância (m) a uma referência até à qual o PK é o dela, e não um valor calculado. */
const AT_REF_M = 25;

/** Eixo de um conjunto importado, na rede usada para identificar a estrada. */
export interface ImportedAxisProps extends RrnProps {
  datasetId: string;
  dataset: string;
  section?: string;
  direction?: string;
  attrs?: Record<string, unknown>;
  hasPk: boolean;
}

export interface CalcInfo {
  /** Qualidade do troço de calibração onde o ponto está. */
  quality: CalibQuality;
  /** Referências observadas que delimitam o troço. */
  from: PkReference;
  to: PkReference;
  /** Referência observada mais próxima (ao longo do eixo) e distância. */
  nearest: PkReference;
  nearestDistance: number;
}

export interface Identification {
  road: NearestHit<RrnProps> | null;
  /** PK calculado (nunca extrapolado). */
  pk: PkResult | null;
  /** Detalhes do cálculo quando o PK vem de referências observadas. */
  calc: CalcInfo | null;
  /** Troço entre marcos de fonte externa (ex.: OpenStreetMap): qualidade e PK dos marcos que o delimitam. */
  span: { quality: CalibQuality; fromPk: number; toPk: number; length: number; fromObserved: boolean; toObserved: boolean } | null;
  /** Origem e confiança do PK (null sem PK). */
  state: PkState | null;
  confidence: Confidence | null;
  /** PK original da fonte, quando o apresentado foi recalibrado num conjunto importado. */
  original: { pk: number; source: string } | null;
  /** Eixo importado por baixo do ponto (troço, sentido, atributos, proveniência). */
  axis: ImportedAxisProps | null;
  /** O ponto está num eixo com referências, mas fora do intervalo calibrado. */
  outside: { road: string; ranges: string[]; distance: number } | null;
}

export interface BuildReport {
  warnings: string[];
  routes: number;
  markersUsed: number;
  markersTotal: number;
  /** Marcos do OpenStreetMap (fonte não oficial), se ativa. */
  osm: {
    markers: number;
    used: number;
    /** Referências observadas que entraram nos troços OSM. */
    observedUsed: number;
    /** Marcos OSM substituídos por referências observadas próximas. */
    replaced: number;
    roads: number;
    km: number;
    osmTimestamp: string | null;
  } | null;
}

/** Referências usadas na calibração OSM: marcos OSM + referências observadas válidas (que os substituem). */
export function osmCalibInput(refCalib: RefCalibration, refs: PkReference[], osm: OsmPkData) {
  const badRefs = new Set(refCalib.issues.filter((i) => i.severity === 'erro').map((i) => i.refId));
  const observed = refs.filter((r) => !badRefs.has(r.id)).map(toObserved);
  return mergeObservedIntoOsm(osmToRefs(osm), observed);
}

/** Calibração das referências observadas (rápida: poucas referências). */
export const observedCalib = (rrn: Pick<RrnData, 'roadLines'>, refs: PkReference[]) =>
  calibrateReferences(rrn.roadLines, refs.map(toObserved), { sourceName: 'Referências observadas (IPKm)' });

/**
 * E14: chave das referências da calibração OSM — um resultado calculado à parte (Web Worker) só é
 * usado se tiver sido calculado exatamente com estas referências.
 */
export function osmCalibKey(refs: ObservedRef[]): string {
  let h = 2166136261;
  const s = JSON.stringify(refs);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${refs.length}:${(h >>> 0).toString(36)}:${s.length}`;
}

/** Resultado da calibração OSM calculado fora do processo principal. */
export interface OsmCalibPre {
  key: string;
  calib: RefCalibration;
}

/** Eixo mais próximo da mesma estrada (até 50 m). */
function nearestRoute(routes: CalibratedRoute[], road: string, p: LonLat): CalibratedRoute | null {
  let best: { r: CalibratedRoute; d: number } | null = null;
  for (const r of routes) {
    if (r.road !== road) continue;
    const d = r.route.project(p).offset;
    if (d <= 50 && (!best || d < best.d)) best = { r, d };
  }
  return best?.r ?? null;
}

type RouteMeta = {
  run: CalibRun | null;
  source: 'refs' | 'osm' | 'import';
  /** Conjuntos importados: rota com os PK originais e resultado das confirmações do terreno. */
  base?: CalibratedRoute;
  recal?: RecalResult;
  datasetId?: string;
  /** Prioridade quando há várias fontes no mesmo local (menor = preferida). */
  rank: number;
};

const num = (id: unknown) => String(id ?? '');
/**
 * Chave da estrada para o GPS: um ramo de ligação nunca se confunde com a estrada. Os ramos são um só
 * candidato, porque os nomes que trazem na rede da IP ("Acessos", "A20_10_ABB"…) nada dizem a quem conduz.
 */
export const RAMP_KEY = 'ramo';
export const roadKey = (p: { ref: string; cls: string }) => (p.cls === 'RAMO' ? RAMP_KEY : p.ref);
export const roadKeyLabel = (k: string) => (k === RAMP_KEY ? 'Ramo de ligação' : k);
/** Quem está junto de uma estrada e de um ramo paralelo está quase sempre na estrada. */
const RAMP_PRIOR = -1.5;

export class PkEngine {
  private routeIndex: SegmentIndex<{ i: number }>;
  private meta: RouteMeta[];
  /** Eixos dos conjuntos importados ativos. */
  readonly axisIndex: SegmentIndex<ImportedAxisProps> | null;
  readonly refById: Map<string, PkReference>;
  readonly issuesByRef = new Map<string, RefIssue[]>();

  constructor(
    readonly rrn: RrnData,
    readonly routes: CalibratedRoute[],
    readonly markers: (PkMarkerRow & { quality: PkQuality; sourceName: string })[],
    readonly refs: PkReference[],
    readonly refCalib: RefCalibration,
    meta: RouteMeta[],
    axes: { coords: LonLat[]; props: ImportedAxisProps }[] = [],
  ) {
    this.axisIndex = axes.length ? new SegmentIndex(axes, 0.01) : null;
    this.meta = meta;
    this.routeIndex = new SegmentIndex(
      routes.map((r, i) => ({ coords: r.route.coords, props: { i } })),
      0.01,
    );
    this.refById = new Map(refs.map((r) => [r.id, r]));
    for (const is of refCalib.issues) this.issuesByRef.set(is.refId, [...(this.issuesByRef.get(is.refId) ?? []), is]);
  }

  static build(
    rrn: RrnData,
    datasets: PkDataset[],
    markers: PkMarkerRow[],
    axes: PkAxisRow[],
    refs: PkReference[] = [],
    osm: OsmPkData | null = null,
    pre: OsmCalibPre | null = null,
  ): { engine: PkEngine; report: BuildReport } {
    const routes: CalibratedRoute[] = [];
    const runs: RouteMeta[] = [];
    const warnings: string[] = [];
    let used = 0;

    // 1) referências observadas (base própria)
    const refCalib = observedCalib(rrn, refs);
    for (const run of refCalib.runs) {
      routes.push(run.route);
      runs.push({ run, source: 'refs', rank: QUALITY_RANK.observado });
    }

    const engineMarkers: PkEngine['markers'] = [];

    // 2) marcos do OpenStreetMap — não oficial; mesma validação das referências observadas
    //    (sequência, duplicados, escala PK/geometria, sem extrapolação). As referências observadas
    //    válidas entram também aqui e substituem os marcos OSM próximos (atualização manual).
    let osmReport: BuildReport['osm'] = null;
    if (osm) {
      const merged = osmCalibInput(refCalib, refs, osm);
      const osmCalib = pre && pre.key === osmCalibKey(merged.refs) ? pre.calib : calibrateReferences(rrn.roadLines, merged.refs, OSM_CALIB_OPTS);
      for (const run of osmCalib.runs) {
        routes.push(run.route);
        runs.push({ run, source: 'osm', rank: QUALITY_RANK['nao-oficial'] });
      }
      for (const [lon, lat, road, pk, id] of osm.markers)
        engineMarkers.push({ id, datasetId: OSM_SOURCE_ID, road, pk, lon, lat, quality: 'nao-oficial', sourceName: OSM_SOURCE_NAME });
      const cov = osmCalib.coverage.filter((c) => c.calibrated > 0);
      osmReport = {
        markers: osm.markers.length,
        used: [...osmCalib.used].filter((id) => id.startsWith('osm:')).length,
        observedUsed: [...osmCalib.used].filter((id) => !id.startsWith('osm:')).length,
        replaced: merged.replaced,
        roads: cov.length,
        km: cov.reduce((s, c) => s + c.calibrated, 0) / 1000,
        osmTimestamp: osm.osmTimestamp,
      };
    }

    // 3) conjuntos importados
    const active = datasets.filter((d) => d.enabled);
    const network: { coords: LonLat[]; props: ImportedAxisProps }[] = [];
    for (const ds of active) {
      const own: CalibratedRoute[] = []; // rotas com os PK originais deste conjunto
      const dsAxes = axes.filter((x) => x.datasetId === ds.id);
      for (const a of dsAxes)
        network.push({
          coords: a.coords,
          props: { ref: a.road, cat: 'Eixo importado', cls: /^(A|IP|IC|EN|ER)\d/.exec(a.road)?.[1] ?? 'OUTRA', distrito: null, gestao: ds.entity || null, estado: null, n_vias: null, datasetId: ds.id, dataset: ds.name, section: a.section, direction: a.direction, attrs: a.attrs, hasPk: a.pkStart !== null },
        });
      const ms = markers.filter((m) => m.datasetId === ds.id);
      ms.forEach((m) => engineMarkers.push({ ...m, quality: ds.classification, sourceName: ds.name }));
      if (ms.length) {
        // os marcos calibram os eixos do próprio conjunto, se os trouxer; senão, os da rede nacional
        const lines = new Map<string, LonLat[][]>();
        for (const road of new Set(ms.map((m) => m.road))) {
          const mine = dsAxes.filter((a) => a.road === road && a.pkStart === null).map((a) => a.coords);
          const l = mine.length ? chainLines(mine) : rrn.roadLines.get(road);
          if (l) lines.set(road, l);
        }
        const rep = calibrateFromMarkers(
          lines,
          ms.map((m) => ({ road: m.road, pk: m.pk, lonLat: [m.lon, m.lat] as LonLat })),
          { quality: ds.classification, sourceId: ds.id, sourceName: ds.name, tolerance: 50 },
        );
        own.push(...rep.routes);
        used += rep.used;
        warnings.push(...rep.warnings.map((w) => `${ds.name}: ${w}`));
        if (rep.unmatched.length)
          warnings.push(
            `${ds.name}: ${rep.unmatched.length} marco(s) sem eixo calibrável (a > 50 m da rede, estrada sem geometria, ou só 1 marco no eixo). São mostrados como pontos.`,
          );
      }
      for (const a of dsAxes) {
        if (a.pkStart === null || a.pkEnd === null) continue; // só geometria: nunca se inventam PK
        try {
          const route = new Route(a.coords);
          const len = route.length;
          const calib = a.calib?.map(([i, pk]) => ({ along: route.cum[i], pk })) ?? [{ along: 0, pk: a.pkStart }, { along: len, pk: a.pkEnd }];
          own.push(new CalibratedRoute(a.road, route, calib, ds.classification, ds.id, ds.name));
          const ratio = Math.abs(a.pkEnd - a.pkStart) / len;
          if (ratio < 0.9 || ratio > 1.1)
            warnings.push(`${ds.name}: eixo ${a.road} ${formatPk(a.pkStart)}–${formatPk(a.pkEnd)} com escala PK/geometria ${ratio.toFixed(3)}.`);
        } catch (e) {
          warnings.push(`${ds.name}: eixo ${a.road} ignorado — ${(e as Error).message}`);
        }
      }
      // PK confirmados no terreno: cada um corrige só o eixo mais próximo da mesma estrada em cada conjunto
      const byRoute = new Map<CalibratedRoute, ObservedRef[]>();
      for (const r of refs) {
        const near = nearestRoute(own, r.road, [r.lon, r.lat]);
        if (near) byRoute.set(near, [...(byRoute.get(near) ?? []), toObserved(r)]);
      }
      for (const base of own) {
        const recal = byRoute.has(base) ? recalibrateRoute(base, byRoute.get(base)!) : undefined;
        routes.push(recal?.route ?? base);
        runs.push({
          run: null,
          source: 'import',
          base,
          recal,
          datasetId: ds.id,
          // um conjunto corrigido no terreno vale mais do que a simples interpolação entre as confirmações
          rank: ds.preferred ? -1 : Math.min(QUALITY_RANK[ds.classification], recal?.route ? 0.5 : 9),
        });
      }
    }
    return {
      engine: new PkEngine(rrn, routes, engineMarkers, refs, refCalib, runs, network),
      report: { warnings, routes: routes.length, markersUsed: used, markersTotal: engineMarkers.filter((m) => m.datasetId !== OSM_SOURCE_ID).length, osm: osmReport },
    };
  }

  /** Estradas (e ramos) próximas de um ponto, para a identificação por GPS. */
  roadCandidates(p: LonLat, maxDist: number): RoadCandidate[] {
    return [...this.rrn.index.nearestPerLine(p, maxDist, 8), ...(this.axisIndex?.nearestPerLine(p, maxDist, 8) ?? [])]
      .filter((h) => h.line.props.ref || h.line.props.cls === 'RAMO')
      .map((h) => ({ key: roadKey(h.line.props), distance: h.distance, bearing: segmentBearing(h.line.coords, h.segment), prior: h.line.props.cls === 'RAMO' ? RAMP_PRIOR : 0 }));
  }

  /** Estrada e PK num ponto. `maxDist` em metros; `key`: só esta estrada (roadKey). Sem extrapolação. */
  identify(p: LonLat, maxDist: number, key?: string): Identification {
    const only = key === undefined ? undefined : (x: RrnProps) => roadKey(x) === key;
    const official = this.rrn.index.nearest(p, maxDist, only);
    const imported = this.axisIndex?.nearest(p, maxDist, only) ?? null;
    // a rede nacional traz os atributos da IP: só cede a um eixo importado claramente mais próximo
    const road: NearestHit<RrnProps> | null = official && imported ? (imported.distance + 5 < official.distance && imported.line.props.ref !== official.line.props.ref ? imported : official) : (official ?? imported);
    const axis = imported && imported.line.props.ref === road?.line.props.ref ? imported.line.props : null;
    let state: PkState | null = null;
    let confidence: Confidence | null = null;
    let original: Identification['original'] = null;
    let pk: PkResult | null = null;
    let calc: CalcInfo | null = null;
    let span: Identification['span'] = null;
    let outside: Identification['outside'] = null;
    // num ramo não há quilometragem da estrada principal
    if (this.routes.length && road?.line.props.cls !== 'RAMO') {
      const sameRoad = (i: number) => !road || this.routes[i].road === road.line.props.ref;
      // Com a estrada já identificada, aceita rotas dessa estrada até CARRIAGEWAY_TOL: nas vias com
      // faixas separadas a RRN tem um eixo por faixa e as referências calibram a faixa onde foram
      // registadas; o PK é o mesmo no perfil transversal, logo vale para a faixa oposta.
      const tol = road ? Math.max(maxDist, CARRIAGEWAY_TOL) : maxDist;
      const candidates: { res: PkResult; i: number }[] = [];
      const near = this.routeIndex.nearest(p, tol, (pr) => sameRoad(pr.i));
      if (near) {
        // todas as rotas da mesma estrada que passam no ponto (várias fontes possíveis)
        this.routes.forEach((r, i) => {
          if (!sameRoad(i) || r.road !== this.routes[near.line.props.i].road) return;
          const res = r.locate(p);
          if (res.offset <= tol) candidates.push({ res, i });
        });
      }
      const inside = candidates.filter((c) => !c.res.extrapolated);
      if (inside.length) {
        const nearest = Math.min(...inside.map((c) => c.res.offset));
        const best = inside
          // o eixo de um projeto importado pode ficar alguns metros ao lado do da rede nacional
          .filter((c) => c.res.offset <= nearest + (this.meta[c.i].source === 'import' ? 20 : 5))
          .sort((a, b) => this.meta[a.i].rank - this.meta[b.i].rank || a.res.offset - b.res.offset)[0];
        pk = best.res;
        calc = this.calcInfo(best.i, p);
        span = this.spanInfo(best.i, p);
        ({ state, confidence, original } = this.stateOf(best.i, pk, calc, span));
        // fora dos segmentos corrigidos, o PK continua a ser o da fonte
        const base = this.meta[best.i].recal?.route ? this.meta[best.i].base : undefined;
        if (base && !original) pk = { ...pk, quality: base.quality, sourceName: base.sourceName };
      } else if (candidates.length) {
        const c = candidates.sort((a, b) => a.res.distanceToReference - b.res.distanceToReference)[0];
        outside = { road: c.res.road, ranges: this.rangesFor(c.res.road), distance: c.res.distanceToReference };
      }
    }
    return { road, pk, calc, span, state, confidence, original, axis, outside };
  }

  private stateOf(i: number, pk: PkResult, calc: CalcInfo | null, span: Identification['span']): Pick<Identification, 'state' | 'confidence' | 'original'> {
    const m = this.meta[i];
    const along = this.routes[i].route.project(pk.point).along;
    const near = this.usedRefs(i).find((r) => Math.abs(this.routes[i].route.project([r.lon, r.lat]).along - along) <= AT_REF_M);
    const FROM_CALIB: Record<CalibQuality, Confidence> = { boa: 'alta', razoavel: 'média', fraca: 'baixa' };
    const changed = !!m.recal?.route && m.recal.segments.some((s) => along > s.alongFrom && along < s.alongTo);
    const original = changed ? { pk: m.base!.measureAt(along).pk, source: m.base!.sourceName } : null;
    let confidence: Confidence = calc ? FROM_CALIB[calc.quality] : span ? FROM_CALIB[span.quality] : pk.quality === 'oficial' || changed ? 'alta' : 'média';
    if (near) return { state: 'confirmado', confidence: (near.accuracy ?? 0) > 20 ? 'média' : 'alta', original };
    // longe de uma referência confirmada, uma fonte não oficial nunca dá confiança alta
    if (pk.quality === 'nao-oficial' && confidence === 'alta') confidence = 'média';
    if (changed || calc || span?.fromObserved || span?.toObserved) return { state: 'recalibrado', confidence: changed && confidence === 'alta' ? 'média' : confidence, original };
    return { state: m.source === 'import' && pk.distanceToReference <= AT_REF_M ? 'original' : 'estimado', confidence, original };
  }

  /** PK confirmados que entram no cálculo de uma rota. */
  private usedRefs(i: number): PkReference[] {
    const m = this.meta[i];
    const ids = m.run?.refIds ?? m.recal?.applied.map((a) => a.refId) ?? [];
    return ids.map((id) => this.refById.get(id)).filter((r): r is PkReference => !!r);
  }

  /** Rota original de um conjunto importado onde um PK confirmado se aplica (a preferida, se houver várias). */
  importRouteFor(road: string, p: LonLat): { base: CalibratedRoute; datasetId: string; refs: ObservedRef[] } | null {
    const own = this.meta.filter((m) => m.source === 'import').sort((a, b) => a.rank - b.rank);
    const best = own.find((m) => m.datasetId && nearestRoute(own.filter((x) => x.datasetId === m.datasetId).map((x) => x.base!), road, p) === m.base);
    if (!best) return null;
    const mates = own.filter((x) => x.datasetId === best.datasetId).map((x) => x.base!);
    return { base: best.base!, datasetId: best.datasetId!, refs: this.refs.filter((r) => nearestRoute(mates, r.road, [r.lon, r.lat]) === best.base).map(toObserved) };
  }

  /** Resultado de um PK confirmado nos conjuntos importados. */
  recalOf(refId: string): { source: string; applied: RecalResult['applied'][number] | null; message: string | null } | null {
    for (const m of this.meta) {
      if (!m.recal) continue;
      const applied = m.recal.applied.find((a) => a.refId === refId);
      if (applied) return { source: m.base!.sourceName, applied, message: null };
      const rej = m.recal.rejected.find((a) => a.refId === refId);
      if (rej) return { source: m.base!.sourceName, applied: null, message: rej.message };
    }
    return null;
  }

  /** Marcos do OpenStreetMap de uma estrada, como referências de calibração. */
  osmRefs(road: string): ObservedRef[] {
    return this.markers
      .filter((m) => m.datasetId === OSM_SOURCE_ID && m.road === road)
      .map((m) => ({ id: `osm:${num(m.id)}`, road, pk: m.pk, lonLat: [m.lon, m.lat], accuracy: null, direction: null, heading: null, status: 'por-validar', createdAt: '' }));
  }

  /** Referências mais próximas (confirmadas, originais e marcos OSM), até `maxDist` metros. */
  nearbyRefs(p: LonLat, road: string | null, maxDist = 3000, limit = 4): { label: string; kind: 'confirmado' | 'original' | 'osm'; distance: number; point: LonLat; refId?: string }[] {
    const d = (q: LonLat) => geodesicDistance(p, q);
    const ok = (r: string) => !road || r === road;
    // corte rápido em graus antes da distância exata
    const close = (lon: number, lat: number) => Math.abs(lat - p[1]) < maxDist / 110_000 && Math.abs(lon - p[0]) < maxDist / 80_000;
    return [
      ...this.refs.filter((r) => r.status !== 'rejeitada' && ok(r.road) && close(r.lon, r.lat)).map((r) => ({ label: `${r.road} ${formatPk(r.pk)}`, kind: 'confirmado' as const, point: [r.lon, r.lat] as LonLat, refId: r.id })),
      ...this.markers.filter((m) => ok(m.road) && close(m.lon, m.lat)).map((m) => ({ label: `${m.road} ${formatPk(m.pk)}`, kind: m.datasetId === OSM_SOURCE_ID ? ('osm' as const) : ('original' as const), point: [m.lon, m.lat] as LonLat })),
    ]
      .map((r) => ({ ...r, distance: d(r.point) }))
      .filter((r) => r.distance <= maxDist)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, limit);
  }

  private calcInfo(routeIdx: number, p: LonLat): CalcInfo | null {
    const m = this.meta[routeIdx];
    const run = m?.source === 'refs' ? m.run : null;
    if (!run) return null;
    const along = run.route.route.project(p).along;
    const seg = run.segments.find((s) => along >= s.alongFrom - 1e-6 && along <= s.alongTo + 1e-6) ?? run.segments[0];
    const from = this.refById.get(seg.fromRef);
    const to = this.refById.get(seg.toRef);
    if (!from || !to) return null;
    const dFrom = Math.abs(along - seg.alongFrom);
    const dTo = Math.abs(seg.alongTo - along);
    return { quality: seg.quality, from, to, nearest: dFrom <= dTo ? from : to, nearestDistance: Math.min(dFrom, dTo) };
  }

  private spanInfo(routeIdx: number, p: LonLat): Identification['span'] {
    const m = this.meta[routeIdx];
    if (!m?.run || m.source !== 'osm') return null;
    const r = m.run.route;
    const along = r.route.project(p).along;
    const seg = m.run.segments.find((s) => along >= s.alongFrom - 1e-6 && along <= s.alongTo + 1e-6) ?? m.run.segments[0];
    const pkAt = (a: number) => r.locate(r.route.pointAt(a)).pk;
    return {
      quality: seg.quality,
      fromPk: pkAt(seg.alongFrom),
      toPk: pkAt(seg.alongTo),
      length: seg.alongTo - seg.alongFrom,
      fromObserved: !seg.fromRef.startsWith('osm:'),
      toObserved: !seg.toRef.startsWith('osm:'),
    };
  }

  private ranked(road: string): CalibratedRoute[] {
    return this.routes
      .map((r, i) => ({ r, rank: this.meta[i].rank }))
      .filter((x) => x.r.road === road)
      .sort((a, b) => a.rank - b.rank)
      .map((x) => x.r);
  }

  /** Localização do PK `pk` (m) na estrada `road`. */
  findPk(road: string, pk: number): { point: LonLat; result: PkResult } | null {
    const routes = this.ranked(road);
    for (const r of routes) {
      const along = r.alongAt(pk);
      if (along !== null) {
        const point = r.route.pointAt(along);
        return { point, result: r.locate(point) };
      }
    }
    return null;
  }

  /**
   * Troço entre dois PK da mesma estrada, ao longo do eixo (ambos no mesmo eixo calibrado,
   * sem extrapolação). Devolve null se não houver dados que cubram os dois PK.
   */
  slicePk(road: string, pkA: number, pkB: number): { coords: LonLat[]; length: number; quality: PkQuality; sourceName: string } | null {
    const routes = this.ranked(road);
    for (const r of routes) {
      const s = r.sliceByPk(pkA, pkB);
      if (s) return { ...s, quality: r.quality, sourceName: r.sourceName };
    }
    return null;
  }

  /** Intervalos de PK disponíveis para uma estrada (texto). */
  rangesFor(road: string): string[] {
    return this.routes.filter((r) => r.road === road).map((r) => `${formatPk(r.pkMin)}–${formatPk(r.pkMax)}`);
  }

  hasRoad(road: string): boolean {
    return this.routes.some((r) => r.road === road) || this.markers.some((m) => m.road === road);
  }

  /** Marcas de PK CALCULADAS a cada `step` m (GeoJSON). */
  ticksGeoJSON(step = 100): FeatureCollection<Point> {
    const features: Feature<Point>[] = [];
    this.routes.forEach((r, i) => {
      const run = this.meta[i]?.run ?? null;
      const changed = this.meta[i]?.recal?.route ? this.meta[i].recal!.segments : [];
      // onde outra fonte tem prioridade para a mesma estrada, mostra-se só a dela (não duas marcas a discordar)
      const better = this.routes.filter((o, j) => o.road === r.road && this.meta[j].rank < this.meta[i].rank);
      const hidden = (p: LonLat) =>
        better.some((o) => {
          const l = o.locate(p);
          return l.offset <= 25 && !l.extrapolated;
        });
      const refPks = run && this.meta[i].source === 'refs' ? run.refIds.map((id) => this.refById.get(id)?.pk) : [];
      for (const t of r.ticks(step)) {
        if (better.length && hidden(t.point)) continue;
        const km = Math.round(t.pk) % 1000 === 0;
        let calib: CalibQuality | null = null;
        const at = changed.length ? r.alongAt(t.pk)! : 0;
        let recal = changed.some((s) => at > s.alongFrom && at < s.alongTo);
        if (run) {
          const along = r.alongAt(t.pk)!;
          const seg = run.segments.find((s) => along >= s.alongFrom - 1e-6 && along <= s.alongTo + 1e-6) ?? run.segments[0];
          calib = seg.quality;
          // troço OSM com um PK confirmado numa das pontas
          recal = this.meta[i].source === 'osm' && !(seg.fromRef.startsWith('osm:') && seg.toRef.startsWith('osm:'));
        }
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: t.point },
          properties: {
            kind: 'calculado',
            road: r.road,
            pk: t.pk,
            label: formatPk(t.pk),
            title: `${r.road} — PK ${formatPk(t.pk)}`,
            major: km,
            // fora dos segmentos corrigidos, o PK continua a ser o original da fonte
            quality: recal || !this.meta[i]?.base ? r.quality : this.meta[i].base!.quality,
            recal,
            calib,
            atRef: refPks.some((p) => p !== undefined && Math.abs(p - t.pk) < 0.5),
            source: r.sourceName,
            direction: r.direction,
            bearing: t.bearing,
          },
        });
      }
    });
    return { type: 'FeatureCollection', features };
  }

  /** Marcos dos conjuntos importados. */
  markersGeoJSON(): FeatureCollection<Point> {
    return {
      type: 'FeatureCollection',
      features: this.markers.map((m) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [m.lon, m.lat] },
        properties: {
          id: m.id,
          datasetId: m.datasetId,
          road: m.road,
          pk: m.pk,
          label: `${m.road} ${formatPk(m.pk)}`,
          quality: m.quality,
          source: m.sourceName,
        },
      })),
    };
  }

  /** Eixos dos conjuntos importados ativos. */
  axesGeoJSON(): FeatureCollection<LineString> {
    return {
      type: 'FeatureCollection',
      features: (this.axisIndex?.lines ?? []).map((l) => ({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: l.coords },
        properties: { road: l.props.ref, dataset: l.props.dataset, hasPk: l.props.hasPk },
      })),
    };
  }

  /** Referências OBSERVADAS (todas, incluindo rejeitadas), com estado e gravidade dos problemas. */
  refsGeoJSON(): FeatureCollection<Point> {
    return {
      type: 'FeatureCollection',
      features: this.refs.map((r) => {
        const is = this.issuesByRef.get(r.id) ?? [];
        const severity = r.status === 'rejeitada' ? 'rejeitada' : is.some((i) => i.severity === 'erro') ? 'erro' : is.length || r.conflict ? 'aviso' : 'ok';
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
          properties: { refId: r.id, road: r.road, pk: r.pk, label: `${r.road} ${formatPk(r.pk)}${r.status === 'rejeitada' ? ' (anulada)' : ''}`, status: r.status, severity, used: this.refCalib.used.has(r.id) || !!this.recalOf(r.id)?.applied },
        };
      }),
    };
  }

  /** Troços calibrados a partir das referências observadas (cor = qualidade; quebrados a tracejado). */
  calibLinesGeoJSON(): FeatureCollection<LineString> {
    const features: Feature<LineString>[] = [];
    for (const s of this.refCalib.segments) {
      const ax = this.refCalib.axes.get(s.road)?.[s.axis];
      if (!ax) continue;
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: ax.slice(s.alongFrom, s.alongTo) },
        properties: { road: s.road, quality: s.quality, broken: s.broken, ratio: s.ratio },
      });
    }
    return { type: 'FeatureCollection', features };
  }
}
