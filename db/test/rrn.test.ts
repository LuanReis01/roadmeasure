/**
 * Importação da RRN real (scripts/dados/rrn-original.geojson.gz, IP, CC-BY 4.0) para a base central:
 * todas as estradas e troços entram, e o comprimento total no PostGIS coincide com o do motor
 * do RoadMeasure. Repetir a importação não duplica nada.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { polylineLength, type LonLat } from '../../packages/geo/src';
// @ts-expect-error — módulo JavaScript sem tipos
import { rrnToSql, splitParts } from '../../scripts/rrn-to-sql.mjs';
import { asAdmin, asUser, createDb, createUser } from './pg';

type Fc = { features: { properties: { ref?: string }; geometry: { type: string; coordinates: LonLat[][] } }[] };
const fc: Fc = JSON.parse(gunzipSync(readFileSync('scripts/dados/rrn-original.geojson.gz')).toString('utf8'));
let db: PGlite;
let gen: { sql: string; roads: number; axes: number };
let parts: string[];

beforeAll(async () => {
  db = await createDb();
  gen = rrnToSql(fc);
  parts = splitParts(gen);
  await asAdmin(db);
  // como no Supabase: cada parte corrida separadamente, por ordem
  for (const p of parts) await db.exec(p);
}, 300000);

describe('importação da RRN', () => {
  it('todas as estradas e troços com geometria entram na base', async () => {
    const withRef = fc.features.filter((f) => (f.properties.ref ?? '').trim() && f.geometry);
    expect(gen.axes).toBe(withRef.length);
    const r = await db.query<{ roads: number; axes: number }>('select (select count(*)::int from rm.roads) roads, (select count(*)::int from rm.road_axes) axes');
    expect(r.rows[0]).toEqual({ roads: gen.roads, axes: gen.axes });
  });
  it('comprimento total no PostGIS = comprimento calculado pelo RoadMeasure', async () => {
    let ours = 0;
    for (const f of fc.features) {
      if (!(f.properties.ref ?? '').trim()) continue;
      const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates as unknown as LonLat[]] : f.geometry.coordinates;
      for (const p of parts) ours += polylineLength(p);
    }
    const r = await db.query<{ l: number }>('select sum(extensions.ST_Length(geom::extensions.geography)) l from rm.road_axes');
    expect(Math.abs(r.rows[0].l - ours) / ours).toBeLessThan(1e-6);
  });
  it('partes com ≤ 1 MB cada; repetir a importação não duplica', async () => {
    expect(parts.every((p) => p.length <= 1_000_000)).toBe(true);
    await db.exec(gen.sql);
    const r = await db.query<{ n: number }>('select count(*)::int n from rm.road_axes');
    expect(r.rows[0].n).toBe(gen.axes);
  }, 60000); // reimporta a rede inteira: com a bateria completa em paralelo passa dos 5 s
  it('utilizadores autenticados leem; não alteram', async () => {
    await createUser(db, '00000000-0000-4000-8000-0000000000e1', 'Utilizador E (teste)');
    await asUser(db, '00000000-0000-4000-8000-0000000000e1');
    const r = await db.query<{ n: number }>(`select count(*)::int n from rm.road_axes where road_code = 'A25'`);
    expect(r.rows[0].n).toBeGreaterThan(0);
    await expect(db.query(`update rm.roads set classe = 'x' where code = 'A25'`)).rejects.toThrow(/permission denied/);
  });
});
