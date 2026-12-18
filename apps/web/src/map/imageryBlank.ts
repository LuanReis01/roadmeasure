/**
 * Imagem em branco da DGT: o serviço responde "200, image/jpeg", mas sem conteúdo (falha parcial de
 * 18/12/2026, de Santarém para sul; também no mar, fora da cobertura). Como não há erro, o mapa
 * ficava branco sem explicação. Aqui os mosaicos passam por um protocolo próprio do MapLibre, que
 * regista os que vêm em branco; o pedido à rede é o mesmo (o service worker e as áreas guardadas
 * continuam a reconhecê-lo).
 */
import maplibregl, { type Map as MlMap, type RasterSourceSpecification } from 'maplibre-gl';

const PROTOCOL = 'rmimg';
const WORLD = 2 * Math.PI * 6378137;

/**
 * JPEG de uma só cor: um mosaico de 512×512 sem conteúdo tem 1,8 KB; uma fotografia tem dezenas.
 * Igual a isBlankJpeg em src/pwa/swLogic.ts (test/imagem-em-branco.test.ts).
 */
export const isBlankJpeg = (b: Uint8Array) => b.length < 3000 && b[0] === 0xff && b[1] === 0xd8;

/** Serviço e posição z/x/y de um pedido WMS (BBOX em EPSG:3857). */
export function tileKey(url: string): string | null {
  const box = /[?&]BBOX=([^&]+)/i.exec(url)?.[1].split(',').map(Number);
  if (box?.length !== 4 || box.some((v) => !Number.isFinite(v))) return null;
  const size = box[2] - box[0];
  return `${url.split('?')[0]}|${Math.round(Math.log2(WORLD / size))}/${Math.round((box[0] + WORLD / 2) / size)}/${Math.round((WORLD / 2 - box[3]) / size)}`;
}

/** Mosaicos em branco recebidos nesta sessão. */
export const blankTiles = new Set<string>();

/** O mosaico que cobre este ponto, ao zoom do mapa, veio em branco? */
export function blankAt(service: string, [lng, lat]: [number, number], zoom: number): boolean {
  const z = Math.min(20, Math.round(zoom)); // arredondamento do MapLibre para imagens de 512 px
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  return blankTiles.has(`${service}|${z}/${x}/${y}`);
}

export const serviceOf = (s: RasterSourceSpecification) => s.tiles![0].split('?')[0];

/** A maior parte do que se vê está em branco (centro e quatro pontos à volta). */
export function viewBlank(map: Pick<MlMap, 'getContainer' | 'unproject' | 'getZoom'>, service: string): boolean {
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  const at = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const;
  return at.filter(([x, y]) => blankAt(service, map.unproject([x * w, y * h]).toArray(), map.getZoom())).length >= 3;
}

export async function loadImagery(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal, credentials: 'omit' });
  if (!res.ok) throw new Error(`Imagem da DGT: HTTP ${res.status}`);
  const data = await res.arrayBuffer();
  const key = tileKey(url);
  if (key) {
    if (isBlankJpeg(new Uint8Array(data))) blankTiles.add(key);
    else blankTiles.delete(key);
  }
  return data;
}

/** Fonte de imagem com os mosaicos a passar por este controlo. */
export function watchedSource(s: RasterSourceSpecification): RasterSourceSpecification {
  maplibregl.addProtocol(PROTOCOL, async (p, abort) => ({ data: await loadImagery(p.url.slice(PROTOCOL.length + 3), abort.signal) }));
  return { ...s, tiles: s.tiles!.map((t) => `${PROTOCOL}://${t}`) };
}
