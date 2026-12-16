/**
 * E14: forma serializável (transferível para/de um Web Worker) da calibração de referências.
 */
import { CalibratedRoute, Route, type LonLat, type RefCalibration } from '@roadmeasure/geo';

type Run = RefCalibration['runs'][number];

export interface SerializedRun {
  road: string;
  axis: number;
  refIds: string[];
  segments: Run['segments'];
  coords: Float64Array;
  cum: Float64Array;
  calib: { along: number; pk: number }[];
  quality: CalibratedRoute['quality'];
  sourceId: string;
  sourceName: string;
}

export interface SerializedCalib {
  runs: SerializedRun[];
  segments: RefCalibration['segments'];
  issues: RefCalibration['issues'];
  used: string[];
  projections: [string, RefCalibration['projections'] extends Map<string, infer V> ? V : never][];
  coverage: RefCalibration['coverage'];
}

export function serializeCalib(c: RefCalibration): { data: SerializedCalib; transfer: ArrayBuffer[] } {
  const transfer: ArrayBuffer[] = [];
  const runs = c.runs.map((r): SerializedRun => {
    const route = r.route.route;
    const coords = new Float64Array(route.coords.length * 2);
    route.coords.forEach((p, i) => {
      coords[2 * i] = p[0];
      coords[2 * i + 1] = p[1];
    });
    const cum = Float64Array.from(route.cum);
    transfer.push(coords.buffer, cum.buffer);
    return {
      road: r.road,
      axis: r.axis,
      refIds: r.refIds,
      segments: r.segments,
      coords,
      cum,
      calib: r.route.calib.map((p) => ({ along: p.along, pk: p.pk })),
      quality: r.route.quality,
      sourceId: r.route.sourceId,
      sourceName: r.route.sourceName,
    };
  });
  return {
    data: { runs, segments: c.segments, issues: c.issues, used: [...c.used], projections: [...c.projections], coverage: c.coverage },
    transfer,
  };
}

/** Reconstrói a calibração (sem recalcular distâncias). `axes` não é usado pelo motor na fonte OSM. */
export function deserializeCalib(d: SerializedCalib): RefCalibration {
  const runs = d.runs.map((r) => {
    const coords: LonLat[] = [];
    for (let i = 0; i < r.coords.length; i += 2) coords.push([r.coords[i], r.coords[i + 1]]);
    const route = new CalibratedRoute(r.road, new Route(coords, Array.from(r.cum)), r.calib, r.quality, r.sourceId, r.sourceName);
    return { road: r.road, axis: r.axis, refIds: r.refIds, segments: r.segments, route };
  });
  return { runs, segments: d.segments, issues: d.issues, used: new Set(d.used), projections: new Map(d.projections), coverage: d.coverage, axes: new Map() };
}
