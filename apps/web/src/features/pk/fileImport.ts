/**
 * Leitura de ficheiros com eixos e PK: GeoPackage, GeoJSON, Shapefile (ZIP), DXF, KML e CSV/TXT.
 * O resultado é uma tabela (CSV) ou uma lista de elementos nas coordenadas do ficheiro, com o sistema
 * de coordenadas declarado (ou null, e então é quem importa que o indica), convertida para WGS84.
 */
import { kml } from '@tmcw/togeojson';
import { parseDbf, parseShp } from 'shpjs';
import { crsByEpsg, epsgFromText, isPlausiblePtTm06, parseCsv, plausibleCrs, ptTm06ToLonLat, toLonLatFn, type CsvTable, type FeatureLike } from '@roadmeasure/geo';
import type { SqlJsStatic } from 'sql.js';
import { parseDxf } from './dxf';
import { unzip } from './unzip';

export type ImportSource =
  | { kind: 'table'; format: 'CSV'; table: CsvTable }
  | FeatureSource;

export interface FeatureSource {
  kind: 'features';
  format: 'GeoJSON' | 'KML' | 'Shapefile' | 'GeoPackage' | 'DXF';
  /** Elementos das camadas escolhidas, em WGS84. */
  features: FeatureLike[];
  fields: string[];
  note?: string;
  /** Sistema de coordenadas usado na conversão (null: por indicar). */
  epsg: number | null;
  /** O ficheiro declara o sistema; se não, `epsg` é só uma sugestão, a confirmar no mapa. */
  crsDeclared: boolean;
  layers: { name: string; count: number; epsg: number | null }[];
  selected: string[];
  /** As linhas trazem valores M (PK nos vértices). */
  hasM: boolean;
  warnings: string[];
  /** Elementos como estão no ficheiro. */
  raw: { layer: string; feature: FeatureLike }[];
}

export const ACCEPT = '.gpkg,.geojson,.json,.zip,.dxf,.kml,.csv,.txt';
export const MAX_FILE_MB = 80;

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

const coordsOf = (f: FeatureLike) => (f.geometry as { coordinates?: AnyCoords } | null)?.coordinates;

/** Amostra de posições espalhadas pelo ficheiro (para avaliar o sistema de coordenadas). */
function samplePositions(raw: FeatureSource['raw'], n = 60): number[][] {
  const step = Math.max(1, Math.floor(raw.length / n));
  const out: number[][] = [];
  for (let i = 0; i < raw.length; i += step) {
    const p = firstPosition(coordsOf(raw[i].feature) ?? []);
    if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) out.push(p);
  }
  return out;
}

/** Escolhe camadas e sistema de coordenadas e converte (as coordenadas do ficheiro ficam em `raw`). */
export function withOptions(src: FeatureSource, o: { epsg?: number | null; selected?: string[] }): FeatureSource {
  const selected = o.selected ?? src.selected;
  const epsg = o.epsg !== undefined ? o.epsg : src.epsg;
  const fns = new Map<string, ((p: number[]) => number[]) | null>();
  for (const l of src.layers) {
    const fn = src.crsDeclared ? (l.epsg === null ? null : toLonLatFn(l.epsg)) : epsg === null ? null : toLonLatFn(epsg);
    fns.set(l.name, fn && ((p) => [...fn(p), ...(src.hasM ? p.slice(2, 3) : [])]));
  }
  const features: FeatureLike[] = [];
  for (const { layer, feature } of src.raw) {
    const fn = fns.get(layer);
    if (!selected.includes(layer) || !fn) continue;
    const c = coordsOf(feature);
    features.push(c ? { ...feature, geometry: { ...feature.geometry!, coordinates: mapCoords(c, fn) } } : feature);
  }
  return { ...src, selected, epsg, features, fields: fieldsOf(features) };
}

function makeSource(
  format: FeatureSource['format'],
  layers: { name: string; epsg: number | null; features: FeatureLike[] }[],
  o: { declared: boolean; hasM?: boolean; warnings?: string[]; crsText?: string },
): FeatureSource {
  const used = layers.filter((l) => l.features.length);
  if (!used.length) throw new Error('O ficheiro não tem elementos.');
  const raw = used.flatMap((l) => l.features.map((feature) => ({ layer: l.name, feature })));
  let declared = o.declared;
  const unsupported = declared ? used.filter((l) => !crsByEpsg(l.epsg)) : [];
  if (unsupported.length) throw new Error(`Sistema de coordenadas não suportado: ${unsupported.map((l) => (l.epsg ? `EPSG:${l.epsg}` : (o.crsText ?? 'desconhecido'))).join(', ')}. Converta o ficheiro para PT-TM06 (EPSG:3763) ou WGS84.`);
  const warnings = [...(o.warnings ?? [])];
  let epsg = declared ? used[0].epsg : null;
  if (declared) {
    // declaração incompatível com os valores (ex.: metros num GeoJSON sem "crs"): não se confia nela
    const bad = used.some((l) => !plausibleCrs(samplePositions(raw.filter((r) => r.layer === l.name))).some((c) => c.epsg === crsByEpsg(l.epsg)!.epsg));
    if (bad) {
      declared = false;
      warnings.push(`O ficheiro indica ${crsByEpsg(epsg)?.name ?? 'um sistema'}, mas com esse sistema as posições caem fora de Portugal. Confirme o sistema de coordenadas.`);
    }
  }
  if (!declared) epsg = plausibleCrs(samplePositions(raw))[0]?.epsg ?? null;
  return withOptions(
    { kind: 'features', format, features: [], fields: [], epsg, crsDeclared: declared, layers: used.map((l) => ({ name: l.name, count: l.features.length, epsg: l.epsg })), selected: used.map((l) => l.name), hasM: o.hasM ?? false, warnings, raw },
    {},
  );
}

/** Sistemas possíveis para este ficheiro, pela posição em Portugal. */
export const crsOptions = (src: FeatureSource) => plausibleCrs(samplePositions(src.raw.filter((r) => src.selected.includes(r.layer))));

const hasThird = (fs: FeatureLike[]) => {
  const lines = fs.filter((f) => /LineString/.test(f.geometry?.type ?? ''));
  return lines.length > 0 && lines.every((f) => (firstPosition(coordsOf(f) ?? []) ?? []).length > 2);
};

async function readShapefile(buf: ArrayBuffer): Promise<FeatureSource> {
  const files = await unzip(buf);
  const byLower = new Map([...files].map(([k, v]) => [k.toLowerCase(), v]));
  const text = (n: string) => {
    const b = byLower.get(n);
    return b && new TextDecoder().decode(b);
  };
  const shps = [...byLower.keys()].filter((k) => k.endsWith('.shp'));
  if (!shps.length) throw new Error('O ZIP não tem nenhum ficheiro .shp.');
  const prjs = shps.map((k) => text(k.slice(0, -4) + '.prj'));
  const layers = shps.map((k, i) => {
    const base = k.slice(0, -4);
    const geoms = parseShp(byLower.get(k)!) as FeatureLike['geometry'][];
    const dbf = byLower.get(base + '.dbf');
    const rows = dbf ? parseDbf(dbf, text(base + '.cpg')?.trim()) : [];
    return { name: base.split('/').pop()!, epsg: prjs[i] ? epsgFromText(prjs[i]!) : null, features: geoms.map((geometry, j) => ({ type: 'Feature' as const, geometry, properties: rows[j] ?? {} })) };
  });
  // um .prj que não se reconhece não é recusado: pede-se a confirmação do sistema
  const declared = layers.every((l) => l.epsg !== null && crsByEpsg(l.epsg));
  const unknown = prjs.find((p, i) => p && layers[i].epsg === null);
  return makeSource('Shapefile', layers, {
    declared,
    warnings: declared ? [] : [unknown ? `Sistema do ficheiro .prj não reconhecido: ${/"([^"]+)"/.exec(unknown)?.[1] ?? '?'}.` : 'O ZIP não traz o ficheiro .prj: o sistema de coordenadas tem de ser confirmado.'],
  });
}

async function loadSqlDefault(): Promise<SqlJsStatic> {
  const [{ loadSql }, { default: wasm }] = await Promise.all([import('../arcgis/gpkg'), import('sql.js/dist/sql-wasm.wasm?url')]);
  return loadSql(wasm);
}

export async function readImportFile(file: File, deps: { loadSql?: () => Promise<SqlJsStatic> } = {}): Promise<ImportSource> {
  const name = file.name.toLowerCase();
  if (file.size > MAX_FILE_MB * 1e6) throw new Error(`O ficheiro tem ${Math.round(file.size / 1e6)} MB (máximo ${MAX_FILE_MB} MB). Exporte só a zona ou a estrada de que precisa.`);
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
    const obj = json as { type?: string; features?: FeatureLike[]; crs?: { properties?: { name?: string } } };
    const features = obj.type === 'FeatureCollection' && Array.isArray(obj.features) ? obj.features : obj.type === 'Feature' ? [obj as unknown as FeatureLike] : null;
    if (!features) throw new Error('O ficheiro não é um GeoJSON FeatureCollection/Feature válido.');
    const crs = obj.crs?.properties?.name;
    // sem "crs", a norma (RFC 7946) manda ler WGS84; se os valores não forem graus, pede-se confirmação
    return makeSource('GeoJSON', [{ name: file.name, epsg: crs ? epsgFromText(crs) : 4326, features }], { declared: true, crsText: crs });
  }
  if (name.endsWith('.kml')) return makeSource('KML', [{ name: file.name, epsg: 4326, features: kmlToFeatures(await file.text()) }], { declared: true });
  if (name.endsWith('.zip')) return readShapefile(await file.arrayBuffer());
  if (name.endsWith('.gpkg')) {
    const [{ readGeoPackage }, SQL] = await Promise.all([import('../arcgis/gpkg'), (deps.loadSql ?? loadSqlDefault)()]);
    const layers = readGeoPackage(SQL, new Uint8Array(await file.arrayBuffer()), { raw: true });
    const declared = layers.every((l) => l.epsg > 0);
    const all = layers.flatMap((l) => l.features);
    return makeSource('GeoPackage', layers.map((l) => ({ name: l.table, epsg: l.epsg > 0 ? l.epsg : null, features: l.features })), { declared, hasM: hasThird(all) });
  }
  if (name.endsWith('.dxf')) {
    const { features, skipped } = parseDxf(await file.text());
    const layers = new Map<string, FeatureLike[]>();
    for (const f of features) {
      const l = String(f.properties?.layer || '0');
      layers.set(l, [...(layers.get(l) ?? []), f]);
    }
    const lost = Object.entries(skipped).map(([t, n]) => `${n} ${t}`);
    return makeSource('DXF', [...layers].map(([n, fs]) => ({ name: n, epsg: null, features: fs })), {
      declared: false,
      warnings: ['O DXF não indica o sistema de coordenadas: confirme-o no mapa.', ...(lost.length ? [`Entidades não lidas: ${lost.join(', ')}.`] : [])],
    });
  }
  throw new Error('Formato não suportado. Use GeoPackage, GeoJSON, Shapefile em ZIP, DXF, KML ou CSV.');
}
