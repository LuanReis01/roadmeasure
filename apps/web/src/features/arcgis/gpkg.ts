/**
 * Leitura de GeoPackage (OGC 12-128r18) no navegador, sem servidor e sem ArcGIS:
 * SQLite via sql.js (WASM) + descodificação do cabeçalho GPKG e de WKB (ISO/OGC).
 *
 * Sistemas suportados: os de CRS_LIST (@roadmeasure/geo). Outros são recusados com erro explícito
 * (nunca se reprojeta "à sorte"). Z é descartado; M só é lido a pedido (`keepM`: PK nos vértices).
 */
import type { SqlJsStatic } from 'sql.js';
import { toLonLatFn, type FeatureLike } from '@roadmeasure/geo';

type Pos = number[];
export type Geometry =
  | { type: 'Point'; coordinates: Pos }
  | { type: 'LineString' | 'MultiPoint'; coordinates: Pos[] }
  | { type: 'Polygon' | 'MultiLineString'; coordinates: Pos[][] }
  | { type: 'MultiPolygon'; coordinates: Pos[][][] }
  | { type: 'GeometryCollection'; geometries: Geometry[] };

const WKB_TYPES = ['', 'Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon', 'GeometryCollection'] as const;

/** Descodifica WKB (ISO 1000/2000/3000 para Z/M/ZM e também a variante EWKB com bandeiras). */
export function parseWkb(view: DataView, start = 0, keepM = false): { geom: Geometry; end: number } {
  let o = start;
  const le = view.getUint8(o) === 1;
  o += 1;
  let raw = view.getUint32(o, le);
  o += 4;
  let dims = 2;
  let mAt = -1; // posição do M na coordenada (-1: não tem)
  if (raw & 0x20000000) {
    // EWKB com SRID embutido
    o += 4;
  }
  if (raw & 0x80000000) dims++;
  if (raw & 0x40000000) mAt = dims++;
  raw &= 0x0fffffff;
  const iso = Math.floor(raw / 1000);
  if (iso === 1 || iso === 2) dims = 3;
  if (iso === 3) dims = 4;
  if (iso === 2) mAt = 2;
  if (iso === 3) mAt = 3;
  const kind = WKB_TYPES[raw % 1000];
  if (!kind) throw new Error(`Tipo WKB não suportado: ${raw}`);
  const pt = (): Pos => {
    const p = [view.getFloat64(o, le), view.getFloat64(o + 8, le)];
    if (keepM && mAt > 0) p.push(view.getFloat64(o + 8 * mAt, le));
    o += 8 * dims;
    return p;
  };
  const u32 = () => {
    const n = view.getUint32(o, le);
    o += 4;
    return n;
  };
  const seq = () => Array.from({ length: u32() }, pt);
  const sub = () => {
    const r = parseWkb(view, o, keepM);
    o = r.end;
    return r.geom;
  };
  let geom: Geometry;
  switch (kind) {
    case 'Point':
      geom = { type: 'Point', coordinates: pt() };
      break;
    case 'LineString':
      geom = { type: 'LineString', coordinates: seq() };
      break;
    case 'Polygon':
      geom = { type: 'Polygon', coordinates: Array.from({ length: u32() }, seq) };
      break;
    case 'MultiPoint':
      geom = { type: 'MultiPoint', coordinates: Array.from({ length: u32() }, () => (sub() as { coordinates: Pos }).coordinates) };
      break;
    case 'MultiLineString':
      geom = { type: 'MultiLineString', coordinates: Array.from({ length: u32() }, () => (sub() as { coordinates: Pos[] }).coordinates) };
      break;
    case 'MultiPolygon':
      geom = { type: 'MultiPolygon', coordinates: Array.from({ length: u32() }, () => (sub() as { coordinates: Pos[][] }).coordinates) };
      break;
    default:
      geom = { type: 'GeometryCollection', geometries: Array.from({ length: u32() }, sub) };
  }
  return { geom, end: o };
}

/** Geometria GPKG: "GP", versão, bandeiras, srs_id, envelope opcional, WKB. */
export function parseGpkgGeometry(blob: Uint8Array, keepM = false): { srsId: number; geom: Geometry | null } {
  if (blob[0] !== 0x47 || blob[1] !== 0x50) throw new Error('Geometria GeoPackage inválida (sem "GP").');
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const flags = blob[3];
  const le = (flags & 1) === 1;
  const srsId = view.getInt32(4, le);
  const envBytes = [0, 32, 48, 48, 64][(flags >> 1) & 7];
  if (envBytes === undefined) throw new Error('Envelope GeoPackage inválido.');
  if (flags & 0x10) return { srsId, geom: null }; // geometria vazia
  return { srsId, geom: parseWkb(view, 8 + envBytes, keepM).geom };
}

/** Conversor para WGS84 a partir do código EPSG (ou null se o sistema não é suportado). */
export function toWgs84Fn(epsg: number): ((p: Pos) => Pos) | null {
  const fn = toLonLatFn(epsg);
  return fn && ((p) => [...fn(p), ...p.slice(2)]);
}

function mapGeom(g: Geometry, fn: (p: Pos) => Pos): Geometry {
  switch (g.type) {
    case 'Point':
      return { type: g.type, coordinates: fn(g.coordinates) };
    case 'LineString':
    case 'MultiPoint':
      return { type: g.type, coordinates: g.coordinates.map(fn) };
    case 'Polygon':
    case 'MultiLineString':
      return { type: g.type, coordinates: g.coordinates.map((r) => r.map(fn)) };
    case 'MultiPolygon':
      return { type: g.type, coordinates: g.coordinates.map((p) => p.map((r) => r.map(fn))) };
    case 'GeometryCollection':
      return { type: g.type, geometries: g.geometries.map((x) => mapGeom(x, fn)) };
  }
}

export interface GpkgLayer {
  table: string;
  geometryColumn: string;
  geometryType: string;
  epsg: number;
  features: FeatureLike[];
}

let sqlPromise: Promise<SqlJsStatic> | null = null;
/** Carrega o sql.js; `locateWasm` indica onde está o sql-wasm.wasm (URL no navegador, caminho em Node). */
export function loadSql(locateWasm: string): Promise<SqlJsStatic> {
  sqlPromise ??= import('sql.js').then((m) => (m.default ?? m)({ locateFile: () => locateWasm }));
  return sqlPromise;
}

/**
 * `raw`: geometrias nas coordenadas do ficheiro, com M se existir (a importação de eixos escolhe e
 * confirma o sistema depois). Sem `raw`, converte para WGS84 e recusa sistemas não suportados.
 */
export function readGeoPackage(SQL: SqlJsStatic, bytes: Uint8Array, opts: { raw?: boolean } = {}): GpkgLayer[] {
  const db = new SQL.Database(bytes);
  try {
    const rows = <T>(sql: string, params: (string | number)[] = []): T[] => {
      const st = db.prepare(sql);
      st.bind(params);
      const out: T[] = [];
      while (st.step()) out.push(st.getAsObject() as T);
      st.free();
      return out;
    };
    const hasTables = rows<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('gpkg_contents','gpkg_geometry_columns','gpkg_spatial_ref_sys')")[0];
    if (!hasTables || hasTables.n < 3) throw new Error('O ficheiro não é um GeoPackage (faltam as tabelas gpkg_*).');
    const cols = rows<{ table_name: string; column_name: string; geometry_type_name: string; srs_id: number; organization: string | null; organization_coordsys_id: number | null }>(
      `SELECT g.table_name, g.column_name, g.geometry_type_name, g.srs_id, s.organization, s.organization_coordsys_id
       FROM gpkg_geometry_columns g JOIN gpkg_contents c ON c.table_name = g.table_name
       LEFT JOIN gpkg_spatial_ref_sys s ON s.srs_id = g.srs_id WHERE c.data_type = 'features'`,
    );
    return cols.map((c) => {
      const epsg = c.organization?.toUpperCase() === 'EPSG' && c.organization_coordsys_id ? c.organization_coordsys_id : c.srs_id;
      const conv = opts.raw ? (p: Pos) => p : toWgs84Fn(epsg);
      if (!conv) throw new Error(`Tabela "${c.table_name}": sistema de coordenadas EPSG:${epsg} não suportado (use WGS84, ETRS89 ou PT-TM06).`);
      const quoted = (s: string) => `"${s.replace(/"/g, '""')}"`;
      const features: FeatureLike[] = [];
      for (const r of rows<Record<string, unknown>>(`SELECT * FROM ${quoted(c.table_name)}`)) {
        const blob = r[c.column_name];
        const properties: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(r)) if (k !== c.column_name && !(v instanceof Uint8Array)) properties[k] = v;
        const geom = blob instanceof Uint8Array ? parseGpkgGeometry(blob, opts.raw).geom : null;
        features.push({ type: 'Feature', properties, geometry: geom ? mapGeom(geom, conv) : null } as unknown as FeatureLike);
      }
      return { table: c.table_name, geometryColumn: c.column_name, geometryType: c.geometry_type_name, epsg, features };
    });
  } finally {
    db.close();
  }
}
