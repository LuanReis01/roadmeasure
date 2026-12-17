/**
 * Exportação GeoPackage (OGC 1.3) gerada no aparelho com sql.js: estrutura gpkg_*, geometrias
 * (cabeçalho GP + WKB), leitura de volta, integridade SQLite e proveniência. Dados FICTÍCIOS.
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import type { LonLat } from '@roadmeasure/geo';
import type { ElementRow, Measurement, PhotoRow } from '../src/features/measure/db';
import { loadSql, parseGpkgGeometry, readGeoPackage } from '../src/features/arcgis/gpkg';
import { PK_NOTICE, gpkgGeometry, reportLayers, sqlName, writeGeoPackage } from '../src/features/report/gpkgExport';

const require = createRequire(import.meta.url);
const wasm = require.resolve('sql.js/dist/sql-wasm.wasm');

let seq = 0;
const L: LonLat[] = [
  [-8.43, 40.2],
  [-8.42, 40.2],
];
const mk = (p: Partial<Measurement>): Measurement => ({
  id: `m${++seq}`,
  name: `Medição ${seq}`,
  kind: 'linha',
  coords: L,
  origin: 'pk',
  width: null,
  multiplier: 1,
  notes: '',
  road: 'EN1',
  pkStart: null,
  pkEnd: null,
  pkQuality: 'oficial',
  pkSource: null,
  gpsAccuracy: null,
  createdAt: '2026-12-10T09:00:00Z',
  updatedAt: '2026-12-10T09:00:00Z',
  projectId: 'p1',
  rev: 1,
  deviceId: 'd',
  createdBy: 'ana',
  updatedBy: 'ana',
  deletedAt: null,
  calcVersion: 1,
  breaks: null,
  trackId: null,
  ...p,
});
const el = (p: Partial<ElementRow>): ElementRow => ({
  id: `e${++seq}`,
  projectId: 'p1',
  category: 'Sinalização vertical',
  type: 'Sinal de perigo',
  geomKind: 'ponto',
  coords: [L[0]],
  road: 'EN1',
  sentido: null,
  pk: null,
  pkEnd: null,
  pkSource: 'calculado',
  pkQuality: 'oficial',
  state: 'bom',
  notes: '',
  accuracy: 4,
  origin: 'gps',
  surveys: [],
  createdAt: '2026-12-10T09:00:00Z',
  updatedAt: '2026-12-10T09:00:00Z',
  createdBy: 'ana',
  updatedBy: 'ana',
  deviceId: 'd',
  rev: 1,
  archivedAt: null,
  ...p,
});
const ph = (p: Partial<PhotoRow>): PhotoRow => ({
  id: `f${++seq}`,
  projectId: 'p1',
  takenAt: '2026-12-10T10:00:00',
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z',
  createdBy: 'ana',
  deviceId: 'd',
  source: 'camara',
  fileName: `IMG_${seq}.jpg`,
  mime: 'image/jpeg',
  size: 1000,
  sha256: 'a'.repeat(64),
  width: 100,
  height: 80,
  position: { lon: -8.43, lat: 40.2, accuracy: 5, source: 'gps', at: '2026-12-10T10:00:00Z' },
  place: { road: 'EN1', pk: 12100, sentido: 'crescente', quality: 'oficial' },
  measurementId: null,
  elementId: null,
  refId: null,
  trackId: null,
  note: '',
  deletedAt: null,
  ...p,
});

const MS = [
  mk({ id: 'a', name: 'Guia A', pkStart: 12000, pkEnd: 12500 }),
  mk({ id: 'area', name: 'Zebrado', kind: 'area', coords: [[-8.43, 40.2], [-8.42, 40.2], [-8.42, 40.21]] }),
  mk({ id: 't', name: 'Percurso', kind: 'percurso', origin: 'gps', gpsAccuracy: 18, breaks: [1], coords: [[-8.43, 40.2], [-8.429, 40.2], [-8.428, 40.2], [-8.427, 40.2]] }),
  mk({ id: 'pts', name: 'Pinos', kind: 'pontos', coords: [[-8.41, 40.19], [-8.4, 40.22]] }),
];
const ES = [
  el({ id: 'e1', pk: 12100, state: 'mau', surveys: ['p2'] }),
  el({ id: 'e2', category: 'Marcas rodoviárias', type: 'Linha contínua', geomKind: 'linha', coords: L, pk: 15000, pkEnd: 15200, pkSource: 'manual' }),
  el({ id: 'arq', archivedAt: '2026-12-11T00:00:00Z' }),
];
const PS = [ph({ id: 'f1', received: true }), ph({ id: 'semPos', position: null })];
const info: [string, string][] = [['projeto', 'Teste'], ['aviso_pk', PK_NOTICE]];

const build = async () => {
  const SQL = await loadSql(wasm);
  const layers = reportLayers({ measurements: MS, elements: ES, photos: PS, surveyNames: new Map([['p1', 'Lev. 1'], ['p2', 'Lev. 2']]), photoOutside: (p) => (p.id === 'f1' ? 'noutra estrada' : null), info });
  return { SQL, bytes: writeGeoPackage(SQL, layers, info) };
};
const all = (db: { exec: (s: string) => { columns: string[]; values: unknown[][] }[] }, sql: string) => {
  const [r] = db.exec(sql);
  return r ? r.values.map((v) => Object.fromEntries(r.columns.map((c, i) => [c, v[i]]))) : [];
};

describe('GeoPackage (exportação)', () => {
  it('estrutura OGC: application_id, versão, SRS, conteúdos, colunas de geometria, integridade', async () => {
    const { SQL, bytes } = await build();
    expect(String.fromCharCode(...bytes.slice(0, 15))).toBe('SQLite format 3');
    const db = new SQL.Database(bytes);
    try {
      expect(all(db, 'PRAGMA application_id')[0].application_id).toBe(0x47504b47);
      expect(all(db, 'PRAGMA user_version')[0].user_version).toBe(10300);
      expect(all(db, 'PRAGMA integrity_check')[0].integrity_check).toBe('ok');
      expect(all(db, 'PRAGMA foreign_key_check')).toEqual([]);
      expect(all(db, 'SELECT srs_id, organization, organization_coordsys_id FROM gpkg_spatial_ref_sys ORDER BY srs_id').map((r) => r.srs_id)).toEqual([-1, 0, 4326]);
      const c = all(db, 'SELECT * FROM gpkg_contents ORDER BY table_name');
      expect(c.map((r) => [r.table_name, r.data_type])).toEqual([['elementos', 'features'], ['fotografias', 'features'], ['medicoes', 'features'], ['roadmeasure_info', 'attributes']]);
      const med = c.find((r) => r.table_name === 'medicoes')!;
      expect([med.min_x, med.min_y, med.max_x, med.max_y]).toEqual([-8.43, 40.19, -8.4, 40.22]);
      expect(med.description).toMatch(/ESTIMADOS/);
      expect(all(db, 'SELECT table_name, geometry_type_name, srs_id FROM gpkg_geometry_columns ORDER BY table_name')).toEqual([
        { table_name: 'elementos', geometry_type_name: 'GEOMETRY', srs_id: 4326 },
        { table_name: 'fotografias', geometry_type_name: 'POINT', srs_id: 4326 },
        { table_name: 'medicoes', geometry_type_name: 'GEOMETRY', srs_id: 4326 },
      ]);
      expect(all(db, 'SELECT chave, valor FROM roadmeasure_info').map((r) => r.chave)).toEqual(['projeto', 'aviso_pk']);
    } finally {
      db.close();
    }
  });

  it('lido de volta (leitor GeoPackage da aplicação): geometrias e atributos iguais', async () => {
    const { SQL, bytes } = await build();
    const layers = readGeoPackage(SQL, bytes);
    const med = layers.find((l) => l.table === 'medicoes')!;
    expect(med.epsg).toBe(4326);
    const by = (id: string) => med.features.find((f) => (f.properties as Record<string, unknown>).id_roadmeasure === id)!;
    expect(by('a').geometry).toEqual({ type: 'LineString', coordinates: L });
    expect(by('a').properties).toMatchObject({ nome: 'Guia A', pk_inicio: expect.stringContaining('12'), estrada: 'EN1' });
    expect(by('area').geometry).toEqual({ type: 'Polygon', coordinates: [[[-8.43, 40.2], [-8.42, 40.2], [-8.42, 40.21], [-8.43, 40.2]]] });
    expect(by('t').geometry?.type).toBe('MultiLineString');
    expect(by('pts').geometry).toEqual({ type: 'MultiPoint', coordinates: [[-8.41, 40.19], [-8.4, 40.22]] });
    const els = layers.find((l) => l.table === 'elementos')!;
    expect(els.features.map((f) => (f.properties as Record<string, unknown>).id_roadmeasure)).toEqual(['e1', 'e2']); // arquivado fica de fora
    expect(els.features[0].properties).toMatchObject({ pk_proveniencia: 'estimado', estado: 'mau', levantamento: 'Lev. 1', tambem_em: 'Lev. 2' });
    expect(els.features[1].properties).toMatchObject({ pk_proveniencia: 'indicado', pk_fim_m: 15200 });
    expect(els.features[1].geometry?.type).toBe('LineString');
    const fot = layers.find((l) => l.table === 'fotografias')!;
    expect(fot.features).toHaveLength(1); // sem posição não entra (nunca se inventa uma)
    expect(fot.features[0].properties).toMatchObject({ recebida_de_colega: 1, fora_da_selecao: 'noutra estrada', sha256_original: 'a'.repeat(64), pk_estimado_m: 12100 });
  });

  it('cabeçalho GP com o envelope; camadas vazias não são criadas', async () => {
    const blob = gpkgGeometry({ type: 'LineString', coordinates: [[-8.5, 40.1], [-8.2, 40.3]] });
    const v = new DataView(blob.buffer);
    expect([blob[0], blob[1], blob[2], blob[3]]).toEqual([0x47, 0x50, 0, 3]);
    expect(v.getInt32(4, true)).toBe(4326);
    expect([8, 16, 24, 32].map((o) => v.getFloat64(o, true))).toEqual([-8.5, -8.2, 40.1, 40.3]);
    expect(parseGpkgGeometry(blob).geom).toEqual({ type: 'LineString', coordinates: [[-8.5, 40.1], [-8.2, 40.3]] });
    const SQL = await loadSql(wasm);
    const bytes = writeGeoPackage(SQL, reportLayers({ measurements: [], elements: [], info: [] }));
    expect(readGeoPackage(SQL, bytes)).toEqual([]);
    expect(() => gpkgGeometry({ type: 'Point', coordinates: [NaN, 40] })).toThrow(/inválida/);
  });

  it('nomes de colunas seguros (sem acentos nem espaços)', () => {
    expect(sqlName('Área pintada (m²)')).toBe('area_pintada_m');
    expect(sqlName('1.º troço')).toBe('c_1_troco');
  });
});
