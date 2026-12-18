/** Marcos OSM em estradas que mudaram de classe com o mesmo número (EN240 → ER240): dados reais. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calibrateReferences, type LonLat } from '@roadmeasure/geo';
import { OSM_CALIB_OPTS, osmToRefs, type OsmPkData } from '../src/features/pk/osmPk';
import { roadLinesOf, type RrnFeature } from '../src/features/pk/roadLines';
import { usePkStore } from '../src/features/pk/pkStore';
import { searchPk } from '../src/features/search/searchService';
// @ts-expect-error script Node em JavaScript (sem tipos)
import { ipRoadName } from '../../../scripts/build-osm-pk.mjs';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
const line = (lat: number): LonLat[][] => [[[-8, lat], [-7.9, lat]]];

describe('nome da estrada do marco', { timeout: 60_000 }, () => {
  it('só muda para a estrada da IP com o mesmo número que passa no marco', () => {
    const p: LonLat = [-7.95, 40.0001]; // a 11 m da linha de latitude 40
    expect(ipRoadName(new Map([['ER240', line(40)]]), 'EN240', p)).toBe('ER240');
    expect(ipRoadName(new Map([['EN237', line(40)]]), 'EM237', p)).toBe('EN237');
    expect(ipRoadName(new Map([['ER1-14', line(40)]]), 'EN1-14', p)).toBe('ER1-14');
    // outro número, ou longe: fica o nome do OSM
    expect(ipRoadName(new Map([['IC2', line(40)], ['ER24', line(40)]]), 'EN240', p)).toBe('EN240');
    expect(ipRoadName(new Map([['ER240', line(40.001)]]), 'EN240', p)).toBe('EN240');
    // a estrada com o próprio nome passa lá: nunca muda
    expect(ipRoadName(new Map([['EN240', line(40)], ['ER240', line(40.0001)]]), 'EN240', p)).toBe('EN240');
    expect(ipRoadName(new Map([['IC25', line(40)]]), 'A25', p)).toBe('A25');
  });

  it('com a rede real, os marcos renomeados guardam o nome do OSM e a distância bate com os PK', () => {
    const osm = read('osm-pk.json') as OsmPkData;
    const renamed = osm.markers.filter((m) => m[5]);
    expect(renamed.length).toBeGreaterThan(150);
    for (const m of renamed) expect(m[2].slice(2)).toBe(m[5]!.slice(2));
    const ids = new Set(renamed.map((m) => `osm:${m[4]}`));
    const c = calibrateReferences(roadLinesOf((read('rrn.geojson') as { features: RrnFeature[] }).features), osmToRefs(osm), OSM_CALIB_OPTS);
    expect([...c.used].filter((id) => ids.has(id)).length).toBeGreaterThan(150);
    const segs = c.segments.filter((s) => !s.broken && ids.has(s.fromRef) && ids.has(s.toRef));
    expect(segs.filter((s) => Math.abs(s.ratio - 1) <= 0.08).length / segs.length).toBeGreaterThan(0.85);
    console.info(`usados ${c.used.size}, km ${Math.round(c.coverage.reduce((s, x) => s + x.calibrated, 0) / 1000)}, estradas ${c.coverage.filter((x) => x.used).length}`);
  });
});

describe('pesquisa de PK pela placa', () => {
  const at = { point: [-7.95, 40] as LonLat, result: { quality: 'nao-oficial', sourceName: 'teste' } };
  const engine = (has: string[]) => ({ findPk: (r: string) => (has.includes(r) ? at : null), routes: [] });
  it('a EN240 encontra a ER240 e diz porquê; a própria estrada tem prioridade', async () => {
    usePkStore.setState({ engine: engine(['ER240']) as never });
    const r = await searchPk('EN240', 12_000);
    expect(r.label).toMatch(/^ER240 — PK 12\+000/);
    expect(r.sublabel).toContain('a EN240 chama-se aqui ER240');
    usePkStore.setState({ engine: engine(['EN240', 'ER240']) as never });
    expect((await searchPk('EN240', 12_000)).label).toMatch(/^EN240 /);
    usePkStore.setState({ engine: engine(['ER24', 'IC240']) as never });
    await expect(searchPk('EN240', 12_000)).rejects.toThrow('Sem dados de PK para a EN240');
  });
});
