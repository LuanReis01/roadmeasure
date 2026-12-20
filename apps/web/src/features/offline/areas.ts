/**
 * E12 / D5 — áreas de imagem guardadas para uso sem rede.
 *
 *  - Só por decisão do utilizador, com estimativa antes de começar e limites (tiles.ts).
 *  - Mosaicos numa cache própria ("roadmeasure-areas"), separada do mapa visto (que é limitado e
 *    roda): o service worker procura aqui primeiro. Nunca é apagada pela limpeza do mapa visto.
 *  - Pedidos à DGT em série lenta (2 de cada vez, com pausa) — o servidor público não é usado como
 *    serviço ilimitado. Pode ser cancelada e retomada (os mosaicos já guardados não são pedidos de novo).
 *  - Base local própria ("roadmeasure-offline"): não toca nas bases de medições, percursos, PK,
 *    fotografias ou sincronização.
 */
import Dexie, { type EntityTable } from 'dexie';
import { create } from 'zustand';
import { IMAGERY, RETIRED_IMAGERY, type ImageryId, type RetiredImageryId } from '../../map/basemaps';
import { isBlankJpeg } from '../../map/imageryBlank';
import { OFFLINE_LIMITS, areaTiles, tileUrl, type AreaGeometry } from './tiles';

/** Tem de ser igual a AREAS_CACHE em src/pwa/swLogic.ts (verificado nos testes). */
export const AREAS_CACHE = 'roadmeasure-areas';
/** Marca dos pedidos da descarga: o service worker deixa-os passar (não entram no mapa visto). */
export const AREA_FETCH_MARK = '#rm-area';
const BYTES_HEADER = 'x-roadmeasure-bytes';

export type AreaStatus = 'a-descarregar' | 'completa' | 'incompleta';

export interface OfflineArea extends AreaGeometry {
  id: string;
  name: string;
  /** as áreas antigas podem ser de uma imagem que já não se mostra */
  imagery: ImageryId | RetiredImageryId;
  /** estrada e PK (corredor), só para mostrar */
  road?: string;
  pkFrom?: number;
  pkTo?: number;
  /** levantamento de origem (pacote por levantamento), só para mostrar */
  projectId?: string;
  tiles: number;
  stored: number;
  failed: number;
  bytes: number;
  status: AreaStatus;
  createdAt: string;
  updatedAt: string;
}

class OfflineDb extends Dexie {
  areas!: EntityTable<OfflineArea, 'id'>;
  constructor() {
    super('roadmeasure-offline');
    this.version(1).stores({ areas: 'id, createdAt' });
  }
}
export const offlineDb = new OfflineDb();

/** Imagem retirada do mapa: a área só ocupa espaço. */
export const retiredImagery = (a: Pick<OfflineArea, 'imagery'>) => RETIRED_IMAGERY[a.imagery as RetiredImageryId] as (typeof RETIRED_IMAGERY)[RetiredImageryId] | undefined;

export const areaUrls = (a: Pick<OfflineArea, 'imagery'> & AreaGeometry): string[] => {
  const template = IMAGERY.find((d) => d.id === a.imagery)?.source.tiles![0] ?? retiredImagery(a)?.tiles;
  return template ? areaTiles(a).map((t) => tileUrl(template, t)) : [];
};

/** Uma área fica "a verificar" ao fim de um ano (a DGT pode publicar uma imagem mais recente). */
export const AREA_STALE_DAYS = 365;
export const isStale = (a: OfflineArea, now = Date.now()) => now - Date.parse(a.updatedAt) > AREA_STALE_DAYS * 86_400_000;

export const totalBytes = (areas: OfflineArea[], exceptId?: string) => areas.filter((a) => a.id !== exceptId).reduce((s, a) => s + a.bytes, 0);

/** Média real dos mosaicos já guardados (para estimativas mais justas). */
export function avgTileBytes(areas: OfflineArea[]): number | null {
  const n = areas.reduce((s, a) => s + a.stored, 0);
  return n >= 50 ? areas.reduce((s, a) => s + a.bytes, 0) / n : null;
}

interface Progress {
  areaId: string;
  done: number;
  total: number;
}

interface AreasState {
  areas: OfflineArea[];
  progress: Progress | null;
  error: string | null;
  load: () => Promise<void>;
  create: (a: Omit<OfflineArea, 'id' | 'tiles' | 'stored' | 'failed' | 'bytes' | 'status' | 'createdAt' | 'updatedAt'>) => Promise<OfflineArea>;
  download: (id: string) => Promise<void>;
  cancel: () => void;
  remove: (id: string) => Promise<void>;
  verify: (id: string) => Promise<void>;
}

let abort: AbortController | null = null;
/** Mosaico guardado com conteúdo (os que a DGT devolveu em branco pedem-se de novo). */
const usable = async (r: Response | undefined) => !!r && !isBlankJpeg(new Uint8Array(await r.clone().arrayBuffer()));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface DownloadDeps {
  fetch: typeof fetch;
  caches: CacheStorage;
  online: () => boolean;
  pauseMs: number;
  concurrency: number;
}

const defaultDeps = (): DownloadDeps => ({
  fetch: (...a) => fetch(...a),
  caches: globalThis.caches,
  online: () => navigator.onLine,
  pauseMs: 250,
  concurrency: 2,
});

/**
 * Descarrega os mosaicos em falta de uma lista. Devolve o que ficou guardado (contando os que já
 * existiam). Pára sem erro quando é cancelada ou a rede cai; erros de mosaicos isolados são contados.
 */
export async function downloadTiles(
  urls: string[],
  deps: DownloadDeps,
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<{ stored: number; failed: number; bytes: number; interrupted: boolean }> {
  const cache = await deps.caches.open(AREAS_CACHE);
  let next = 0;
  let done = 0;
  let stored = 0;
  let failed = 0;
  let bytes = 0;
  let interrupted = false;
  const worker = async () => {
    while (next < urls.length) {
      if (signal.aborted || !deps.online()) {
        interrupted = true;
        return;
      }
      const url = urls[next++];
      const hit = await cache.match(url);
      if (hit && (await usable(hit))) {
        stored++;
        bytes += Number(hit.headers.get(BYTES_HEADER)) || 0;
      } else {
        try {
          const res = await deps.fetch(url + AREA_FETCH_MARK, { signal, credentials: 'omit' });
          const ct = res.headers.get('content-type') ?? '';
          if (!res.ok || !ct.startsWith('image/')) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          if (isBlankJpeg(new Uint8Array(await blob.arrayBuffer()))) throw new Error('imagem em branco');
          const headers = new Headers({ 'content-type': ct, [BYTES_HEADER]: String(blob.size) });
          await cache.put(url, new Response(blob, { status: 200, headers }));
          stored++;
          bytes += blob.size;
        } catch (e) {
          if (signal.aborted) {
            interrupted = true;
            return;
          }
          failed++;
          void e;
        }
        if (deps.pauseMs) await sleep(deps.pauseMs);
      }
      onProgress(++done);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, deps.concurrency) }, worker));
  return { stored, failed, bytes, interrupted };
}

/** Remove os mosaicos de uma área que nenhuma outra área usa. */
export async function removeAreaTiles(area: OfflineArea, others: OfflineArea[], cachesApi: CacheStorage = globalThis.caches): Promise<number> {
  const keep = new Set(others.flatMap((o) => areaUrls(o)));
  const cache = await cachesApi.open(AREAS_CACHE);
  let n = 0;
  for (const u of areaUrls(area)) if (!keep.has(u) && (await cache.delete(u))) n++;
  return n;
}

export const useOfflineAreas = create<AreasState>((set, get) => ({
  areas: [],
  progress: null,
  error: null,

  load: async () => set({ areas: await offlineDb.areas.orderBy('createdAt').toArray() }),

  create: async (a) => {
    const now = new Date().toISOString();
    const area: OfflineArea = { ...a, id: crypto.randomUUID(), tiles: areaUrls(a).length, stored: 0, failed: 0, bytes: 0, status: 'incompleta', createdAt: now, updatedAt: now };
    await offlineDb.areas.put(area);
    await get().load();
    return area;
  },

  download: async (id) => {
    if (abort) return; // uma descarga de cada vez
    const area = await offlineDb.areas.get(id);
    if (!area) return;
    abort = new AbortController();
    set({ error: null, progress: { areaId: id, done: 0, total: area.tiles } });
    await offlineDb.areas.update(id, { status: 'a-descarregar' });
    await get().load();
    try {
      // proteção contra a limpeza automática do navegador (o pedido pode ser recusado)
      await navigator.storage?.persist?.().catch(() => false);
      const r = await downloadTiles(areaUrls(area), defaultDeps(), abort.signal, (done) => set({ progress: { areaId: id, done, total: area.tiles } }));
      const complete = !r.interrupted && r.failed === 0 && r.stored === area.tiles;
      await offlineDb.areas.update(id, { stored: r.stored, failed: r.failed, bytes: r.bytes, status: complete ? 'completa' : 'incompleta', updatedAt: new Date().toISOString() });
      if (r.interrupted && !abort.signal.aborted) set({ error: 'Descarga interrompida: sem rede. Pode retomar mais tarde.' });
      else if (r.failed) set({ error: `${r.failed} mosaico(s) sem imagem: falharam ou a DGT enviou-os em branco. Pode tentar de novo mais tarde.` });
    } catch (e) {
      await offlineDb.areas.update(id, { status: 'incompleta' });
      set({ error: (e as Error).message });
    } finally {
      abort = null;
      set({ progress: null });
      await get().load();
    }
  },

  cancel: () => abort?.abort(),

  remove: async (id) => {
    const all = await offlineDb.areas.toArray();
    const area = all.find((a) => a.id === id);
    if (!area) return;
    if (get().progress?.areaId === id) get().cancel();
    await removeAreaTiles(
      area,
      all.filter((a) => a.id !== id),
    );
    await offlineDb.areas.delete(id);
    await get().load();
  },

  /** Conta os mosaicos realmente presentes (o navegador pode ter apagado a cache). */
  verify: async (id) => {
    const area = await offlineDb.areas.get(id);
    if (!area) return;
    const cache = await caches.open(AREAS_CACHE);
    let stored = 0;
    let bytes = 0;
    for (const u of areaUrls(area)) {
      const hit = await cache.match(u);
      if (hit && (await usable(hit))) {
        stored++;
        bytes += Number(hit.headers.get(BYTES_HEADER)) || 0;
      }
    }
    await offlineDb.areas.update(id, { stored, bytes, status: stored === area.tiles ? 'completa' : 'incompleta' });
    await get().load();
  },
}));

export { OFFLINE_LIMITS };
