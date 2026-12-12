/**
 * Leitura de ficheiros de PK: CSV/TXT, GeoJSON, KML e Shapefile (.zip com .shp/.dbf/.prj).
 * Tudo é convertido para uma tabela (CSV) ou uma lista de features em WGS84.
 */
import { kml } from '@tmcw/togeojson';
import shp from 'shpjs';
import { isPlausiblePtTm06, parseCsv, ptTm06ToLonLat, type CsvTable, type FeatureLike } from '@roadmeasure/geo';

export type ImportSource =
  | { kind: 'table'; format: 'CSV'; table: CsvTable }
  | { kind: 'features'; format: 'GeoJSON' | 'KML' | 'Shapefile'; features: FeatureLike[]; fields: string[]; note?: string };

export const ACCEPT = '.csv,.txt,.geojson,.json,.kml,.zip';

function fieldsOf(features: FeatureLike[]): string[] {
  const s = new Set<string>();
  for (const f of features.slice(0, 2000)) Object.keys(f.properties ?? {}).forEach((k) => s.add(k));
  return [...s];
}

type AnyCoords = number | AnyCoords[];
function mapCoords(c: AnyCoords, fn: (p: number[]) => number[]): AnyCoords {
  if (!Array.isArray(c)) return c;
  if (typeof c[0] === 'number') return fn(c as number[]);
  return c.map((x) => mapCoords(x, fn));
}
function firstPosition(c: AnyCoords): number[] | null {
  if (!Array.isArray(c) || !c.length) return null;
  return typeof c[0] === 'number' ? (c as number[]) : firstPosition(c[0]);
}

/**
 * GeoJSON: RFC 7946 exige WGS84. Aceita também PT-TM06 (EPSG:3763), declarado em "crs"
 * ou detetado pela magnitude das coordenadas.
 */
export function normalizeGeoJson(json: unknown): { features: FeatureLike[]; note?: string } {
  const obj = json as { type?: string; features?: FeatureLike[]; crs?: { properties?: { name?: string } } };
  let features: FeatureLike[];
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) features = obj.features;
  else if (obj.type === 'Feature') features = [obj as unknown as FeatureLike];
  else throw new Error('O ficheiro não é um GeoJSON FeatureCollection/Feature válido.');
  const crsName = obj.crs?.properties?.name ?? '';
  const first = features.map((f) => firstPosition((f.geometry as { coordinates?: AnyCoords } | null)?.coordinates ?? [])).find(Boolean);
  const isTm06 = /3763/.test(crsName) || (!!first && (Math.abs(first[0]) > 180 || Math.abs(first[1]) > 90));
  if (!isTm06) return { features };
  if (first && !isPlausiblePtTm06([first[0], first[1]]))
    throw new Error('Coordenadas fora de WGS84 e fora da extensão PT-TM06 — sistema de coordenadas não suportado.');
  return {
    note: 'Coordenadas PT-TM06 (EPSG:3763) convertidas para WGS84.',
    features: features.map((f) => ({
      ...f,
      geometry: f.geometry && {
        ...f.geometry,
        coordinates: mapCoords((f.geometry as { coordinates: AnyCoords }).coordinates, (p) => ptTm06ToLonLat([p[0], p[1]])),
      },
    })),
  };
}

export function kmlToFeatures(text: string, parser: { parseFromString(s: string, type: string): unknown } = new DOMParser()): FeatureLike[] {
  const doc = parser.parseFromString(text, 'text/xml') as Document;
  if (doc.getElementsByTagName('parsererror').length) throw new Error('KML inválido.');
  const fc = kml(doc);
  // As propriedades de ExtendedData ficam em properties; o nome do Placemark em properties.name
  return fc.features as unknown as FeatureLike[];
}

export async function readImportFile(file: File): Promise<ImportSource> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) {
    const table = parseCsv(await file.text());
    if (!table.headers.length || !table.rows.length) throw new Error('CSV vazio ou sem cabeçalho.');
    return { kind: 'table', format: 'CSV', table };
  }
  if (name.endsWith('.geojson') || name.endsWith('.json')) {
    let json: unknown;
    try {
      json = JSON.parse(await file.text());
    } catch {
      throw new Error('JSON inválido.');
    }
    const { features, note } = normalizeGeoJson(json);
    return { kind: 'features', format: 'GeoJSON', features, fields: fieldsOf(features), note };
  }
  if (name.endsWith('.kml')) {
    const features = kmlToFeatures(await file.text());
    return { kind: 'features', format: 'KML', features, fields: fieldsOf(features) };
  }
  if (name.endsWith('.zip')) {
    // shpjs lê .shp/.dbf/.prj/.cpg do ZIP e reprojeta para WGS84 a partir do .prj
    const out = (await shp(await file.arrayBuffer())) as { features: FeatureLike[] } | { features: FeatureLike[] }[];
    const features = (Array.isArray(out) ? out : [out]).flatMap((fc) => fc.features);
    return {
      kind: 'features',
      format: 'Shapefile',
      features,
      fields: fieldsOf(features),
      note: 'Coordenadas convertidas para WGS84 a partir do ficheiro .prj.',
    };
  }
  throw new Error('Formato não suportado. Use CSV, GeoJSON, KML ou Shapefile em ZIP.');
}
