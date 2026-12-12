/**
 * Preparação de eixos rodoviários a partir de qualquer fonte importada (GeoJSON, Shapefile,
 * GeoPackage), para os DOIS motores, a partir da MESMA geometria:
 *  - RoadMeasure: Map<estrada, linhas WGS84> (o formato de `roadLines` usado por chainLines/primaryAxes);
 *  - ArcGIS Pro (Create Routes): GeoJSON com um campo ROUTE_ID por linha.
 * Não se gera nenhum PK: as medidas M só existem depois de calibrar com referências observadas.
 */
import { chainLines, normalizeRoadRef, polylineLength, primaryAxes, Route, type FeatureLike, type LonLat } from '@roadmeasure/geo';

export interface PreparedRoad {
  road: string;
  parts: number;
  chains: number;
  primaryAxes: number;
  lengthM: number;
}

export interface PreparedAxes {
  roadLines: Map<string, LonLat[][]>;
  summary: PreparedRoad[];
  skipped: { noRoad: number; notLine: number };
}

/** Campos candidatos à designação da estrada, por ordem de preferência. */
export const ROAD_FIELD_CANDIDATES = ['ref', 'estrada', 'road', 'route_id', 'designacao', 'nome', 'name'];

export function guessRoadField(fields: string[]): string | null {
  const lower = fields.map((f) => f.toLowerCase());
  for (const c of ROAD_FIELD_CANDIDATES) {
    const i = lower.indexOf(c);
    if (i >= 0) return fields[i];
  }
  return null;
}

export function prepareAxes(features: FeatureLike[], roadField: string): PreparedAxes {
  const roadLines = new Map<string, LonLat[][]>();
  const skipped = { noRoad: 0, notLine: 0 };
  for (const f of features) {
    const g = f.geometry as { type?: string; coordinates?: unknown } | null;
    const raw = f.properties?.[roadField];
    const road = raw == null ? null : normalizeRoadRef(String(raw)) ?? String(raw).trim();
    if (!road) {
      skipped.noRoad++;
      continue;
    }
    let lines: number[][][] = [];
    if (g?.type === 'LineString') lines = [g.coordinates as number[][]];
    else if (g?.type === 'MultiLineString') lines = g.coordinates as number[][][];
    else {
      skipped.notLine++;
      continue;
    }
    const list = roadLines.get(road) ?? [];
    for (const l of lines) if (l.length >= 2) list.push(l.map((p) => [p[0], p[1]] as LonLat));
    roadLines.set(road, list);
  }
  const summary = [...roadLines].map(([road, lines]) => {
    const chains = chainLines(lines);
    const { axes } = primaryAxes(chains.map((c) => new Route(c)));
    return { road, parts: lines.length, chains: chains.length, primaryAxes: axes.length, lengthM: lines.reduce((s, l) => s + polylineLength(l), 0) };
  });
  summary.sort((a, b) => a.road.localeCompare(b.road, 'pt'));
  return { roadLines, summary, skipped };
}

/** GeoJSON (WGS84) com ROUTE_ID — entrada para Create Routes (measure source LENGTH, após projetar para PT-TM06). */
export function toCreateRoutesInput(roadLines: Map<string, LonLat[][]>) {
  return {
    type: 'FeatureCollection',
    features: [...roadLines].map(([road, lines]) => ({
      type: 'Feature',
      properties: { ROUTE_ID: road },
      geometry: { type: 'MultiLineString', coordinates: lines },
    })),
  };
}
