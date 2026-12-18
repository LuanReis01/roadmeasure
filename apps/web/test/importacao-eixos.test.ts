/** Leitura de ficheiros com eixos e PK e regras da importação. Dados FICTÍCIOS. */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { deflateRawSync } from 'node:zlib';
import type { SqlJsStatic } from 'sql.js';
import { SegmentIndex, detectFields, extractPkData, geodesicDestination, geodesicDistance, lonLatToPtTm06, type LonLat } from '@roadmeasure/geo';
import { loadSql } from '../src/features/arcgis/gpkg';
import { parseDxf } from '../src/features/pk/dxf';
import { readImportFile, withOptions, type FeatureSource } from '../src/features/pk/fileImport';
import { compareVersions, isOutdated, parseRoadList, planImport, rankCrs, roadFieldByValues, sha256 } from '../src/features/pk/importPlan';
import type { PkDataset } from '../src/features/pk/db';
import type { RrnProps } from '../src/features/pk/rrnData';

const wasm = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm');
const start: LonLat = [-8.4, 40.2];
const at = (m: number) => geodesicDestination(start, 90, m);
const line = [at(0), at(500), at(1000)];
const tm = line.map((p) => lonLatToPtTm06(p));
const file = (name: string, content: BlobPart) => new File([content], name);
const read = async (name: string, content: BlobPart) => (await readImportFile(file(name, content))) as FeatureSource;
const coords = (s: FeatureSource, i = 0) => (s.features[i].geometry as { coordinates: LonLat[] }).coordinates;

describe('GeoJSON', () => {
  const fc = (c: unknown, crs?: string) =>
    JSON.stringify({ type: 'FeatureCollection', ...(crs ? { crs: { type: 'name', properties: { name: crs } } } : {}), features: [{ type: 'Feature', properties: { estrada: 'A9' }, geometry: { type: 'LineString', coordinates: c } }] });

  it('WGS84 sem "crs": fica declarado pela norma', async () => {
    const s = await read('a.geojson', fc(line));
    expect(s).toMatchObject({ epsg: 4326, crsDeclared: true });
    expect(coords(s)).toEqual(line);
  });

  it('PT-TM06 declarado: convertido, e as coordenadas do ficheiro mantêm-se em raw', async () => {
    const s = await read('a.geojson', fc(tm, 'urn:ogc:def:crs:EPSG::3763'));
    expect(s).toMatchObject({ epsg: 3763, crsDeclared: true });
    expect(geodesicDistance(coords(s)[1], line[1])).toBeLessThan(0.001);
    expect((s.raw[0].feature.geometry as { coordinates: unknown }).coordinates).toEqual(tm);
  });

  it('metros sem "crs": não assume; sugere e pede confirmação', async () => {
    const s = await read('a.geojson', fc(tm));
    expect(s.crsDeclared).toBe(false);
    expect(s.warnings[0]).toMatch(/Confirme o sistema/);
    const other = withOptions(s, { epsg: 27493 });
    expect(geodesicDistance(coords(other)[0], line[0])).toBeGreaterThan(0.5); // outro sistema, outro sítio
  });

  it('sistema desconhecido é recusado com o código', async () => {
    await expect(read('a.geojson', fc(tm, 'EPSG:3035'))).rejects.toThrow(/EPSG:3035/);
  });
});

describe('GeoPackage com valores M', () => {
  /** LINESTRING M (ISO 2002) com envelope vazio. */
  const blobM = (srs: number, pts: number[][]) => {
    const v = new DataView(new ArrayBuffer(8 + 9 + pts.length * 24));
    v.setUint16(0, 0x4750);
    v.setUint8(3, 1);
    v.setInt32(4, srs, true);
    v.setUint8(8, 1);
    v.setUint32(9, 2002, true);
    v.setUint32(13, pts.length, true);
    pts.forEach((p, i) => p.forEach((c, j) => v.setFloat64(17 + i * 24 + j * 8, c, true)));
    return new Uint8Array(v.buffer);
  };
  const gpkg = (SQL: SqlJsStatic, pts: number[][]) => {
    const db = new SQL.Database();
    db.run(`CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT, srs_id INTEGER PRIMARY KEY, organization TEXT, organization_coordsys_id INTEGER, definition TEXT, description TEXT);
      CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT, identifier TEXT, srs_id INTEGER);
      CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER, z INTEGER, m INTEGER);
      CREATE TABLE eixos (fid INTEGER PRIMARY KEY, geom BLOB, estrada TEXT, sentido TEXT);
      INSERT INTO gpkg_spatial_ref_sys VALUES ('x',3763,'EPSG',3763,'undefined','');
      INSERT INTO gpkg_contents VALUES ('eixos','features','eixos',3763);
      INSERT INTO gpkg_geometry_columns VALUES ('eixos','geom','LINESTRING',3763,0,1);`);
    db.run('INSERT INTO eixos (geom, estrada, sentido) VALUES (?,?,?)', [blobM(3763, pts), 'A9', 'Crescente']);
    return db.export();
  };

  it('lê o PK dos vértices e parte o eixo onde há uma equação de PK', async () => {
    const SQL = await loadSql(wasm);
    const far = lonLatToPtTm06(at(1500));
    const bytes = gpkg(SQL, [[...tm[0], 10], [...tm[1], 10.5], [...tm[2], 11], [...far, 14]]);
    const s = (await readImportFile(file('p.gpkg', bytes.slice()), { loadSql: async () => SQL })) as FeatureSource;
    expect(s).toMatchObject({ format: 'GeoPackage', epsg: 3763, crsDeclared: true, hasM: true });
    const r = extractPkData(s.features, { mapping: detectFields(s.fields), pkUnit: 'km', useM: true, plainAxes: true });
    expect(r.axes).toHaveLength(1); // o salto de 11+000 para 14+000 em 500 m não é interpolado
    expect(r.axes[0]).toMatchObject({ road: 'A9', pkStart: 10000, pkEnd: 11000, direction: 'Crescente', calib: [[0, 10000], [1, 10500], [2, 11000]] });
  });
});

describe('DXF', () => {
  const dxf = (...ents: (string | number)[][]) => ['0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\r\n');
  it('linhas, polilinhas, textos com PK e camadas; o que não se lê é contado', () => {
    const r = parseDxf(
      dxf(
        [0, 'LWPOLYLINE', 8, 'EIXO_A9', 90, 3, 70, 0, 10, 0, 20, 0, 10, 100, 20, 0, 10, 200, 20, 50],
        [0, 'LINE', 8, 'EIXO_A9', 10, 1, 20, 2, 11, 3, 21, 4],
        [0, 'TEXT', 8, 'PK', 10, 5, 20, 6, 40, 2, 1, '10+450'],
        [0, 'MTEXT', 8, 'PK', 10, 7, 20, 8, 1, '{\\fArial|b0;10+500}'],
        [0, 'SPLINE', 8, 'X', 70, 8],
      ),
    );
    expect(r.features.map((f) => f.properties!.entidade)).toEqual(['LWPOLYLINE', 'LINE', 'TEXT', 'MTEXT']);
    expect(r.features[2].properties).toMatchObject({ layer: 'PK', texto: '10+450' });
    expect(r.features[3].properties!.texto).toBe('10+500');
    expect(r.skipped).toEqual({ SPLINE: 1 });
  });

  it('arcos: meia volta com bulge 1 tem o comprimento de um semicírculo', () => {
    const r = parseDxf(dxf([0, 'LWPOLYLINE', 8, '0', 70, 0, 10, 0, 20, 0, 42, 1, 10, 100, 20, 0], [0, 'ARC', 8, '0', 10, 0, 20, 0, 40, 50, 50, 270, 51, 90]));
    const len = (c: number[][]) => c.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - c[i][0], p[1] - c[i][1]), 0);
    const [poly, arc] = r.features.map((f) => (f.geometry as { coordinates: number[][] }).coordinates);
    expect(len(poly)).toBeCloseTo(Math.PI * 50, 0);
    expect(Math.min(...poly.map((p) => p[1]))).toBeCloseTo(-50, 0); // bulge positivo: anti-horário
    expect(len(arc)).toBeCloseTo(Math.PI * 50, 0);
  });

  it('nunca assume o sistema de coordenadas', async () => {
    const s = await read('p.dxf', dxf([0, 'LINE', 8, 'EIXO', 10, tm[0][0], 20, tm[0][1], 11, tm[2][0], 21, tm[2][1]]));
    expect(s.crsDeclared).toBe(false);
    expect(s.warnings[0]).toMatch(/não indica o sistema/);
    await expect(read('p.dxf', 'AutoCAD Binary DXF\r\n')).rejects.toThrow(/ASCII/);
  });

  it('a rede nacional ajuda a distinguir os sistemas possíveis', async () => {
    const road = new SegmentIndex<RrnProps>([{ coords: line, props: { ref: 'A9' } as RrnProps }], 0.01);
    const s = await read('p.dxf', dxf(...[0, 1].map((i) => [0, 'LINE', 8, 'EIXO', 10, tm[i][0], 20, tm[i][1], 11, tm[i + 1][0], 21, tm[i + 1][1]])));
    const r = rankCrs(s, road);
    expect(r.map((x) => x.crs.epsg)).toContain(27493);
    expect(r.find((x) => x.crs.epsg === 3763)!.near).toBe(1);
  });
});

describe('Shapefile', () => {
  /** .shp com uma polilinha e .dbf com um campo de texto. */
  const shp = (pts: number[][]) => {
    const content = 4 + 32 + 4 + 4 + 4 + pts.length * 16;
    const v = new DataView(new ArrayBuffer(100 + 8 + content));
    v.setInt32(0, 9994);
    v.setInt32(24, v.byteLength / 2);
    v.setInt32(28, 1000, true);
    v.setInt32(32, 3, true);
    v.setInt32(100, 1);
    v.setInt32(104, content / 2);
    v.setInt32(108, 3, true);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((c, i) => {
      v.setFloat64(112 + i * 8, c, true);
      v.setFloat64(36 + i * 8, c, true);
    });
    v.setInt32(144, 1, true);
    v.setInt32(148, pts.length, true);
    v.setInt32(152, 0, true);
    pts.forEach((p, i) => p.forEach((c, j) => v.setFloat64(156 + i * 16 + j * 8, c, true)));
    return new Uint8Array(v.buffer);
  };
  const dbf = (field: string, value: string) => {
    const b = new Uint8Array(32 + 32 + 1 + 11 + 1).fill(0);
    const v = new DataView(b.buffer);
    b[0] = 3;
    v.setUint32(4, 1, true);
    v.setUint16(8, 65, true);
    v.setUint16(10, 11, true);
    b.set(new TextEncoder().encode(field), 32);
    b[43] = 67; // 'C'
    b[48] = 10;
    b[64] = 13;
    b.fill(32, 65, 76);
    b.set(new TextEncoder().encode(value), 66);
    b[76] = 26;
    return b;
  };
  const zip = (files: Record<string, Uint8Array>) => {
    const parts: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let off = 0;
    for (const [name, data] of Object.entries(files)) {
      const n = new TextEncoder().encode(name);
      const z = new Uint8Array(deflateRawSync(data));
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true);
      h.setUint16(8, 8, true);
      h.setUint32(18, z.length, true);
      h.setUint32(22, data.length, true);
      h.setUint16(26, n.length, true);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(10, 8, true);
      c.setUint32(20, z.length, true);
      c.setUint32(24, data.length, true);
      c.setUint16(28, n.length, true);
      c.setUint32(42, off, true);
      parts.push(new Uint8Array(h.buffer), n, z);
      central.push(new Uint8Array(c.buffer), n);
      off += 30 + n.length + z.length;
    }
    const size = central.reduce((s, x) => s + x.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(10, Object.keys(files).length, true);
    e.setUint32(12, size, true);
    e.setUint32(16, off, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)] as BlobPart[]);
  };
  const enc = (s: string) => new TextEncoder().encode(s);

  it('com .prj: sistema lido do ficheiro', async () => {
    const s = await read('a.zip', zip({ 'eixos/a9.shp': shp(tm), 'eixos/a9.dbf': dbf('ESTRADA', 'A9'), 'eixos/a9.prj': enc('PROJCS["ETRS_1989_Portugal_TM06",GEOGCS["GCS_ETRS_1989"]]') }));
    expect(s).toMatchObject({ epsg: 3763, crsDeclared: true });
    expect(s.features[0].properties).toMatchObject({ ESTRADA: 'A9' });
    expect(geodesicDistance(coords(s)[2], line[2])).toBeLessThan(0.001);
  });

  it('sem .prj: pede a confirmação do sistema', async () => {
    const s = await read('a.zip', zip({ 'a9.shp': shp(tm), 'a9.dbf': dbf('ESTRADA', 'A9') }));
    expect(s.crsDeclared).toBe(false);
    expect(s.warnings[0]).toMatch(/\.prj/);
  });

  it('ZIP danificado ou sem .shp: erro claro', async () => {
    await expect(read('a.zip', 'nada')).rejects.toThrow(/ZIP válido/);
    await expect(read('a.zip', zip({ 'x.txt': enc('x') }))).rejects.toThrow(/\.shp/);
  });
});

describe('regras da importação', () => {
  const axis = (road: string, from: number, pk: [number, number] | null) => ({ road, pkStart: pk?.[0] ?? null, pkEnd: pk?.[1] ?? null, coords: [at(from), at(from + 500)] });
  const ds = (o: Partial<PkDataset>) => ({ id: 'd1', name: 'Antigo', enabled: true, markerCount: 0, axisCount: 2, importedAt: '2026-12-01', ...o }) as PkDataset;

  it('repetidos, conflitos, existentes e filtros', () => {
    const a = axis('A9', 0, [0, 500]);
    const input = { axes: [a, { ...a }, { ...a, pkEnd: 600 }, axis('EN1', 2000, null)], markers: [{ road: 'A9', pk: 0, lonLat: at(0), attrs: {} }] };
    const p = planImport(input, { datasets: [ds({})], storedAxes: [{ id: 1, datasetId: 'd1', ...a }] });
    expect(p).toMatchObject({ repeated: 1, conflicting: 1, existing: [{ dataset: 'Antigo', count: 1 }] });
    expect(p.roads.map((r) => [r.road, r.axes, r.axesWithPk])).toEqual([['A9', 2, 2], ['EN1', 1, 0]]);
    expect(planImport(input, { roads: parseRoadList('en 1, A25') }).axes.map((x) => x.road)).toEqual(['EN1']);
    const z = at(2100);
    expect(planImport(input, { zone: [z[0], z[1] - 0.01, z[0] + 0.001, z[1] + 0.01] }).axes.map((x) => x.road)).toEqual(['EN1']);
  });

  it('versões: diz o que muda', () => {
    expect(compareVersions({ markerCount: 10, axisCount: 2, lengthM: 1000, roads: ['A9', 'EN1'] }, { markerCount: 12, axisCount: 2, lengthM: 1000, roads: ['A9', 'A25'] })).toEqual([
      'Marcos: 10 → 12',
      'Estradas novas: A25',
      'Estradas que deixam de existir: EN1',
    ]);
  });

  it('desatualizado pela data dos dados, não pela da importação', () => {
    const now = Date.parse('2026-12-18');
    expect(isOutdated({ sourceDate: '2024-01-01', importedAt: '2026-12-18' }, now)).toBe(true);
    expect(isOutdated({ sourceDate: null, importedAt: '2026-12-01' }, now)).toBe(false);
  });

  it('campo da estrada reconhecido pelos valores, não pelo nome', () => {
    const fs = ['ER101', 'ER 120', 'VE4'].map((v) => ({ type: 'Feature' as const, geometry: null, properties: { classe: v, obs: 'x' } }));
    expect(roadFieldByValues(fs, ['obs', 'classe'])).toBe('classe');
    expect(roadFieldByValues(fs, ['obs'])).toBeUndefined();
  });

  it('impressão digital do ficheiro', async () => {
    expect(await sha256(new Blob(['abc']))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
