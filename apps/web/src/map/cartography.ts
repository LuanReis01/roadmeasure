/**
 * Atualização da cartografia (ruas, estradas e nomes), separada da posição GPS e da versão da aplicação.
 *
 *  1. Mapa base: OpenFreeMap (OpenStreetMap), uma versão nova por semana. A aplicação pergunta qual é a
 *     versão atual e muda os mosaicos com o mapa aberto, sem recarregar nem reinstalar.
 *  2. Alterações recentes: vias de Portugal mudadas no OSM depois dessa versão, num ficheiro gerado uma
 *     vez por dia (scripts/osm-recente.mjs). Guardado no aparelho para uso sem rede.
 *
 * Só desenha: nenhuma medição, referência PK ou percurso é lido ou alterado aqui. O motor de PK e as
 * medições pela estrada usam a Rede Rodoviária Nacional (data/rrn.geojson), que só muda com a aplicação.
 */
import type { GeoJSONSource, Map as MlMap, VectorTileSource } from 'maplibre-gl';
import { create } from 'zustand';

export const PLANET_URL = 'https://tiles.openfreemap.org/planet';
export const BASE_SOURCE = 'openmaptiles';
export const RECENT_SOURCE = 'osm-recente';
export const RECENT_URL = (import.meta.env?.VITE_MAP_DATA_URL as string | undefined) || 'https://luanreis01.github.io/roadmeasure/mapa/recentes.json';
const RECENT_CACHE = 'roadmeasure-osm-recente';
const DAY = 86_400_000;
/** Intervalo entre verificações com a aplicação aberta. */
export const CHECK_EVERY_MS = 6 * 3_600_000;

/** Versão publicada (ex.: 20261214_190122_pt) lida do endereço dos mosaicos. */
export function tileVersion(tiles: readonly string[] | undefined): string | null {
  return /\/planet\/(\d{8}_\d{6}_[a-z]+)\//.exec(tiles?.[0] ?? '')?.[1] ?? null;
}

/** Data dos dados OSM dessa versão (igual a snapshotDate em scripts/osm-recente.mjs; ver test/cartografia.test.ts). */
export function snapshotDate(version: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})_/.exec(version);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) - 3 * DAY);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export interface RecentMeta {
  osmTimestamp: string;
  baseVersion: string;
  since: string;
  generatedAt: string;
  counts: { vias: number; novas: number; alteradas: number };
}
export interface RecentDoc {
  type: 'FeatureCollection';
  metadata: RecentMeta;
  features: unknown[];
}

export function isRecentDoc(d: unknown): d is RecentDoc {
  const x = d as RecentDoc | null;
  return x?.type === 'FeatureCollection' && Array.isArray(x.features) && !Number.isNaN(Date.parse(x.metadata?.osmTimestamp)) && !!x.metadata.counts;
}

/** Descarrega as alterações recentes; sem rede (ou ficheiro inválido) usa a última cópia guardada. */
export async function loadRecent(): Promise<RecentDoc | null> {
  const cache = typeof caches === 'undefined' ? null : await caches.open(RECENT_CACHE).catch(() => null);
  try {
    const res = await fetch(RECENT_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const copy = res.clone();
    const doc: unknown = await res.json();
    if (!isRecentDoc(doc)) throw new Error('formato inesperado');
    await cache?.put(RECENT_URL, copy).catch(() => undefined);
    return doc;
  } catch {
    const hit = await cache?.match(RECENT_URL);
    const doc: unknown = hit ? await hit.json().catch(() => null) : null;
    return isRecentDoc(doc) ? doc : null;
  }
}

/** Nome local em vez do inglês que o estilo prefere ("Lisboa", não "Lisbon"). */
export const LOCAL_NAME = ['coalesce', ['get', 'name:pt'], ['get', 'name']];

export function preferLocalNames(map: Pick<MlMap, 'getStyle' | 'setLayoutProperty'>) {
  for (const l of map.getStyle().layers) {
    const tf = (l.layout as Record<string, unknown> | undefined)?.['text-field'];
    if (l.type === 'symbol' && tf && JSON.stringify(tf).includes('"name_en"')) map.setLayoutProperty(l.id, 'text-field', LOCAL_NAME);
  }
}

const EMPTY = { type: 'FeatureCollection' as const, features: [] };
export const RECENT_LAYERS = ['osm-recente-contorno', 'osm-recente-linha', 'osm-recente-nome'] as const;

export function addRecentLayers(map: MlMap, before?: string) {
  map.addSource(RECENT_SOURCE, { type: 'geojson', data: EMPTY, attribution: '© contribuidores OpenStreetMap (ODbL)' });
  const width = (a: number, b: number) => ['interpolate', ['exponential', 1.2], ['zoom'], 12, a / 4, 14, a, 20, b] as never;
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  map.addLayer({ id: RECENT_LAYERS[0], type: 'line', source: RECENT_SOURCE, minzoom: 12, layout: round, paint: { 'line-color': '#0d9488', 'line-width': width(4.5, 22) } }, before);
  map.addLayer({ id: RECENT_LAYERS[1], type: 'line', source: RECENT_SOURCE, minzoom: 12, layout: round, paint: { 'line-color': '#ffffff', 'line-width': width(2.5, 18) } }, before);
  map.addLayer({
    id: RECENT_LAYERS[2], type: 'symbol', source: RECENT_SOURCE, minzoom: 14,
    layout: {
      'symbol-placement': 'line', 'text-rotation-alignment': 'map', 'text-font': ['Noto Sans Regular'], 'text-size': 13,
      'text-field': ['case', ['!=', ['get', 'name'], ''], ['get', 'name'], ['get', 'ref']],
    },
    paint: { 'text-color': '#115e59', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 },
  });
}

const PREF = 'roadmeasure.osmRecente';
const readPref = () => {
  try {
    return localStorage.getItem(PREF) !== '0';
  } catch {
    return true;
  }
};

interface CartoState {
  /** versão dos mosaicos em uso */
  version: string | null;
  recent: RecentMeta | null;
  showRecent: boolean;
  checking: boolean;
  /** última verificação com resposta do servidor */
  checkedAt: number | null;
  /** a versão mudou com a aplicação aberta */
  updated: boolean;
  error: string | null;
  setShowRecent(v: boolean): void;
}
export const useCartoStore = create<CartoState>((set) => ({
  version: null,
  recent: null,
  showRecent: readPref(),
  checking: false,
  checkedAt: null,
  updated: false,
  error: null,
  setShowRecent(showRecent) {
    try {
      localStorage.setItem(PREF, showRecent ? '1' : '0');
    } catch {
      /* sem armazenamento: só nesta sessão */
    }
    set({ showRecent });
  },
}));

/** As linhas só se desenham no modo Mapa: sobre a imagem tapariam as marcações a medir. Os nomes também no Híbrido. */
export function setRecentVisible(map: Pick<MlMap, 'getLayer' | 'setLayoutProperty'>, on: boolean, mode: 'map' | 'hybrid' | 'satellite') {
  for (const id of RECENT_LAYERS) {
    const show = on && (mode === 'map' || (mode === 'hybrid' && id === RECENT_LAYERS[2]));
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none');
  }
}

let running: Promise<void> | null = null;

/** Verifica a versão do mapa base e as alterações recentes; aplica o que for novo no mapa aberto. */
export function checkCartography(map: MlMap): Promise<void> {
  running ??= (async () => {
    const set = useCartoStore.setState;
    set({ checking: true, error: null });
    try {
      const src = map.getSource<VectorTileSource>(BASE_SOURCE);
      const using = tileVersion(src?.tiles);
      const [planet, recent] = await Promise.allSettled([
        fetch(PLANET_URL, { cache: 'no-cache' }).then(async (r) => (r.ok ? tileVersion(((await r.json()) as { tiles?: string[] }).tiles) : null)),
        loadRecent(),
      ]);
      const latest = planet.status === 'fulfilled' ? planet.value : null;
      if (latest && src && using && latest !== using) {
        src.setUrl(PLANET_URL);
        set({ updated: true });
      }
      if (latest) set({ version: latest, checkedAt: Date.now() });
      else set({ version: using ?? useCartoStore.getState().version, error: 'Sem resposta do servidor do mapa: continua a ser usado o mapa guardado.' });
      const doc = recent.status === 'fulfilled' ? recent.value : null;
      if (doc) {
        map.getSource<GeoJSONSource>(RECENT_SOURCE)?.setData(doc as never);
        set({ recent: doc.metadata });
      }
    } finally {
      set({ checking: false });
    }
  })().finally(() => (running = null));
  return running;
}

/** Verifica ao abrir, ao voltar a ter rede, ao voltar à aplicação e a cada 6 horas. Devolve a função de paragem. */
export function watchCartography(map: MlMap): () => void {
  const check = () => void checkCartography(map).catch(() => undefined);
  const due = () => Date.now() - (useCartoStore.getState().checkedAt ?? 0) > CHECK_EVERY_MS;
  const visible = () => document.visibilityState === 'visible' && navigator.onLine && due() && check();
  const t = setInterval(visible, 15 * 60_000);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('online', check);
  check();
  return () => {
    clearInterval(t);
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('online', check);
  };
}
