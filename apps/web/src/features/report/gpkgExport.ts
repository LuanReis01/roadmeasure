/**
 * Exportação GeoPackage (OGC 12-128, versão 1.3) gerada no aparelho, sem servidor e sem ArcGIS:
 * SQLite via sql.js (WASM, já usado na leitura de GeoPackage). Abre-se no QGIS, ArcGIS Pro, etc.
 *
 * - Sistema de coordenadas: WGS84 geográfico (EPSG:4326), o dos dados recolhidos — nada é reprojetado.
 * - Uma tabela por camada (medições, elementos, fotografias) e uma tabela de atributos
 *   "roadmeasure_info" com o projeto, autor, data, versão, filtros e avisos.
 * - Os PK calculados pelo motor próprio são ESTIMADOS (nunca valores oficiais) e assim ficam escritos.
 */
import type { SqlJsStatic } from 'sql.js';
import type { Feature, Geometry, Position } from 'geojson';
import { formatPk } from '@roadmeasure/geo';
import type { ElementRow, Measurement, PhotoRow } from '../measure/db';
import { measurementsToGeoJSON } from '../measure/exportGeoJSON';

export interface GpkgOutLayer {
  table: string;
  title: string;
  description: string;
  features: Feature[];
}

const WGS84_WKT =
  'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]';

const WKB: Record<string, number> = { Point: 1, LineString: 2, Polygon: 3, MultiPoint: 4, MultiLineString: 5, MultiPolygon: 6 };

/** Nome de tabela/coluna seguro (minúsculas, sem acentos, [a-z0-9_]). */
export function sqlName(s: string): string {
  const n = s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return /^[a-z_]/.test(n) ? n : `c_${n}`;
}
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

function positions(g: Geometry): Position[] {
  switch (g.type) {
    case 'Point':
      return [g.coordinates];
    case 'LineString':
    case 'MultiPoint':
      return g.coordinates;
    case 'Polygon':
    case 'MultiLineString':
      return g.coordinates.flat();
    case 'MultiPolygon':
      return g.coordinates.flat(2);
    default:
      throw new Error(`Geometria ${g.type} não suportada no GeoPackage.`);
  }
}

/** WKB (little-endian, 2D) de uma geometria GeoJSON. */
export function toWkb(g: Geometry): Uint8Array {
  let size = 0;
  const out: ((v: DataView, o: number) => number)[] = [];
  const u8 = (x: number) => { out.push((v, o) => (v.setUint8(o, x), o + 1)); size += 1; };
  const u32 = (x: number) => { out.push((v, o) => (v.setUint32(o, x, true), o + 4)); size += 4; };
  const pt = (p: Position) => {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) throw new Error('Coordenada inválida.');
    out.push((v, o) => (v.setFloat64(o, p[0], true), v.setFloat64(o + 8, p[1], true), o + 16));
    size += 16;
  };
  const head = (t: string) => { u8(1); u32(WKB[t]); };
  const ring = (r: Position[]) => { u32(r.length); r.forEach(pt); };
  const write = (geom: Geometry) => {
    switch (geom.type) {
      case 'Point': head('Point'); pt(geom.coordinates); break;
      case 'LineString': head('LineString'); ring(geom.coordinates); break;
      case 'Polygon': head('Polygon'); u32(geom.coordinates.length); geom.coordinates.forEach(ring); break;
      case 'MultiPoint': head('MultiPoint'); u32(geom.coordinates.length); geom.coordinates.forEach((p) => write({ type: 'Point', coordinates: p })); break;
      case 'MultiLineString': head('MultiLineString'); u32(geom.coordinates.length); geom.coordinates.forEach((l) => write({ type: 'LineString', coordinates: l })); break;
      case 'MultiPolygon': head('MultiPolygon'); u32(geom.coordinates.length); geom.coordinates.forEach((p) => write({ type: 'Polygon', coordinates: p })); break;
      default: throw new Error(`Geometria ${geom.type} não suportada no GeoPackage.`);
    }
  };
  write(g);
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  out.reduce((o, f) => f(view, o), 0);
  return buf;
}

type Env = [number, number, number, number]; // minX, maxX, minY, maxY

function envelope(g: Geometry): Env {
  const ps = positions(g);
  return ps.reduce<Env>((e, p) => [Math.min(e[0], p[0]), Math.max(e[1], p[0]), Math.min(e[2], p[1]), Math.max(e[3], p[1])], [Infinity, -Infinity, Infinity, -Infinity]);
}

/** Geometria GeoPackage: cabeçalho "GP" (versão 0, little-endian, envelope XY), SRS e WKB. */
export function gpkgGeometry(g: Geometry, srsId = 4326): Uint8Array {
  const wkb = toWkb(g);
  const env = envelope(g);
  const buf = new Uint8Array(8 + 32 + wkb.length);
  const v = new DataView(buf.buffer);
  buf.set([0x47, 0x50, 0, 0b0000_0011]);
  v.setInt32(4, srsId, true);
  env.forEach((x, i) => v.setFloat64(8 + i * 8, x, true));
  buf.set(wkb, 40);
  return buf;
}

type Cell = string | number | null | Uint8Array;
function cell(v: unknown): Cell {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}
function columnType(values: unknown[]): 'REAL' | 'INTEGER' | 'TEXT' {
  const present = values.filter((x) => x != null);
  if (present.length && present.every((x) => typeof x === 'boolean')) return 'INTEGER';
  if (present.length && present.every((x) => typeof x === 'number')) return present.every((x) => Number.isInteger(x)) ? 'INTEGER' : 'REAL';
  return 'TEXT';
}

/**
 * Cria o GeoPackage. Camadas vazias não são criadas. `info`: pares chave/valor para a tabela
 * de atributos "roadmeasure_info" (proveniência do ficheiro).
 */
export function writeGeoPackage(SQL: SqlJsStatic, layers: GpkgOutLayer[], info: [string, string][] = []): Uint8Array {
  const db = new SQL.Database();
  try {
    db.run(`PRAGMA application_id = 1196444487; PRAGMA user_version = 10300;`);
    db.run(`CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL,
      organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT)`);
    db.run(`CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE,
      description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER,
      CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id))`);
    db.run(`CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL,
      srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL,
      CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name), CONSTRAINT uk_gc_table_name UNIQUE (table_name),
      CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name),
      CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys (srs_id))`);
    const srs = db.prepare('INSERT INTO gpkg_spatial_ref_sys VALUES (?, ?, ?, ?, ?, ?)');
    srs.run(['Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined cartesian coordinate reference system']);
    srs.run(['Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic coordinate reference system']);
    srs.run(['WGS 84 geodetic', 4326, 'EPSG', 4326, WGS84_WKT, 'longitude/latitude coordinates in decimal degrees on the WGS 84 spheroid']);
    srs.free();
    const now = new Date().toISOString();

    for (const layer of layers) {
      const feats = layer.features.filter((f) => f.geometry);
      if (!feats.length) continue;
      const table = sqlName(layer.table);
      const types = new Set(feats.map((f) => f.geometry!.type));
      const geomType = types.size === 1 ? [...types][0].toUpperCase() : 'GEOMETRY';
      const keys = [...new Set(feats.flatMap((f) => Object.keys(f.properties ?? {})))];
      const cols = keys.map((k) => ({ key: k, name: sqlName(k), type: columnType(feats.map((f) => f.properties?.[k])) }));
      const names = new Set(['fid', 'geom', 'id_roadmeasure']);
      for (const c of cols) {
        let n = c.name;
        for (let i = 2; names.has(n); i++) n = `${c.name}_${i}`;
        names.add(n);
        c.name = n;
      }
      db.run(`CREATE TABLE ${q(table)} (fid INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom ${geomType}, id_roadmeasure TEXT${cols.map((c) => `, ${q(c.name)} ${c.type}`).join('')})`);
      const ins = db.prepare(`INSERT INTO ${q(table)} (geom, id_roadmeasure${cols.map((c) => `, ${q(c.name)}`).join('')}) VALUES (?, ?${cols.map(() => ', ?').join('')})`);
      let env: Env = [Infinity, -Infinity, Infinity, -Infinity];
      for (const f of feats) {
        const e = envelope(f.geometry!);
        env = [Math.min(env[0], e[0]), Math.max(env[1], e[1]), Math.min(env[2], e[2]), Math.max(env[3], e[3])];
        ins.run([gpkgGeometry(f.geometry!), f.id == null ? null : String(f.id), ...cols.map((c) => cell(f.properties?.[c.key]))]);
      }
      ins.free();
      db.run(`INSERT INTO gpkg_contents (table_name, data_type, identifier, description, last_change, min_x, min_y, max_x, max_y, srs_id)
        VALUES (?, 'features', ?, ?, ?, ?, ?, ?, ?, 4326)`, [table, layer.title, layer.description, now, env[0], env[2], env[1], env[3]]);
      db.run(`INSERT INTO gpkg_geometry_columns VALUES (?, 'geom', ?, 4326, 0, 0)`, [table, geomType]);
    }
    if (info.length) {
      db.run(`CREATE TABLE roadmeasure_info (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, chave TEXT NOT NULL, valor TEXT)`);
      const ins = db.prepare('INSERT INTO roadmeasure_info (chave, valor) VALUES (?, ?)');
      for (const [k, v] of info) ins.run([k, v]);
      ins.free();
      db.run(`INSERT INTO gpkg_contents (table_name, data_type, identifier, description, last_change) VALUES ('roadmeasure_info', 'attributes', 'Informação do ficheiro', 'Proveniência: projeto, autor, data, versão, filtros e avisos', ?)`, [now]);
    }
    return db.export();
  } finally {
    db.close();
  }
}

// —— camadas do RoadMeasure ——

const PK_SOURCE: Record<string, string> = { calculado: 'estimado', manual: 'indicado' };

export function elementFeatures(list: ElementRow[], surveyNames: Map<string, string> = new Map()): Feature[] {
  return list
    .filter((e) => !e.archivedAt && e.coords.length)
    .map((e) => ({
      type: 'Feature',
      id: e.id,
      geometry: e.geomKind === 'linha' ? { type: 'LineString', coordinates: e.coords } : { type: 'Point', coordinates: e.coords[0] },
      properties: {
        categoria: e.category,
        tipo: e.type,
        geometria: e.geomKind,
        estado: e.state,
        estrada: e.road || null,
        sentido: e.sentido,
        pk_inicio: e.pk != null ? formatPk(e.pk) : null,
        pk_fim: e.pkEnd != null ? formatPk(e.pkEnd) : null,
        pk_inicio_m: e.pk,
        pk_fim_m: e.pkEnd,
        pk_proveniencia: e.pkSource ? (PK_SOURCE[e.pkSource] ?? e.pkSource) : null,
        pk_qualidade: e.pkQuality,
        precisao_declarada_m: e.accuracy,
        origem_posicao: e.origin,
        observacoes: e.notes,
        levantamento: surveyNames.get(e.projectId) ?? e.projectId,
        tambem_em: e.surveys.map((s) => surveyNames.get(s) ?? s).join('; ') || null,
        autor: e.createdBy,
        alterado_por: e.updatedBy,
        criado: e.createdAt,
        alterado: e.updatedAt,
        revisao: e.rev,
      },
    }));
}

export function photoFeatures(list: PhotoRow[], outside: (p: PhotoRow) => string | null = () => null): Feature[] {
  return list
    .filter((p) => !p.deletedAt && p.position)
    .map((p) => ({
      type: 'Feature',
      id: p.id,
      geometry: { type: 'Point', coordinates: [p.position!.lon, p.position!.lat] },
      properties: {
        ficheiro: p.fileName,
        tirada: p.takenAt,
        origem_posicao: p.position!.source,
        precisao_declarada_m: p.position!.accuracy,
        estrada_estimada: p.place?.road || null,
        pk_estimado: p.place?.pk != null ? formatPk(p.place.pk) : null,
        pk_estimado_m: p.place?.pk ?? null,
        sentido: p.place?.sentido ?? null,
        medicao: p.measurementId,
        elemento: p.elementId ?? null,
        nota: p.note,
        autor: p.createdBy,
        sha256_original: p.sha256,
        recebida_de_colega: !!p.received,
        fora_da_selecao: outside(p),
      },
    }));
}

export interface ReportGpkgInput {
  measurements: Measurement[];
  elements?: ElementRow[];
  photos?: PhotoRow[];
  photoOutside?: (p: PhotoRow) => string | null;
  surveyNames?: Map<string, string>;
  info: [string, string][];
}

export const PK_NOTICE = 'Os PK calculados pelo RoadMeasure são ESTIMADOS (motor próprio, a partir de referências e marcos), não são valores oficiais. "indicado" = escrito pelo utilizador.';

export function reportLayers(i: ReportGpkgInput): GpkgOutLayer[] {
  const layers: GpkgOutLayer[] = [
    { table: 'medicoes', title: 'Medições', description: `Medições (WGS84). Comprimentos e áreas geodésicos. ${PK_NOTICE}`, features: measurementsToGeoJSON(i.measurements).features },
  ];
  if (i.elements) layers.push({ table: 'elementos', title: 'Inventário de elementos', description: `Elementos não arquivados. ${PK_NOTICE}`, features: elementFeatures(i.elements, i.surveyNames) });
  if (i.photos) layers.push({ table: 'fotografias', title: 'Fotografias', description: 'Posição declarada das fotografias (sem a imagem; o original fica no aparelho, com SHA-256). Estrada e PK estimados.', features: photoFeatures(i.photos, i.photoOutside) });
  return layers;
}

/** Contagens por camada (para a mensagem final). */
export function layerCounts(layers: GpkgOutLayer[]): string {
  return layers.map((l) => `${l.features.filter((f) => f.geometry).length} ${l.title.toLowerCase()}`).join(', ');
}
