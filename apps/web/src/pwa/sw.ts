/// <reference lib="webworker" />
/**
 * Service worker do RoadMeasure (compilado à parte para dist/sw.js pelo plugin em vite.config.ts,
 * que injeta a lista de ficheiros e as versões). Regras em swLogic.ts.
 */
import { AREAS_CACHE, CACHED_AT_HEADER, INDEX_TIMEOUT_MS, TILE_LIMITS, cacheName, isBlankJpeg, isMapIndex, mapTile, needsRefresh, notificationUrl, obsoleteCaches, overLimit, pushNotification, routeOf, type Route } from './swLogic';

declare const self: ServiceWorkerGlobalScope;
declare const __PRECACHE__: string[];
declare const __APP_VERSION__: string;
declare const __DATA_FILES__: string[];
declare const __DATA_VERSION__: string;
/** Pasta de publicação ("/" ou "/roadmeasure/" no GitHub Pages). */
declare const __BASE__: string;

const APP_CACHE = cacheName('app', __APP_VERSION__);
const DATA_CACHE = cacheName('data', __DATA_VERSION__);
const precache = new Set(__PRECACHE__);

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      await (await caches.open(APP_CACHE)).addAll(__PRECACHE__);
      const data = await caches.open(DATA_CACHE);
      for (const f of __DATA_FILES__) if (!(await data.match(f))) await data.add(f);
    })(),
  );
  // não ativa sozinho: a aplicação pergunta ao utilizador (não interrompe um percurso a gravar)
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const n of obsoleteCaches(await caches.keys(), [APP_CACHE, DATA_CACHE])) await caches.delete(n);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const route = routeOf(url, self.location.origin, e.request.method, precache, e.request.mode, __BASE__);
  if (route === 'network') return;
  if (route === 'app' || route === 'data') e.respondWith(fromCache(route, e.request));
  else e.respondWith(tile(route, e));
});

self.addEventListener('push', (e) => {
  const { title, options } = pushNotification(e.data?.text(), __BASE__);
  e.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'AVISO' });
    })(),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data as { id?: string; projectId?: string } | null;
  e.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: 'window' });
      if (!open) return void (await self.clients.openWindow(notificationUrl(__BASE__, d)));
      // já aberta: não recarrega (pode haver um percurso a gravar)
      if (d?.id && d.projectId) open.postMessage({ type: 'ABRIR_PROJETO', id: d.id, projectId: d.projectId });
      await open.focus();
    })(),
  );
});

async function fromCache(route: 'app' | 'data', req: Request): Promise<Response> {
  const cache = await caches.open(route === 'app' ? APP_CACHE : DATA_CACHE);
  const key = req.mode === 'navigate' ? `${__BASE__}index.html` : req;
  // ignoreVary: os scripts de módulo levam o cabeçalho Origin e o servidor responde "Vary: Origin" —
  // sem isto a cópia guardada não corresponde e a página fica em branco sem rede
  const opts: CacheQueryOptions = { ignoreSearch: route === 'data', ignoreVary: true };
  const hit = await cache.match(key, opts);
  if (hit) return hit;
  // ficheiro de uma versão anterior ainda aberta noutro separador (ainda não foi apagada)
  const old = req.mode === 'navigate' ? undefined : await caches.match(req, opts);
  if (old) return old;
  return fetch(req);
}

/** Imagem em branco devolvida pela DGT numa falha: guardá-la escondia a imagem boa durante dias. */
const blank = async (r: Response) => isBlankJpeg(new Uint8Array(await r.clone().arrayBuffer()));

const puts: Record<string, number> = {};

async function tile(route: Exclude<Route, 'app' | 'data' | 'network'>, e: FetchEvent): Promise<Response> {
  const limits = TILE_LIMITS[route];
  if (route === 'tiles-imagem') {
    // área guardada pelo utilizador (E12): servida sempre daqui, sem pedir de novo
    const area = await (await caches.open(AREAS_CACHE)).match(e.request, { ignoreVary: true, ignoreSearch: false });
    if (area && !(await blank(area))) return area;
  }
  const cache = await caches.open(cacheName(route, ''));
  let hit = await cache.match(e.request, { ignoreVary: true });
  if (hit && route === 'tiles-imagem' && (await blank(hit))) hit = undefined; // guardada antes desta proteção
  const at = hit ? Number(hit.headers.get(CACHED_AT_HEADER)) || null : null;
  const update = async () => {
    const res = await fetch(e.request);
    if (res.ok && res.type !== 'opaque' && !(route === 'tiles-imagem' && (await blank(res)))) {
      const headers = new Headers(res.headers);
      headers.set(CACHED_AT_HEADER, String(Date.now()));
      await cache.delete(e.request); // volta para o fim (mais recente)
      await cache.put(e.request, new Response(await res.clone().blob(), { status: res.status, statusText: res.statusText, headers }));
      if ((puts[route] = (puts[route] ?? 0) + 1) % 50 === 0) {
        for (const k of overLimit(await cache.keys(), limits.maxEntries)) await cache.delete(k);
      }
    }
    return res;
  };
  if (route === 'tiles-mapa') {
    const url = e.request.url;
    if (isMapIndex(url)) {
      const net = update();
      if (!hit) return net;
      e.waitUntil(net.catch(() => undefined));
      const late = new Promise<Response>((ok) => setTimeout(() => ok(hit), INDEX_TIMEOUT_MS));
      return Promise.race([net.then((r) => (r.ok ? r : hit)).catch(() => hit), late]);
    }
    const t = mapTile(url);
    if (t) {
      if (hit) return hit;
      try {
        return await update();
      } catch (err) {
        // sem rede logo a seguir a uma versão nova: o mesmo mosaico da versão anterior, se foi visto
        const old = [...(await cache.keys())].reverse().find((k) => mapTile(k.url)?.key === t.key);
        const res = old && (await cache.match(old, { ignoreVary: true }));
        if (res) return res;
        throw err;
      }
    }
  }
  if (hit) {
    // guardado: serve já; se for antigo e houver rede, atualiza em segundo plano
    if (needsRefresh(at, Date.now(), limits) && navigator.onLine) e.waitUntil(update().catch(() => undefined));
    return hit;
  }
  return update();
}
