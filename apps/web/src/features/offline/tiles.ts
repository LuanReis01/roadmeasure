/**
 * E12 / D5 — mosaicos das áreas guardadas para uso sem rede (funções puras, testadas).
 *
 * Só a imagem da DGT é descarregada por área (D5: ortofotos sem restrições declaradas, com limite).
 * O mapa vetorial OpenFreeMap NÃO é descarregado em massa: fica só o que já foi visto.
 * Os URL gerados aqui são exatamente os que o MapLibre pede ({bbox-epsg-3857}), para que o
 * service worker os encontre sem tradução.
 */
import { geodesicDestination, geodesicDistance, type LonLat } from '@roadmeasure/geo';

export interface TileXYZ {
  z: number;
  x: number;
  y: number;
}

/** Limites (D5): por área, em conjunto e reserva de espaço para os dados de campo. */
export const OFFLINE_LIMITS = {
  /** mosaicos por área (≈ 150 MB à média medida) */
  maxTilesPerArea: 2500,
  /** total de todas as áreas */
  maxTotalBytes: 600e6,
  /** nunca deixar menos do que isto livre (GPS, medições, fotografias, fila de envio) */
  reserveBytes: 300e6,
  /** tamanho médio medido (DGT, 512 px JPEG, z14–z19: 30–95 kB) */
  estTileBytes: 60e3,
  minZoom: 12,
  maxZoom: 19,
  /** largura máxima de um retângulo (km), para evitar áreas enormes */
  maxRectKm: 15,
  /** corredor de estrada: distância máxima ao eixo (m) */
  maxBufferM: 300,
} as const;

// mesma aritmética do MapLibre (getTileBBox/getMercCoords) — o texto do URL tem de coincidir
function mercCoords(x: number, y: number, z: number): [number, number] {
  const resolution = (2 * Math.PI * 6378137) / 256 / Math.pow(2, z);
  return [x * resolution - (2 * Math.PI * 6378137) / 2.0, y * resolution - (2 * Math.PI * 6378137) / 2.0];
}
export function tileBBox(x: number, y: number, z: number): string {
  y = Math.pow(2, z) - y - 1;
  const min = mercCoords(x * 256, y * 256, z);
  const max = mercCoords((x + 1) * 256, (y + 1) * 256, z);
  return min[0] + ',' + min[1] + ',' + max[0] + ',' + max[1];
}

/** URL do mosaico a partir do modelo da fonte (com {bbox-epsg-3857}). */
export const tileUrl = (template: string, t: TileXYZ) => template.replace(/{bbox-epsg-3857}/g, tileBBox(t.x, t.y, t.z));

export function lonLatToTile([lon, lat]: LonLat, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const la = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const s = Math.sin((la * Math.PI) / 180);
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

export type BBox = [number, number, number, number]; // oeste, sul, este, norte

export function tilesForBBox([w, s, e, n]: BBox, z: number): TileXYZ[] {
  const a = lonLatToTile([w, n], z);
  const b = lonLatToTile([e, s], z);
  const out: TileXYZ[] = [];
  for (let x = a.x; x <= b.x; x++) for (let y = a.y; y <= b.y; y++) out.push({ z, x, y });
  return out;
}

/** Mosaicos a menos de `bufferM` do eixo (amostragem do eixo e da envolvente de cada amostra). */
export function tilesForCorridor(coords: LonLat[], bufferM: number, z: number, seen = new Set<string>()): TileXYZ[] {
  const out: TileXYZ[] = [];
  const add = (t: TileXYZ) => {
    const k = `${t.x}/${t.y}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(t);
    }
  };
  const step = Math.max(5, bufferM / 2);
  const box = (p: LonLat) => {
    const n = geodesicDestination(p, 0, bufferM)[1];
    const s = geodesicDestination(p, 180, bufferM)[1];
    const e = geodesicDestination(p, 90, bufferM)[0];
    const w = geodesicDestination(p, 270, bufferM)[0];
    tilesForBBox([w, s, e, n], z).forEach(add);
  };
  for (let i = 0; i < coords.length; i++) {
    box(coords[i]);
    if (i === coords.length - 1) break;
    const d = geodesicDistance(coords[i], coords[i + 1]);
    for (let a = step; a < d; a += step) {
      const f = a / d;
      box([coords[i][0] + (coords[i + 1][0] - coords[i][0]) * f, coords[i][1] + (coords[i + 1][1] - coords[i][1]) * f]);
    }
  }
  return out;
}

/** Corredores de várias linhas (e pontos) sem mosaicos repetidos. */
export function tilesForLines(lines: LonLat[][], bufferM: number, z: number): TileXYZ[] {
  const seen = new Set<string>();
  return lines.flatMap((l) => tilesForCorridor(l, bufferM, z, seen));
}

export interface AreaGeometry {
  kind: 'retangulo' | 'estrada' | 'levantamento';
  /** retângulo */
  bbox?: BBox;
  /** corredor: eixo e distância ao eixo */
  coords?: LonLat[];
  bufferM?: number;
  /** levantamento: linhas e pontos (linhas de um vértice) dos dados guardados */
  lines?: LonLat[][];
  minZoom: number;
  maxZoom: number;
}

/** Todos os mosaicos de uma área (determinístico: a mesma área dá sempre a mesma lista). */
export function areaTiles(g: AreaGeometry): TileXYZ[] {
  const out: TileXYZ[] = [];
  for (let z = g.minZoom; z <= g.maxZoom; z++) {
    if (g.kind === 'retangulo' && g.bbox) out.push(...tilesForBBox(g.bbox, z));
    else if (g.kind === 'estrada' && g.coords?.length) out.push(...tilesForCorridor(g.coords, g.bufferM ?? 100, z));
    else if (g.kind === 'levantamento' && g.lines?.length) out.push(...tilesForLines(g.lines, g.bufferM ?? 100, z));
  }
  return out;
}

export const bboxWidthKm = ([w, s, e, n]: BBox) => Math.max(geodesicDistance([w, (s + n) / 2], [e, (s + n) / 2]), geodesicDistance([w, s], [w, n])) / 1000;

export interface AreaCheck {
  tiles: number;
  estBytes: number;
  /** motivos para recusar (vazio = pode descarregar) */
  errors: string[];
  warnings: string[];
}

/**
 * Verifica uma área antes de descarregar: limites por área e totais, espaço livre do aparelho
 * (com reserva para os dados de campo) e ligação móvel/poupança de dados.
 */
export function checkArea(
  g: AreaGeometry,
  ctx: { otherAreasBytes: number; quota: number | null; usage: number | null; cellular?: boolean; saveData?: boolean; avgTileBytes?: number | null },
): AreaCheck {
  const L = OFFLINE_LIMITS;
  const errors: string[] = [];
  const warnings: string[] = [];
  if (g.minZoom < L.minZoom || g.maxZoom > L.maxZoom || g.minZoom > g.maxZoom) errors.push(`Níveis de pormenor fora do permitido (${L.minZoom}–${L.maxZoom}).`);
  if (g.kind === 'retangulo' && g.bbox && bboxWidthKm(g.bbox) > L.maxRectKm) errors.push(`Área demasiado grande (máx. ${L.maxRectKm} km de lado): aproximar o mapa ou usar o corredor de uma estrada.`);
  if (g.kind !== 'retangulo' && (g.bufferM ?? 0) > L.maxBufferM) errors.push(`Distância ao eixo demasiado grande (máx. ${L.maxBufferM} m).`);
  const tiles = errors.length ? 0 : areaTiles(g).length;
  const per = ctx.avgTileBytes && ctx.avgTileBytes > 0 ? ctx.avgTileBytes : L.estTileBytes;
  const estBytes = tiles * per;
  if (!errors.length && tiles === 0) errors.push('A área não tem mosaicos.');
  if (tiles > L.maxTilesPerArea) errors.push(`${tiles} mosaicos — o limite por área é ${L.maxTilesPerArea}. Reduzir a área ou o pormenor máximo.`);
  if (ctx.otherAreasBytes + estBytes > L.maxTotalBytes)
    errors.push(`Ultrapassa o limite total das áreas guardadas (${Math.round(L.maxTotalBytes / 1e6)} MB). Apagar áreas que já não sejam precisas.`);
  if (ctx.quota != null && ctx.usage != null && ctx.quota - ctx.usage - estBytes < L.reserveBytes)
    errors.push(`Espaço livre insuficiente: é preciso deixar pelo menos ${Math.round(L.reserveBytes / 1e6)} MB para percursos, medições e fotografias.`);
  if (ctx.cellular) warnings.push('Ligação móvel: a descarga usa dados do tarifário. Preferir Wi-Fi.');
  if (ctx.saveData) warnings.push('O aparelho está em modo de poupança de dados.');
  return { tiles, estBytes, errors, warnings };
}
