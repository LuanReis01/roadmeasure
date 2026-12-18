/**
 * Regras do service worker (puras, testadas em test/pwa.test.ts).
 *
 *  - aplicação (HTML, JS, CSS, ícones): guardada na instalação; servida da cache, atualizada por
 *    versão (o utilizador decide quando atualizar);
 *  - dados da Rede Rodoviária Nacional (/data/): guardados na instalação, numa cache própria que só
 *    muda quando o ficheiro muda;
 *  - mapa (OpenFreeMap) e imagem (DGT): guarda os mosaicos que o utilizador VIU, com limite de número
 *    e sem descarregamento em massa — os servidores públicos não são usados como serviço ilimitado.
 *    A imagem guardada só é pedida de novo depois de 7 dias. No mapa, o índice (que diz qual é a
 *    versão atual) é sempre pedido primeiro à rede; os mosaicos de uma versão nunca mudam, por isso
 *    não se pedem de novo. Sem rede serve a última versão guardada de cada mosaico;
 *  - áreas guardadas (E12/D5): imagem DGT descarregada por decisão do utilizador, numa cache própria
 *    ("roadmeasure-areas") consultada primeiro; os pedidos da própria descarga (marca #rm-area)
 *    passam direto para não entrarem no mapa visto;
 *  - base central (Supabase) e tudo o resto: sempre pela rede, nunca guardado (sessões e dados).
 */

export type Route = 'app' | 'data' | 'tiles-mapa' | 'tiles-imagem' | 'network';

export const MAP_HOSTS = ['tiles.openfreemap.org'];
export const IMAGERY_HOSTS = ['cartografia.dgterritorio.gov.pt', 'ortos.dgterritorio.gov.pt'];

/** Mosaico do mapa: versão publicada e posição z/x/y. Null para o índice, estilo, letras e símbolos. */
export function mapTile(url: string): { version: string; key: string } | null {
  const m = /^https:\/\/tiles\.openfreemap\.org\/planet\/([^/]+)\/(\d+\/\d+\/\d+)\.pbf$/.exec(url);
  return m ? { version: m[1], key: m[2] } : null;
}

/** Índice de versões e estilo: têm de vir da rede, senão o mapa fica parado numa versão antiga. */
export const isMapIndex = (url: string) => /^https:\/\/tiles\.openfreemap\.org\/(planet|styles\/[^/]+)$/.test(url.split('?')[0]);
/** Com rede muito fraca não se espera mais do que isto pelo índice (usa-se o guardado). */
export const INDEX_TIMEOUT_MS = 5000;

/** JPEG sem conteúdo (igual a isBlankJpeg em src/map/imageryBlank.ts): não se guarda nem se serve com rede. */
export const isBlankJpeg = (b: Uint8Array) => b.length < 3000 && b[0] === 0xff && b[1] === 0xd8;

export interface TileLimits {
  maxEntries: number;
  /** a partir desta idade, com rede, o mosaico é pedido de novo */
  refreshAfterMs: number;
}

const DAY = 86_400_000;
/** ≈ 2500 × 50 KB ≈ 125 MB (vetorial) e 2500 × 80 KB ≈ 200 MB (imagem) no máximo */
export const TILE_LIMITS: Record<'tiles-mapa' | 'tiles-imagem', TileLimits> = {
  'tiles-mapa': { maxEntries: 2500, refreshAfterMs: 7 * DAY },
  'tiles-imagem': { maxEntries: 2500, refreshAfterMs: 7 * DAY },
};

export const CACHE_PREFIX = 'roadmeasure-';
/** Áreas guardadas para uso sem rede (E12). Nunca apagada ao mudar de versão nem com o mapa visto. */
export const AREAS_CACHE = 'roadmeasure-areas';
export const AREA_FETCH_MARK = '#rm-area';
export const cacheName = (route: Exclude<Route, 'network'>, version: string) =>
  route === 'app' || route === 'data' ? `${CACHE_PREFIX}${route}-${version}` : `${CACHE_PREFIX}${route}`;

/**
 * Que tratamento tem um pedido. `base` = pasta onde a aplicação está publicada ("/" ou, no
 * GitHub Pages, "/roadmeasure/"); a lista `precache` já inclui essa pasta.
 */
export function routeOf(url: URL, selfOrigin: string, method: string, precache: ReadonlySet<string>, mode?: string, base = '/'): Route {
  if (method !== 'GET') return 'network';
  if (url.hash === AREA_FETCH_MARK) return 'network';
  if (url.origin === selfOrigin) {
    if (!url.pathname.startsWith(base)) return 'network';
    const rel = '/' + url.pathname.slice(base.length);
    if (mode === 'navigate') return rel === '/' || rel === '/index.html' ? 'app' : 'network';
    if (rel.startsWith('/data/')) return 'data';
    if (precache.has(url.pathname)) return 'app';
    return 'network';
  }
  if (url.protocol !== 'https:') return 'network';
  if (MAP_HOSTS.includes(url.hostname)) return 'tiles-mapa';
  if (IMAGERY_HOSTS.includes(url.hostname) && /REQUEST=GetMap/i.test(url.search)) return 'tiles-imagem';
  return 'network';
}

/** Notificação a mostrar para uma mensagem push (o conteúdo vem da base central, por apps/push). */
export function pushNotification(raw: string | undefined, base: string) {
  let d: { id?: unknown; projectId?: unknown; title?: unknown; body?: unknown } = {};
  try {
    d = (JSON.parse(raw ?? '{}') as typeof d | null) ?? {};
  } catch {
    /* mensagem ilegível: mostra-se o aviso genérico (os navegadores obrigam a mostrar sempre um) */
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    title: str(d.title) || 'RoadMeasure',
    options: {
      body: str(d.body) || 'Tem uma notificação nova.',
      icon: `${base}icons/icon-192.png`,
      tag: str(d.id) || 'roadmeasure', // o mesmo aviso nunca aparece duas vezes
      lang: 'pt-PT',
      data: { id: str(d.id), projectId: str(d.projectId) },
    },
  };
}

/** Endereço que abre o projeto do aviso (lido por features/notify/notifyStore.ts). */
export function notificationUrl(base: string, d: { id?: string; projectId?: string } | null | undefined): string {
  return d?.id && d.projectId ? `${base}?notificacao=${encodeURIComponent(d.id)}&projeto=${encodeURIComponent(d.projectId)}` : base;
}

/** Caches a apagar ao ativar uma versão nova (as de mosaicos ficam). */
export function obsoleteCaches(names: string[], keep: string[]): string[] {
  return names.filter((n) => n.startsWith(CACHE_PREFIX) && /^roadmeasure-(app|data)-/.test(n) && !keep.includes(n));
}

/** Entradas a remover para respeitar o limite (as mais antigas primeiro; `keys` em ordem de inserção). */
export function overLimit<T>(keys: readonly T[], maxEntries: number): T[] {
  return keys.length > maxEntries ? keys.slice(0, keys.length - maxEntries) : [];
}

export const needsRefresh = (cachedAt: number | null, now: number, limits: TileLimits) => cachedAt === null || now - cachedAt > limits.refreshAfterMs;

export const CACHED_AT_HEADER = 'x-roadmeasure-guardado';
