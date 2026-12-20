/**
 * E12 / D5 — áreas de imagem guardadas para uso sem rede.
 */
import './browser-env';
import { describe, expect, it } from 'vitest';
import { geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { IMAGERY } from '../src/map/basemaps';
import { AREAS_CACHE as SW_AREAS, AREA_FETCH_MARK as SW_MARK, obsoleteCaches, routeOf } from '../src/pwa/swLogic';
import { AREAS_CACHE, AREA_FETCH_MARK, areaUrls, avgTileBytes, downloadTiles, isStale, removeAreaTiles, retiredImagery, totalBytes, type DownloadDeps, type OfflineArea } from '../src/features/offline/areas';
import { OFFLINE_LIMITS, areaTiles, checkArea, lonLatToTile, tileBBox, tileUrl, tilesForBBox, tilesForCorridor, type AreaGeometry } from '../src/features/offline/tiles';

/** CacheStorage em memória (o Node não tem a Cache API). */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (r: RequestInfo | URL) => (typeof r === 'string' ? r : r instanceof URL ? r.href : r.url);
  const api = {
    stores,
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name)!;
      return {
        async match(r: RequestInfo | URL) {
          const v = m.get(keyOf(r));
          return v ? v.clone() : undefined;
        },
        async put(r: RequestInfo | URL, res: Response) {
          m.set(keyOf(r), res);
        },
        async delete(r: RequestInfo | URL) {
          return m.delete(keyOf(r));
        },
        async keys() {
          return [...m.keys()].map((k) => new Request(k));
        },
      } as unknown as Cache;
    },
  };
  return api as unknown as CacheStorage & { stores: typeof stores };
}

const jpeg = (n = 1000) => new Response(new Uint8Array(n), { status: 200, headers: { 'content-type': 'image/jpeg' } });
const deps = (over: Partial<DownloadDeps> = {}): DownloadDeps & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    fetch: (async (u: string) => {
      calls.push(String(u));
      return jpeg();
    }) as unknown as typeof fetch,
    caches: fakeCaches(),
    online: () => true,
    pauseMs: 0,
    concurrency: 2,
    ...over,
  };
};

const P: LonLat = [-8.43, 40.2]; // Coimbra
const line: LonLat[] = [P, geodesicDestination(P, 45, 3000)];
const road: AreaGeometry = { kind: 'estrada', coords: line, bufferM: 100, minZoom: 12, maxZoom: 18 };
const area = (g: AreaGeometry, over: Partial<OfflineArea> = {}): OfflineArea => ({
  ...g,
  id: 'a',
  name: 'A',
  imagery: 'dgt-ortos2025',
  tiles: 0,
  stored: 0,
  failed: 0,
  bytes: 0,
  status: 'incompleta',
  createdAt: '2026-12-16T00:00:00Z',
  updatedAt: '2026-12-16T00:00:00Z',
  ...over,
});

describe('E12: mosaicos de uma área', () => {
  it('o BBOX é o do MapLibre (mesma fórmula) e contém o ponto do mosaico', () => {
    const { x, y } = lonLatToTile(P, 16);
    const [minx, miny, maxx, maxy] = tileBBox(x, y, 16).split(',').map(Number);
    const mx = (P[0] * Math.PI * 6378137) / 180;
    const my = 6378137 * Math.log(Math.tan(Math.PI / 4 + (P[1] * Math.PI) / 360));
    expect(mx).toBeGreaterThanOrEqual(minx);
    expect(mx).toBeLessThan(maxx);
    expect(my).toBeGreaterThanOrEqual(miny);
    expect(my).toBeLessThan(maxy);
    expect(maxx - minx).toBeCloseTo((2 * Math.PI * 6378137) / 2 ** 16, 6);
    // texto exato do MapLibre 5 para z0 (mundo inteiro)
    expect(tileBBox(0, 0, 0)).toBe('-20037508.342789244,-20037508.342789244,20037508.342789244,20037508.342789244');
    const u = tileUrl(IMAGERY[0].source.tiles![0], { z: 16, x, y });
    expect(u).toContain(`BBOX=${tileBBox(x, y, 16)}&`);
    expect(u).not.toContain('{bbox');
  });

  it('retângulo e corredor: cobrem a geometria, sem repetições, e são determinísticos', () => {
    expect(tilesForBBox([-8.44, 40.19, -8.42, 40.21], 14).length).toBeGreaterThanOrEqual(1);
    const t = tilesForCorridor(line, 100, 18);
    expect(new Set(t.map((k) => `${k.x}/${k.y}`)).size).toBe(t.length);
    for (let d = 0; d <= 3000; d += 100) {
      const q = lonLatToTile(geodesicDestination(P, 45, d), 18);
      expect(t.some((k) => k.x === q.x && k.y === q.y)).toBe(true);
    }
    // ponto a 100 m do eixo também está coberto
    const side = lonLatToTile(geodesicDestination(geodesicDestination(P, 45, 1500), 135, 95), 18);
    expect(t.some((k) => k.x === side.x && k.y === side.y)).toBe(true);
    expect(areaTiles(road)).toEqual(areaTiles(road));
    // mais largura → mais mosaicos; cada nível de pormenor acrescenta mosaicos
    expect(tilesForCorridor(line, 300, 18).length).toBeGreaterThan(t.length);
    expect(areaTiles({ ...road, maxZoom: 19 }).length).toBeGreaterThan(areaTiles(road).length);
  });

  it('limites: área enorme, mosaicos a mais, total, reserva de espaço e avisos de dados móveis', () => {
    const ctx = { otherAreasBytes: 0, quota: 10e9, usage: 1e9 };
    const ok = checkArea(road, ctx);
    expect(ok.errors).toEqual([]);
    expect(ok.tiles).toBe(areaTiles(road).length);
    expect(ok.estBytes).toBe(ok.tiles * OFFLINE_LIMITS.estTileBytes);
    expect(checkArea({ kind: 'retangulo', bbox: [-9, 39, -8, 40], minZoom: 12, maxZoom: 18 }, ctx).errors.join()).toMatch(/demasiado grande/);
    const long: AreaGeometry = { kind: 'estrada', coords: [P, geodesicDestination(P, 0, 14000)], bufferM: 300, minZoom: 12, maxZoom: 19 };
    expect(checkArea(long, ctx).errors.join()).toMatch(/limite por área/);
    expect(checkArea(road, { ...ctx, otherAreasBytes: OFFLINE_LIMITS.maxTotalBytes }).errors.join()).toMatch(/limite total/);
    expect(checkArea(road, { otherAreasBytes: 0, quota: 1e9, usage: 0.75e9 }).errors.join()).toMatch(/Espaço livre insuficiente/);
    expect(checkArea({ ...road, bufferM: 500 }, ctx).errors.join()).toMatch(/Distância ao eixo/);
    expect(checkArea({ ...road, maxZoom: 20 }, ctx).errors.join()).toMatch(/Níveis de pormenor/);
    const w = checkArea(road, { ...ctx, cellular: true, saveData: true });
    expect(w.errors).toEqual([]);
    expect(w.warnings.join()).toMatch(/Ligação móvel/);
    expect(w.warnings.join()).toMatch(/poupança de dados/);
    // média real dos mosaicos já guardados substitui a estimativa
    expect(checkArea(road, { ...ctx, avgTileBytes: 30e3 }).estBytes).toBe(ok.tiles * 30e3);
  });
});

describe('E12: descarga, retoma e remoção', () => {
  const urls = areaUrls(area(road)).slice(0, 40);

  it('guarda cada mosaico na cache das áreas, com a marca que o service worker deixa passar', async () => {
    const d = deps();
    const r = await downloadTiles(urls, d, new AbortController().signal, () => {});
    expect(r).toEqual({ stored: 40, failed: 0, bytes: 40_000, interrupted: false });
    expect(d.calls.every((c) => c.endsWith(AREA_FETCH_MARK))).toBe(true);
    const cache = await d.caches.open(AREAS_CACHE);
    expect(await cache.match(urls[7])).toBeTruthy();
    // retomar: nada é pedido de novo
    d.calls.length = 0;
    const again = await downloadTiles(urls, d, new AbortController().signal, () => {});
    expect(d.calls).toEqual([]);
    expect(again.stored).toBe(40);
    expect(again.bytes).toBe(40_000);
  });

  it('erros e respostas que não são imagem são contados e não guardados', async () => {
    let n = 0;
    const d = deps({
      fetch: (async () => (++n % 4 === 0 ? new Response('<xml>erro WMS</xml>', { headers: { 'content-type': 'text/xml' } }) : n % 7 === 0 ? new Response('', { status: 503 }) : jpeg())) as unknown as typeof fetch,
    });
    const r = await downloadTiles(urls, d, new AbortController().signal, () => {});
    expect(r.failed).toBeGreaterThan(0);
    expect(r.stored + r.failed).toBe(40);
    expect((d.caches as ReturnType<typeof fakeCaches>).stores.get(AREAS_CACHE)!.size).toBe(r.stored);
  });

  it('pára sem rede e quando é cancelada (fica incompleta, para retomar)', async () => {
    let online = true;
    const d = deps({ online: () => online, concurrency: 1 });
    const r = await downloadTiles(urls, d, new AbortController().signal, (done) => {
      if (done === 10) online = false;
    });
    expect(r.interrupted).toBe(true);
    expect(r.stored).toBe(10);
    const ac = new AbortController();
    const r2 = await downloadTiles(urls, deps({ concurrency: 1 }), ac.signal, (done) => done === 5 && ac.abort());
    expect(r2.interrupted).toBe(true);
    expect(r2.stored).toBe(5);
  });

  it('apagar uma área mantém os mosaicos partilhados com outra área', async () => {
    const d = deps();
    const a1 = area(road, { id: 'a1' });
    const a2 = area({ ...road, coords: [geodesicDestination(P, 45, 1500), geodesicDestination(P, 45, 6000)] }, { id: 'a2' });
    const u1 = areaUrls(a1);
    const u2 = areaUrls(a2);
    const shared = u1.filter((u) => u2.includes(u));
    expect(shared.length).toBeGreaterThan(0);
    await downloadTiles([...new Set([...u1, ...u2])], d, new AbortController().signal, () => {});
    const removed = await removeAreaTiles(a1, [a2], d.caches);
    expect(removed).toBe(u1.length - shared.length);
    const cache = await d.caches.open(AREAS_CACHE);
    expect(await cache.match(shared[0])).toBeTruthy();
    expect(await cache.match(u1.find((u) => !shared.includes(u))!)).toBeUndefined();
  });

  it('áreas de imagens retiradas: reconhecem-se e apagam-se por completo', async () => {
    const d = deps();
    const old = area(road, { id: 'v', imagery: 'dgt-ortos2021' });
    const urls = areaUrls(old);
    expect(urls.every((u) => u.includes('/wms/ortos2021'))).toBe(true);
    expect([retiredImagery(old)?.label, retiredImagery(area(road))]).toEqual(['Ortofotomapa DGT 2021', undefined]);
    await downloadTiles(urls, d, new AbortController().signal, () => {});
    expect(await removeAreaTiles(old, [area(road)], d.caches)).toBe(urls.length);
  });

  it('totais, média real e área desatualizada', () => {
    const a = [area(road, { id: 'x', stored: 100, bytes: 5e6 }), area(road, { id: 'y', stored: 0, bytes: 0 })];
    expect(totalBytes(a)).toBe(5e6);
    expect(totalBytes(a, 'x')).toBe(0);
    expect(avgTileBytes(a)).toBe(50e3);
    expect(avgTileBytes([area(road, { stored: 10, bytes: 1e6 })])).toBeNull();
    expect(isStale(area(road), Date.parse('2027-06-01'))).toBe(false);
    expect(isStale(area(road), Date.parse('2028-01-01'))).toBe(true);
  });
});

describe('E12: service worker', () => {
  const pre = new Set<string>();
  const wms = new URL(areaUrls(area(road))[0]);

  it('as constantes da aplicação e do service worker coincidem', () => {
    expect(SW_AREAS).toBe(AREAS_CACHE);
    expect(SW_MARK).toBe(AREA_FETCH_MARK);
  });

  it('pedidos do mapa vão para a imagem (onde a área é procurada primeiro); os da descarga passam direto', () => {
    expect(routeOf(wms, 'https://app.pt', 'GET', pre)).toBe('tiles-imagem');
    expect(routeOf(new URL(wms.href + AREA_FETCH_MARK), 'https://app.pt', 'GET', pre)).toBe('network');
  });

  it('a cache das áreas nunca é apagada ao mudar de versão', () => {
    expect(obsoleteCaches(['roadmeasure-app-1', 'roadmeasure-data-1', AREAS_CACHE, 'roadmeasure-tiles-imagem'], [])).not.toContain(AREAS_CACHE);
  });
});
