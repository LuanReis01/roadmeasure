/** Imagens em branco da DGT (falha parcial de 18/12/2026): deteção, medição, cache e áreas guardadas. */
import './browser-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankAt, blankTiles, isBlankJpeg, loadImagery, serviceOf, tileKey, viewBlank } from '../src/map/imageryBlank';
import { IMAGERY } from '../src/map/basemaps';
import { tileUrl } from '../src/features/offline/tiles';
import { downloadTiles } from '../src/features/offline/areas';
import { orthoBlocker } from '../src/features/measure/orthoMeasure';
import * as sw from '../src/pwa/swLogic';
import { loadSw } from './sw-env';

const SRC = IMAGERY[0].source;
const SERVICE = serviceOf(SRC);
const LISBOA: [number, number] = [-9.1533, 38.7253];
const jpeg = (size: number) => {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8]);
  return b;
};
const res = (size: number) => new Response(jpeg(size), { headers: { 'content-type': 'image/jpeg' } });
/** Endereço do mosaico z/x/y que cobre o ponto. */
const urlAt = ([lng, lat]: [number, number], z: number) => {
  const n = 2 ** z;
  return tileUrl(SRC.tiles![0], { z, x: Math.floor(((lng + 180) / 360) * n), y: Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n) });
};
beforeEach(() => blankTiles.clear());
afterEach(() => vi.unstubAllGlobals());

describe('deteção', () => {
  it('mosaico em branco (1819 bytes, medido na DGT) e fotografia; igual no service worker', () => {
    for (const f of [isBlankJpeg, sw.isBlankJpeg]) {
      expect(f(jpeg(1819))).toBe(true);
      expect(f(jpeg(33674))).toBe(false);
      expect(f(new TextEncoder().encode('<xml/>'))).toBe(false);
    }
  });

  it('regista o mosaico certo, e esquece-o quando a imagem volta', async () => {
    vi.stubGlobal('fetch', async () => res(1819));
    const url = urlAt(LISBOA, 17);
    await loadImagery(url, new AbortController().signal);
    expect(tileKey(url)).toMatch(/\|17\/\d+\/\d+$/);
    expect(blankAt(SERVICE, LISBOA, 17.2)).toBe(true);
    expect(blankAt(SERVICE, LISBOA, 18)).toBe(false); // outro nível: ainda não se sabe
    expect(blankAt(SERVICE, [-8.62, 41.16], 17)).toBe(false);
    vi.stubGlobal('fetch', async () => res(50000));
    await loadImagery(url, new AbortController().signal);
    expect(blankAt(SERVICE, LISBOA, 17)).toBe(false);
  });

  it('avisa só quando a maior parte da vista está em branco', () => {
    const map = (blank: number) => {
      let i = 0;
      return { getContainer: () => ({ clientWidth: 100, clientHeight: 100 }), getZoom: () => 17, unproject: () => ({ toArray: () => (i++ < blank ? LISBOA : [-8.62, 41.16]) }) } as never;
    };
    blankTiles.add(tileKey(urlAt(LISBOA, 17))!);
    expect(viewBlank(map(3), SERVICE)).toBe(true);
    expect(viewBlank(map(2), SERVICE)).toBe(false);
  });

  it('erro do serviço continua a ser erro', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
    await expect(loadImagery(urlAt(LISBOA, 17), new AbortController().signal)).rejects.toThrow('503');
  });
});

it('não deixa concluir uma rotunda sobre imagem em branco', () => {
  expect(orthoBlocker('satellite', 'dgt-ortos2025', 19, null, [LISBOA], true)).toMatch(/imagem em branco/);
  expect(orthoBlocker('satellite', 'dgt-ortos2025', 19, null, [LISBOA], false)).toBeNull();
});

it('service worker: não guarda imagens em branco e ignora as que já estavam guardadas', async () => {
  const w = await loadSw();
  const url = urlAt(LISBOA, 17);
  const size = async () => (await (await w.get(url))!.arrayBuffer()).byteLength;
  const cache = await w.open(sw.cacheName('tiles-imagem', ''));
  await cache.put(url, res(1819));
  const net = vi.fn(async () => res(1819));
  vi.stubGlobal('fetch', net);
  expect(await size()).toBe(1819);
  net.mockImplementation(async () => res(50000)); // a DGT recuperou
  expect(await size()).toBe(50000);
  net.mockClear();
  expect(await size()).toBe(50000);
  expect(net).not.toHaveBeenCalled();
});

it('áreas sem rede: um mosaico em branco não conta como guardado e é pedido de novo', async () => {
  const store = new Map<string, Response>();
  const caches = { open: async () => ({ match: async (u: string) => store.get(u)?.clone(), put: async (u: string, r: Response) => void store.set(u, r) }) } as never;
  const run = (n: number) => downloadTiles(['https://x/1'], { fetch: (async () => res(n)) as never, caches, online: () => true, pauseMs: 0, concurrency: 1 }, new AbortController().signal, () => undefined);
  expect(await run(1819)).toMatchObject({ stored: 0, failed: 1 });
  store.set('https://x/1', res(1819)); // guardado por uma versão anterior
  expect(await run(50000)).toMatchObject({ stored: 1, failed: 0, bytes: 50000 });
});
