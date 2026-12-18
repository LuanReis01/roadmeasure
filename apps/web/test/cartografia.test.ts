import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// @ts-expect-error script sem tipos
import { keepHighway, recentRoads, snapshotDate as scriptSnapshot, unescapeOpl } from '../../../scripts/osm-recente.mjs';
import { LOCAL_NAME, PLANET_URL, RECENT_SOURCE, checkCartography, isRecentDoc, loadRecent, preferLocalNames, setRecentVisible, snapshotDate, tileVersion, useCartoStore } from '../src/map/cartography';
import { loadSw } from './sw-env';
import { isMapIndex, mapTile, routeOf } from '../src/pwa/swLogic';

const V1 = '20261207_190000_pt';
const V2 = '20261214_190122_pt';
const tiles = (v: string) => [`https://tiles.openfreemap.org/planet/${v}/{z}/{x}/{y}.pbf`];
const doc = {
  type: 'FeatureCollection',
  metadata: { osmTimestamp: '2026-12-17T21:20:51.000Z', baseVersion: V2, since: '2026-12-06T00:00:00Z', generatedAt: '2026-12-18T04:50:00Z', counts: { vias: 500000, novas: 2, alteradas: 3 } },
  features: [],
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe('versão e data dos dados do mapa', () => {
  it('lê a versão e calcula a data dos dados OSM (segunda-feira anterior já publicada)', () => {
    expect(tileVersion(tiles(V2))).toBe(V2);
    expect(tileVersion(['https://outro/1.pbf'])).toBeNull();
    expect(snapshotDate(V2)).toBe('2026-12-07'); // compilado na segunda 14, com a cópia de 7
    expect(snapshotDate('20260524_080000_pt')).toBe('2026-05-18'); // domingo: a segunda da mesma semana
    expect(snapshotDate('x')).toBeNull();
  });
  it('a aplicação e o script diário usam a mesma data', () => {
    for (let d = 1; d <= 31; d++) {
      const v = `202612${String(d).padStart(2, '0')}_080000_pt`;
      expect(scriptSnapshot(v)).toBe(snapshotDate(v));
    }
  });
});

describe('service worker: o índice do mapa não fica preso numa versão antiga', () => {
  it('distingue índice, mosaico e restantes ficheiros', () => {
    expect(isMapIndex(PLANET_URL)).toBe(true);
    expect(isMapIndex('https://tiles.openfreemap.org/styles/liberty')).toBe(true);
    expect(isMapIndex('https://tiles.openfreemap.org/sprites/ofm_f384/ofm.json')).toBe(false);
    const a = mapTile(tiles(V1)[0].replace('{z}/{x}/{y}', '14/7780/6271'));
    const b = mapTile(tiles(V2)[0].replace('{z}/{x}/{y}', '14/7780/6271'));
    expect(a).toEqual({ version: V1, key: '14/7780/6271' });
    expect(b!.key).toBe(a!.key); // sem rede, a versão anterior serve para o mesmo sítio
    expect(mapTile(PLANET_URL)).toBeNull();
  });
  it('executado: índice da rede; sem rede usa o guardado e o mosaico da versão anterior', async () => {
    const tile = (v: string) => tiles(v)[0].replace('{z}/{x}/{y}', '14/7780/6271');
    const sw = await loadSw();
    const net = vi.fn(async (r: Request) => new Response(r.url === PLANET_URL ? V1 : 'mosaico-v1'));
    vi.stubGlobal('fetch', net);
    expect(await (await sw.get(PLANET_URL))!.text()).toBe(V1);
    expect(await (await sw.get(tile(V1)))!.text()).toBe('mosaico-v1');
    net.mockImplementation(async () => new Response(V2));
    expect(await (await sw.get(PLANET_URL))!.text()).toBe(V2); // há cópia guardada, mas a rede manda
    net.mockClear();
    expect(await (await sw.get(tile(V1)))!.text()).toBe('mosaico-v1');
    expect(net).not.toHaveBeenCalled(); // uma versão nunca muda: não se pede de novo
    net.mockImplementation(async () => Promise.reject(new TypeError('sem rede')));
    expect(await (await sw.get(PLANET_URL))!.text()).toBe(V2);
    expect(await (await sw.get(tile(V2)))!.text()).toBe('mosaico-v1'); // ainda não vista na versão nova
    await expect(sw.get(tile(V2).replace('6271', '1'))).rejects.toThrow('sem rede');
    vi.unstubAllGlobals();
  });
  it('o ficheiro das alterações recentes não é tratado pelo service worker', () => {
    expect(routeOf(new URL('https://luanreis01.github.io/roadmeasure/mapa/recentes.json'), 'https://roadmeasure.engluanreis.workers.dev', 'GET', new Set())).toBe('network');
  });
});

describe('alterações recentes: leitura do extrato OSM (formato OPL)', () => {
  async function* opl(...l: string[]) {
    yield* l;
  }
  const node = (id: number, x: number, y: number, v = 1, t = '2020-01-01T00:00:00Z') => `n${id} v${v} dV c0 t${t} i0 u T x${x} y${y}`;
  const way = (id: number, v: number, t: string, tags: string, refs: string) => `w${id} v${v} dV c0 t${t} i0 u T${tags} N${refs}`;
  const SINCE = '2026-12-06T00:00:00Z';

  it('nova, alterada e nó deslocado entram; antiga não', async () => {
    const r = await recentRoads(
      opl(
        node(1, -9.1, 38.7), node(2, -9.101, 38.701), node(3, -9.102, 38.702, 4, '2026-12-10T10:00:00Z'), node(4, -9.103, 38.703),
        way(10, 1, '2026-12-10T00:00:00Z', 'highway=residential,name=Rua%20%Nova%2c%%20%n.%ba%%20%1', 'n1,n2'),
        way(11, 7, '2026-12-11T00:00:00Z', 'highway=primary,ref=EN%20%10', 'n2,n4'),
        way(12, 2, '2020-01-01T00:00:00Z', 'highway=tertiary', 'n3,n4'),
        way(13, 2, '2020-01-01T00:00:00Z', 'highway=tertiary', 'n1,n4'),
        way(14, 1, '2026-12-10T00:00:00Z', 'highway=footway', 'n1,n4'),
      ),
      SINCE,
    );
    expect(r.features.map((f: { properties: { id: number; tipo: string } }) => [f.properties.id, f.properties.tipo])).toEqual([[10, 'nova'], [11, 'alterada'], [12, 'alterada']]);
    expect(r.features[0].properties.name).toBe('Rua Nova, n.º 1');
    expect(r.features[1].properties.ref).toBe('EN 10');
    expect(r.features[0].geometry.coordinates).toEqual([[-9.1, 38.7], [-9.101, 38.701]]);
    expect(r.counts).toEqual({ vias: 5, novas: 1, alteradas: 2 });
  });
  it('nós em falta no limite do extrato não partem a geometria; texto escapado é reposto', async () => {
    const r = await recentRoads(opl(node(1, -9, 38), node(2, -9.1, 38.1), way(1, 1, '2026-12-10T00:00:00Z', 'highway=road', 'n1,n99,n2'), way(2, 1, '2026-12-10T00:00:00Z', 'highway=road', 'n1,n98')), SINCE);
    expect(r.features).toHaveLength(1);
    expect(r.features[0].geometry.coordinates).toHaveLength(2);
    expect(unescapeOpl('S%e3%o%20%Jo%e3%o')).toBe('São João');
    expect(keepHighway({ highway: 'service' })).toBe(false);
    expect(keepHighway({ highway: 'service', name: 'Beco' })).toBe(true);
  });
});

describe('atualização com a aplicação aberta', () => {
  let store: Map<string, Response>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('caches', {
      open: async () => ({ put: async (k: string, v: Response) => void store.set(k, v), match: async (k: string) => store.get(k)?.clone() }),
    });
    useCartoStore.setState({ version: null, recent: null, updated: false, checkedAt: null, error: null });
  });
  afterEach(() => vi.unstubAllGlobals());

  const fakeMap = (v: string) => {
    const base = { tiles: tiles(v), setUrl: vi.fn() };
    const recent = { setData: vi.fn() };
    return { base, recent, map: { getSource: (id: string) => (id === RECENT_SOURCE ? recent : base) } as never };
  };

  it('versão nova no servidor: troca os mosaicos sem recarregar', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => (u === PLANET_URL ? json({ tiles: tiles(V2) }) : json(doc))));
    const f = fakeMap(V1);
    await checkCartography(f.map);
    expect(f.base.setUrl).toHaveBeenCalledWith(PLANET_URL);
    expect(f.recent.setData).toHaveBeenCalled();
    expect(useCartoStore.getState()).toMatchObject({ version: V2, updated: true, error: null, recent: { counts: { novas: 2 } } });
  });
  it('mesma versão: não volta a pedir mosaicos', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => (u === PLANET_URL ? json({ tiles: tiles(V2) }) : json(doc))));
    const f = fakeMap(V2);
    await checkCartography(f.map);
    expect(f.base.setUrl).not.toHaveBeenCalled();
    expect(useCartoStore.getState().updated).toBe(false);
  });
  it('sem rede: mantém a versão em uso, diz porquê e usa as alterações guardadas', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(doc)));
    expect(await loadRecent()).toBeTruthy();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    const f = fakeMap(V1);
    await checkCartography(f.map);
    expect(f.base.setUrl).not.toHaveBeenCalled();
    expect(f.recent.setData).toHaveBeenCalled();
    expect(useCartoStore.getState()).toMatchObject({ version: V1, checkedAt: null });
    expect(useCartoStore.getState().error).toMatch(/mapa guardado/);
  });
  it('resposta inválida não substitui a cópia boa', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(doc)));
    await loadRecent();
    vi.stubGlobal('fetch', vi.fn(async () => json({ erro: 1 })));
    expect((await loadRecent())!.metadata.counts.novas).toBe(2);
    expect(isRecentDoc({ type: 'FeatureCollection', features: [] })).toBe(false);
  });
  it('as linhas recentes nunca tapam a imagem onde se mede', () => {
    const shown = (mode: 'map' | 'hybrid' | 'satellite', on = true) => {
      const out: string[] = [];
      setRecentVisible({ getLayer: () => ({}), setLayoutProperty: (id: string, _: string, v: string) => v === 'visible' && out.push(id) } as never, on, mode);
      return out;
    };
    expect(shown('map')).toHaveLength(3);
    expect(shown('hybrid')).toEqual(['osm-recente-nome']);
    expect(shown('satellite')).toEqual([]);
    expect(shown('map', false)).toEqual([]);
  });
  it('nomes em português em vez dos ingleses do estilo', () => {
    const set = vi.fn();
    preferLocalNames({
      getStyle: () => ({ layers: [{ id: 'cidade', type: 'symbol', layout: { 'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']] } }, { id: 'escudo', type: 'symbol', layout: { 'text-field': ['get', 'ref'] } }, { id: 'linha', type: 'line' }] }),
      setLayoutProperty: set,
    } as never);
    expect(set.mock.calls).toEqual([['cidade', 'text-field', LOCAL_NAME]]);
  });
});

describe('medições e PK guardados não dependem do mapa', () => {
  it('o módulo da cartografia não importa medições, PK, percursos nem a base local', () => {
    const src = readFileSync(resolve(__dirname, '../src/map/cartography.ts'), 'utf8');
    const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['maplibre-gl', 'zustand']);
  });
  it('nenhuma medição usa a geometria do mapa base nem das alterações recentes', () => {
    for (const f of ['features/measure/roadWorker.ts', 'features/measure/roadFollow.ts', 'features/measure/roadMeasure.ts', 'features/pk/pkEngine.ts', 'features/pk/rrnData.ts']) {
      expect(readFileSync(resolve(__dirname, '../src', f), 'utf8')).not.toMatch(/openmaptiles|osm-recente|cartography/);
    }
  });
});
