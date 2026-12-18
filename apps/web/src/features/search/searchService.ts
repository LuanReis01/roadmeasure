import { formatPk, normalizeRoadRef, parseCoordinateQuery, parsePkQuery, type BBox } from '@roadmeasure/geo';
import { usePkStore } from '../pk/pkStore';
import { QUALITY_LABEL } from '../pk/pkEngine';

export type SearchResult =
  | { kind: 'coord'; label: string; sublabel: string; lonLat: [number, number] }
  | { kind: 'pk'; label: string; sublabel: string; lonLat: [number, number] }
  | { kind: 'road'; label: string; sublabel: string; ref: string; bbox: BBox }
  | { kind: 'place'; label: string; sublabel: string; lonLat: [number, number]; bbox?: BBox };

interface RrnIndexEntry {
  ref: string;
  cat: string;
  cls: string;
  bbox: BBox;
  segments: number;
}

let rrnIndex: Promise<RrnIndexEntry[]> | null = null;

export function loadRrnIndex(): Promise<RrnIndexEntry[]> {
  rrnIndex ??= fetch(`${import.meta.env.BASE_URL}data/rrn-index.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<{ roads: RrnIndexEntry[] }>;
    })
    .then((j) => j.roads)
    .catch((e) => {
      rrnIndex = null; // permite nova tentativa
      throw e;
    });
  return rrnIndex;
}

/** Pesquisa na rede oficial IP por designação. Exata primeiro, depois prefixos (ex.: "EN12" → EN12, EN120…). */
export async function searchRoads(query: string, limit = 6): Promise<SearchResult[]> {
  const ref = normalizeRoadRef(query);
  if (!ref) return [];
  const roads = await loadRrnIndex();
  const exact = roads.filter((r) => r.ref === ref);
  const prefix = roads.filter((r) => r.ref !== ref && r.ref.startsWith(ref)).slice(0, limit - exact.length);
  return [...exact, ...prefix].map((r) => ({
    kind: 'road',
    label: r.ref,
    sublabel: `${r.cat} · Rede Rodoviária Nacional (IP)`,
    ref: r.ref,
    bbox: r.bbox,
  }));
}

/** A mesma estrada com outra classe: a placa pode dizer N240 e a rede da IP chamar-lhe ER240. */
function sameNumber(road: string): string[] {
  const m = road.match(/^(EN|ER|EM)(\d.*)$/);
  return m ? ['EN', 'ER', 'EM'].filter((p) => p !== m[1]).map((p) => p + m[2]) : [];
}

/** Localiza "estrada + PK" nos dados de PK ativos. Nunca devolve posições inventadas. */
export async function searchPk(road: string, pk: number): Promise<SearchResult> {
  let { engine } = usePkStore.getState();
  if (!engine) {
    await usePkStore.getState().refresh();
    engine = usePkStore.getState().engine;
  }
  if (!engine) throw new Error('Dados de PK indisponíveis.');
  let hit = engine.findPk(road, pk);
  let name = road;
  for (const other of hit ? [] : sameNumber(road)) {
    hit = engine.findPk(other, pk);
    name = other;
    if (hit) break;
  }
  if (hit) {
    return {
      kind: 'pk',
      label: `${name} — PK ${formatPk(pk)}`,
      sublabel: `${name === road ? '' : `Na rede da IP, a ${road} chama-se aqui ${name} · `}${QUALITY_LABEL[hit.result.quality]} · ${hit.result.sourceName}`,
      lonLat: hit.point,
    };
  }
  const ranges = engine.routes.filter((r) => r.road === road).map((r) => `${formatPk(r.pkMin)}–${formatPk(r.pkMax)}`);
  throw new Error(
    ranges.length
      ? `PK ${formatPk(pk)} fora dos troços com dados de PK da ${road} (${ranges.join(', ')}).`
      : `Sem dados de PK para a ${road}. Importe dados autorizados ou defina referências manuais.`,
  );
}

// ——— Nominatim (OSM). Política de uso: máx. 1 pedido/s, sem pesquisa automática a cada tecla. ———
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
let lastNominatim = 0;

interface NominatimItem {
  display_name: string;
  lat: string;
  lon: string;
  type: string;
  category?: string;
  boundingbox?: [string, string, string, string]; // [south, north, west, east]
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const wait = lastNominatim + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatim = Date.now();
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    countrycodes: 'pt',
    limit: '8',
    'accept-language': 'pt-PT',
  });
  const res = await fetch(`${NOMINATIM}?${params}`, { signal });
  if (!res.ok) throw new Error(`Pesquisa indisponível (HTTP ${res.status})`);
  const items = (await res.json()) as NominatimItem[];
  return items.map((i) => {
    const [first, ...rest] = i.display_name.split(', ');
    const bb = i.boundingbox?.map(Number);
    return {
      kind: 'place',
      label: first,
      sublabel: rest.slice(0, 3).join(', '),
      lonLat: [Number(i.lon), Number(i.lat)],
      bbox: bb ? [bb[2], bb[0], bb[3], bb[1]] : undefined,
    } satisfies SearchResult;
  });
}

/**
 * Pesquisa unificada: coordenadas → estrada oficial → localidade/morada.
 */
export async function search(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const coord = parseCoordinateQuery(q);
  if (coord) {
    const [lon, lat] = coord.lonLat;
    const src = { decimal: 'Graus decimais', dms: 'Graus, minutos, segundos', 'pt-tm06': 'PT-TM06 (EPSG:3763)' }[coord.source];
    return [
      {
        kind: 'coord',
        label: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
        sublabel: `${src}${coord.swapped ? ' · ordem lon/lat corrigida' : ''}`,
        lonLat: coord.lonLat,
      },
    ];
  }
  const pkq = parsePkQuery(q);
  if (pkq) return [await searchPk(pkq.road, pkq.pk)];
  const roads = await searchRoads(q).catch(() => []);
  if (roads.length) return roads;
  return searchPlaces(q, signal);
}
