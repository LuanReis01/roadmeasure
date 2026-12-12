import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import type { SqlJsStatic } from 'sql.js';
import { lonLatToPtTm06, polylineLength, type FeatureLike, type LonLat } from '@roadmeasure/geo';
import { loadSql, parseGpkgGeometry, readGeoPackage } from '../src/features/arcgis/gpkg';
import { guessRoadField, prepareAxes, toCreateRoutesInput } from '../src/features/arcgis/axisPrep';

const require = createRequire(import.meta.url);
const wasm = require.resolve('sql.js/dist/sql-wasm.wasm');

/** Escreve uma geometria GPKG (cabeçalho com envelope XY + WKB little-endian ISO). */
function gpkgBlob(srsId: number, type: 'LineString' | 'MultiLineStringZ', coords: number[][] | number[][][]): Uint8Array {
  const buf = new ArrayBuffer(4096);
  const v = new DataView(buf);
  let o = 0;
  const u8 = (x: number) => v.setUint8(o++, x);
  const u32 = (x: number) => {
    v.setUint32(o, x, true);
    o += 4;
  };
  const f64 = (x: number) => {
    v.setFloat64(o, x, true);
    o += 8;
  };
  const flat = (type === 'LineString' ? (coords as number[][]) : (coords as number[][][]).flat());
  const xs = flat.map((p) => p[0]);
  const ys = flat.map((p) => p[1]);
  u8(0x47); u8(0x50); u8(0); u8(0b0000_0011); // little-endian, envelope XY (32 bytes)
  v.setInt32(o, srsId, true); o += 4;
  f64(Math.min(...xs)); f64(Math.max(...xs)); f64(Math.min(...ys)); f64(Math.max(...ys));
  if (type === 'LineString') {
    u8(1); u32(2); u32(flat.length);
    for (const p of flat) { f64(p[0]); f64(p[1]); }
  } else {
    u8(1); u32(1005); u32((coords as number[][][]).length);
    for (const line of coords as number[][][]) {
      u8(1); u32(1002); u32(line.length);
      for (const p of line) { f64(p[0]); f64(p[1]); f64(p[2] ?? 0); }
    }
  }
  return new Uint8Array(buf, 0, o).slice();
}

function makeGpkg(SQL: SqlJsStatic, srs: { id: number; org: string; code: number }, rows: { ref: string; blob: Uint8Array }[]): Uint8Array {
  const db = new SQL.Database();
  db.run(`CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT, srs_id INTEGER PRIMARY KEY, organization TEXT, organization_coordsys_id INTEGER, definition TEXT, description TEXT);
          CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT, identifier TEXT, srs_id INTEGER);
          CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER, z INTEGER, m INTEGER);
          CREATE TABLE eixos (fid INTEGER PRIMARY KEY, geom BLOB, ref TEXT);`);
  db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)', ['x', srs.id, srs.org, srs.code, 'undefined', '']);
  db.run("INSERT INTO gpkg_contents VALUES ('eixos','features','eixos',?)", [srs.id]);
  db.run("INSERT INTO gpkg_geometry_columns VALUES ('eixos','geom','LINESTRING',?,0,0)", [srs.id]);
  for (const r of rows) db.run('INSERT INTO eixos (geom, ref) VALUES (?,?)', [r.blob, r.ref]);
  const out = db.export();
  db.close();
  return out;
}

const lineWgs: LonLat[] = [
  [-8.4, 40.0],
  [-8.39, 40.004],
  [-8.38, 40.01],
];

describe('GeoPackage (sql.js + WKB)', () => {
  it('lê PT-TM06 (EPSG:3763) e converte para WGS84 sem perda', async () => {
    const SQL = await loadSql(wasm);
    const tm = lineWgs.map((p) => lonLatToPtTm06(p));
    const bytes = makeGpkg(SQL, { id: 3763, org: 'EPSG', code: 3763 }, [{ ref: 'EN 1', blob: gpkgBlob(3763, 'LineString', tm) }]);
    const [layer] = readGeoPackage(SQL, bytes);
    expect(layer.table).toBe('eixos');
    expect(layer.epsg).toBe(3763);
    const coords = (layer.features[0].geometry as { coordinates: number[][] }).coordinates;
    coords.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(lineWgs[i][0], 8);
      expect(p[1]).toBeCloseTo(lineWgs[i][1], 8);
    });
    expect(layer.features[0].properties).toMatchObject({ ref: 'EN 1' });
  });

  it('lê MultiLineString Z em WGS84 com srs_id não-EPSG mapeado pela organização', async () => {
    const SQL = await loadSql(wasm);
    const z = [lineWgs.map((p) => [...p, 120]), [[-8.38, 40.01, 130], [-8.37, 40.02, 140]]];
    const bytes = makeGpkg(SQL, { id: 99, org: 'epsg', code: 4326 }, [{ ref: 'A25', blob: gpkgBlob(99, 'MultiLineStringZ', z) }]);
    const [layer] = readGeoPackage(SQL, bytes);
    expect(layer.epsg).toBe(4326);
    const g = layer.features[0].geometry as { type: string; coordinates: number[][][] };
    expect(g.type).toBe('MultiLineString');
    expect(g.coordinates[1]).toEqual([[-8.38, 40.01], [-8.37, 40.02]]); // Z descartado
  });

  it('recusa sistemas não suportados e ficheiros que não são GeoPackage', async () => {
    const SQL = await loadSql(wasm);
    const bytes = makeGpkg(SQL, { id: 32629, org: 'EPSG', code: 32629 }, [{ ref: 'X', blob: gpkgBlob(32629, 'LineString', [[500000, 4400000], [500100, 4400100]]) }]);
    expect(() => readGeoPackage(SQL, bytes)).toThrow(/EPSG:32629 não suportado/);
    const plain = new SQL.Database();
    plain.run('CREATE TABLE t (a)');
    const notGpkg = plain.export();
    plain.close();
    expect(() => readGeoPackage(SQL, notGpkg)).toThrow(/não é um GeoPackage/);
    expect(() => parseGpkgGeometry(new Uint8Array([1, 2, 3, 4, 0, 0, 0, 0]))).toThrow(/GP/);
  });
});

describe('Preparação de eixos para os dois motores', () => {
  const feats: FeatureLike[] = [
    { type: 'Feature', properties: { Estrada: 'en 1' }, geometry: { type: 'LineString', coordinates: lineWgs } },
    { type: 'Feature', properties: { Estrada: 'EN1' }, geometry: { type: 'LineString', coordinates: [[-8.38, 40.01], [-8.37, 40.02]] } },
    { type: 'Feature', properties: { Estrada: null }, geometry: { type: 'LineString', coordinates: lineWgs } },
    { type: 'Feature', properties: { Estrada: 'A1' }, geometry: { type: 'Point', coordinates: [-8.4, 40] } },
  ] as unknown as FeatureLike[];

  it('agrupa por estrada normalizada, sem inventar PK', () => {
    expect(guessRoadField(['fid', 'Estrada'])).toBe('Estrada');
    const p = prepareAxes(feats, 'Estrada');
    expect([...p.roadLines.keys()]).toEqual(['EN1']);
    expect(p.skipped).toEqual({ noRoad: 1, notLine: 1 });
    const s = p.summary[0];
    expect(s).toMatchObject({ road: 'EN1', parts: 2, chains: 1, primaryAxes: 1 });
    expect(s.lengthM).toBeCloseTo(polylineLength(lineWgs) + polylineLength([[-8.38, 40.01], [-8.37, 40.02]]), 6);
    const fc = toCreateRoutesInput(p.roadLines);
    expect(fc.features[0].properties).toEqual({ ROUTE_ID: 'EN1' });
    expect(JSON.stringify(fc)).not.toMatch(/pk|PK|measure/);
  });
});
