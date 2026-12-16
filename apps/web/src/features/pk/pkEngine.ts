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
  SegmentIndex,
  calibrateFromMarkers,
  calibrateReferences,
  formatPk,
  polylineLength,
  type CalibQuality,
  type CalibRun,
  type LonLat,
  type ObservedRef,
  type NearestHit,
  type PkQuality,
  type PkResult,
  type RefCalibration,
  type RefIssue,
} from '@roadmeasure/geo';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type { PkAxisRow, PkDataset, PkMarkerRow } from './db';
import type { RrnData, RrnProps } from './rrnData';
import { toObserved, type PkReference } from './refsModel';
import { OSM_CALIB_OPTS, OSM_SOURCE_ID, OSM_SOURCE_NAME, mergeObservedIntoOsm, osmToRefs, type OsmPkData } from './osmPk';

/** Prioridade quando há várias fontes no mesmo local. */
/** Distância máxima (m) entre faixas de rodagem separadas da mesma estrada. */
export const CARRIAGEWAY_TOL = 60;

const QUALITY_RANK: Record<PkQuality, number> ={ oficial: 0, observado: 1, manual: 2, 'nao-oficial': 3 };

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

type RouteMeta = { run: CalibRun | null; source: 'refs' | 'osm' | 'import' };

export class PkEngine {
  private routeIndex: SegmentIndex<{ i: number }>;
  private meta: RouteMeta[];
  readonly refById: Map<string, PkReference>;
  readonly issuesByRef = new Map<string, RefIssue[]>();

  constructor(
    readonly rrn: RrnData,
    readonly routes: CalibratedRoute[],
    readonly markers: (PkMarkerRow & { quality: PkQuality; sourceName: string })[],
    readonly refs: PkReference[],
    readonly refCalib: RefCalibration,
    meta: RouteMeta[],
  ) {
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
      runs.push({ run, source: 'refs' });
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
        runs.push({ run, source: 'osm' });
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
    for (const ds of active) {
      const ms = markers.filter((m) => m.datasetId === ds.id);
      ms.forEach((m) => engineMarkers.push({ ...m, quality: ds.classification, sourceName: ds.name }));
      if (ms.length) {
        const rep = calibrateFromMarkers(
          rrn.roadLines,
          ms.map((m) => ({ road: m.road, pk: m.pk, lonLat: [m.lon, m.lat] as LonLat })),
          { quality: ds.classification, sourceId: ds.id, sourceName: ds.name, tolerance: 50 },
        );
        for (const r of rep.routes) {
          routes.push(r);
          runs.push({ run: null, source: 'import' });
        }
        used += rep.used;
        warnings.push(...rep.warnings.map((w) => `${ds.name}: ${w}`));
        if (rep.unmatched.length)
          warnings.push(
            `${ds.name}: ${rep.unmatched.length} marco(s) sem eixo calibrável (a > 50 m da rede, estrada sem geometria, ou só 1 marco no eixo). São mostrados como pontos.`,
          );
      }
      for (const a of axes.filter((x) => x.datasetId === ds.id)) {
        try {
          const len = polylineLength(a.coords);
          routes.push(
            new CalibratedRoute(a.road, a.coords, [{ along: 0, pk: a.pkStart }, { along: len, pk: a.pkEnd }], ds.classification, ds.id, ds.name),
          );
          runs.push({ run: null, source: 'import' });
          const ratio = Math.abs(a.pkEnd - a.pkStart) / len;
          if (ratio < 0.9 || ratio > 1.1)
            warnings.push(`${ds.name}: eixo ${a.road} ${formatPk(a.pkStart)}–${formatPk(a.pkEnd)} com escala PK/geometria ${ratio.toFixed(3)}.`);
        } catch (e) {
          warnings.push(`${ds.name}: eixo ${a.road} ignorado — ${(e as Error).message}`);
        }
      }
    }
    return {
      engine: new PkEngine(rrn, routes, engineMarkers, refs, refCalib, runs),
      report: { warnings, routes: routes.length, markersUsed: used, markersTotal: engineMarkers.filter((m) => m.datasetId !== OSM_SOURCE_ID).length, osm: osmReport },
    };
  }

  /** Estrada e PK num ponto. `maxDist` em metros. Sem extrapolação. */
  identify(p: LonLat, maxDist: number): Identification {
    const road = this.rrn.index.nearest(p, maxDist);
    let pk: PkResult | null = null;
    let calc: CalcInfo | null = null;
    let span: Identification['span'] = null;
    let outside: Identification['outside'] = null;
    if (this.routes.length) {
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
          .filter((c) => c.res.offset <= nearest + 5)
          .sort((a, b) => QUALITY_RANK[a.res.quality] - QUALITY_RANK[b.res.quality] || a.res.offset - b.res.offset)[0];
        pk = best.res;
        calc = this.calcInfo(best.i, p);
        span = this.spanInfo(best.i, p);
      } else if (candidates.length) {
        const c = candidates.sort((a, b) => a.res.distanceToReference - b.res.distanceToReference)[0];
        outside = { road: c.res.road, ranges: this.rangesFor(c.res.road), distance: c.res.distanceToReference };
      }
    }
    return { road, pk, calc, span, outside };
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

  /** Localização do PK `pk` (m) na estrada `road`. */
  findPk(road: string, pk: number): { point: LonLat; result: PkResult } | null {
    const routes = this.routes
      .filter((r) => r.road === road)
      .sort((a, b) => QUALITY_RANK[a.quality] - QUALITY_RANK[b.quality]);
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
    const routes = this.routes.filter((r) => r.road === road).sort((a, b) => QUALITY_RANK[a.quality] - QUALITY_RANK[b.quality]);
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
      const refPks = run && this.meta[i].source === 'refs' ? run.refIds.map((id) => this.refById.get(id)?.pk) : [];
      for (const t of r.ticks(step)) {
        const km = Math.round(t.pk) % 1000 === 0;
        let calib: CalibQuality | null = null;
        if (run) {
          const along = r.alongAt(t.pk)!;
          calib = (run.segments.find((s) => along >= s.alongFrom - 1e-6 && along <= s.alongTo + 1e-6) ?? run.segments[0]).quality;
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
            quality: r.quality,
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
          properties: { refId: r.id, road: r.road, pk: r.pk, label: `${r.road} ${formatPk(r.pk)}`, status: r.status, severity, used: this.refCalib.used.has(r.id) },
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
