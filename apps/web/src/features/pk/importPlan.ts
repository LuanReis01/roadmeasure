/** Regras da importação, sem interface: filtros, duplicados, comparação de versões e conferência do sistema de coordenadas. */
import { normalizeRoadRef, polylineLength, toLonLatFn, type CrsDef, type FeatureLike, type ImportedAxis, type ImportedMarker, type LonLat, type SegmentIndex } from '@roadmeasure/geo';
import type { PkAxisRow, PkDataset, PkMarkerRow } from './db';
import type { RrnProps } from './rrnData';
import { crsOptions, type FeatureSource } from './fileImport';

export type Bbox = [number, number, number, number];
/** Acima disto o telemóvel deixa de responder: pede-se um filtro por estrada ou por zona. */
export const MAX_AXES = 20_000;

export interface PlanInput {
  markers: ImportedMarker[];
  axes: ImportedAxis[];
}

export interface ImportPlan extends PlanInput {
  /** Repetidos dentro do ficheiro (ficam só uma vez). */
  repeated: number;
  /** Já existentes noutro conjunto ativo (são importados na mesma; é só um aviso). */
  existing: { dataset: string; count: number }[];
  /** Eixos com posições iguais e PK diferentes: alguém tem de ver qual está certo. */
  conflicting: number;
  roads: { road: string; markers: number; axes: number; axesWithPk: number; pkMin: number | null; pkMax: number | null; length: number }[];
  bbox: Bbox | null;
  lengthM: number;
}

const r5 = (v: number) => Math.round(v * 1e5); // ~1 m
const axisKey = (a: { road: string; coords: LonLat[] }) => {
  const [p, q] = [a.coords[0], a.coords[a.coords.length - 1]];
  return `${a.road}|${a.coords.length}|${r5(p[0])},${r5(p[1])}|${r5(q[0])},${r5(q[1])}`;
};
const markerKey = (m: { road: string; pk: number }, p: LonLat) => `${m.road}|${m.pk}|${r5(p[0])},${r5(p[1])}`;

export const bboxOf = (points: Iterable<LonLat>): Bbox | null => {
  let b: Bbox | null = null;
  for (const [x, y] of points) b = b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)] : [x, y, x, y];
  return b;
};
const hits = (a: Bbox, b: Bbox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/** "A25, EN 16" → designações normalizadas. */
export const parseRoadList = (s: string) =>
  s
    .split(/[,;\n]+/)
    .map((x) => normalizeRoadRef(x.trim()) ?? x.trim().toUpperCase())
    .filter(Boolean);

export function planImport(
  input: PlanInput,
  o: { roads?: string[]; zone?: Bbox | null; datasets?: PkDataset[]; storedAxes?: PkAxisRow[]; storedMarkers?: PkMarkerRow[] } = {},
): ImportPlan {
  const only = o.roads?.length ? new Set(o.roads) : null;
  const zone = o.zone ?? null;
  const seen = new Map<string, string>();
  let repeated = 0;
  let conflicting = 0;
  const axes = input.axes.filter((a) => {
    if (only && !only.has(a.road)) return false;
    if (zone && !hits(bboxOf(a.coords)!, zone)) return false;
    const k = axisKey(a);
    const pk = `${a.pkStart}|${a.pkEnd}`;
    const prev = seen.get(k);
    if (prev === undefined) {
      seen.set(k, pk);
      return true;
    }
    if (prev === pk) {
      repeated++;
      return false;
    }
    conflicting++;
    return true;
  });
  const seenM = new Set<string>();
  const markers = input.markers.filter((m) => {
    if (only && !only.has(m.road)) return false;
    const [x, y] = m.lonLat;
    if (zone && !hits([x, y, x, y], zone)) return false;
    const k = markerKey(m, m.lonLat);
    if (seenM.has(k)) {
      repeated++;
      return false;
    }
    seenM.add(k);
    return true;
  });

  const names = new Map((o.datasets ?? []).filter((d) => d.enabled).map((d) => [d.id, d.name]));
  const count = new Map<string, number>();
  const hit = (id: string) => {
    if (names.has(id)) count.set(id, (count.get(id) ?? 0) + 1);
  };
  for (const a of o.storedAxes ?? []) if (seen.has(axisKey(a))) hit(a.datasetId);
  for (const m of o.storedMarkers ?? []) if (seenM.has(markerKey(m, [m.lon, m.lat]))) hit(m.datasetId);

  type RoadSum = ImportPlan['roads'][number];
  const roads = new Map<string, RoadSum>();
  const at = (road: string) => {
    let r = roads.get(road);
    if (!r) roads.set(road, (r = { road, markers: 0, axes: 0, axesWithPk: 0, pkMin: null, pkMax: null, length: 0 }));
    return r;
  };
  const span = (r: RoadSum, pk: number) => {
    r.pkMin = r.pkMin === null ? pk : Math.min(r.pkMin, pk);
    r.pkMax = r.pkMax === null ? pk : Math.max(r.pkMax, pk);
  };
  let lengthM = 0;
  for (const a of axes) {
    const r = at(a.road);
    const len = polylineLength(a.coords);
    r.axes++;
    r.length += len;
    lengthM += len;
    if (a.pkStart !== null && a.pkEnd !== null) {
      r.axesWithPk++;
      span(r, a.pkStart);
      span(r, a.pkEnd);
    }
  }
  for (const m of markers) {
    const r = at(m.road);
    r.markers++;
    span(r, m.pk);
  }
  function* points(): Iterable<LonLat> {
    for (const a of axes) yield* a.coords;
    for (const m of markers) yield m.lonLat;
  }
  return {
    markers,
    axes,
    repeated,
    conflicting,
    existing: [...count].map(([id, n]) => ({ dataset: names.get(id)!, count: n })),
    roads: [...roads.values()].sort((a, b) => a.road.localeCompare(b.road, 'pt', { numeric: true })),
    bbox: bboxOf(points()),
    lengthM,
  };
}

type Size = Pick<PkDataset, 'markerCount' | 'axisCount' | 'lengthM' | 'roads'>;
/** O que muda de uma versão de um conjunto para a seguinte. */
export function compareVersions(before: Size, after: Size): string[] {
  const out: string[] = [];
  const d = (label: string, a: number, b: number) => {
    if (a !== b) out.push(`${label}: ${a.toLocaleString('pt-PT')} → ${b.toLocaleString('pt-PT')}`);
  };
  d('Marcos', before.markerCount, after.markerCount);
  d('Eixos', before.axisCount, after.axisCount);
  if (before.lengthM !== undefined && after.lengthM !== undefined) d('Extensão (km)', Math.round(before.lengthM / 100) / 10, Math.round(after.lengthM / 100) / 10);
  if (before.roads) {
    const [a, b] = [new Set(before.roads), new Set(after.roads ?? [])];
    const plus = [...b].filter((r) => !a.has(r));
    const minus = [...a].filter((r) => !b.has(r));
    const list = (l: string[]) => l.slice(0, 8).join(', ') + (l.length > 8 ? `… (${l.length})` : '');
    if (plus.length) out.push(`Estradas novas: ${list(plus)}`);
    if (minus.length) out.push(`Estradas que deixam de existir: ${list(minus)}`);
  }
  return out;
}

/** Um conjunto com dados de há mais de um ano merece ser confirmado com a entidade. */
export const isOutdated = (d: Pick<PkDataset, 'sourceDate' | 'importedAt'>, now = Date.now()) => now - Date.parse(d.sourceDate || d.importedAt) > 365 * 86_400_000;

/**
 * Ajuda a escolher o sistema de coordenadas: percentagem das posições a menos de 30 m de uma estrada
 * da rede nacional, para cada sistema possível. É uma sugestão; quem importa confirma no mapa.
 */
export function rankCrs(src: FeatureSource, index: SegmentIndex<RrnProps>): { crs: CrsDef; near: number }[] {
  const pts: number[][] = [];
  const raw = src.raw.filter((r) => src.selected.includes(r.layer));
  const step = Math.max(1, Math.floor(raw.length / 150));
  for (let i = 0; i < raw.length; i += step) {
    let c: unknown = (raw[i].feature.geometry as { coordinates?: unknown } | null)?.coordinates;
    while (Array.isArray(c) && Array.isArray(c[0])) c = c[Math.floor(c.length / 2)];
    if (Array.isArray(c) && typeof c[0] === 'number') pts.push(c as number[]);
  }
  return crsOptions(src)
    .map((crs) => {
      const fn = toLonLatFn(crs.epsg)!;
      return { crs, near: pts.length ? pts.filter((p) => index.nearest(fn(p), 30)).length / pts.length : 0 };
    })
    .sort((a, b) => b.near - a.near);
}

/** Campo cujos valores têm, na maioria, a forma de uma estrada (A25, EN 16, ER101). */
export function roadFieldByValues(features: FeatureLike[], fields: string[]): string | undefined {
  const step = Math.max(1, Math.floor(features.length / 300));
  const sample = features.filter((_, i) => i % step === 0);
  const score = (f: string) => {
    const v = sample.map((x) => x.properties?.[f]).filter((x) => x !== null && x !== undefined && String(x).trim());
    return v.filter((x) => /^(A|IP|IC|EN|ER|N|VR|VE|EM|CM)\s?-?\d/i.test(String(x).trim())).length / Math.max(1, sample.length);
  };
  const best = fields.map((f) => ({ f, s: score(f) })).sort((a, b) => b.s - a.s)[0];
  return best && best.s >= 0.5 ? best.f : undefined;
}

export async function sha256(file: Blob): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
