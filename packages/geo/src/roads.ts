/**
 * Identificação de estradas portuguesas (Plano Rodoviário Nacional).
 * A = Autoestrada, IP = Itinerário Principal, IC = Itinerário Complementar,
 * EN = Estrada Nacional, ER = Estrada Regional, EM/CM = Municipal.
 */
export type RoadClass = 'A' | 'IP' | 'IC' | 'EN' | 'ER' | 'EM' | 'OUTRA';

export const ROAD_CLASS_LABEL: Record<RoadClass, string> = {
  A: 'Autoestrada',
  IP: 'Itinerário Principal',
  IC: 'Itinerário Complementar',
  EN: 'Estrada Nacional',
  ER: 'Estrada Regional',
  EM: 'Estrada Municipal',
  OUTRA: 'Outra',
};

/**
 * Normaliza a designação de uma estrada: "a 1" → "A1", "N 1" / "E.N. 1" → "EN1",
 * "ip-3" → "IP3", "EN 268-2" → "EN268-2", "R 2" → "ER2". Devolve null se não reconhecer.
 */
export function normalizeRoadRef(input: string): string | null {
  const s = input
    .trim()
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/\s+/g, '');
  const m = s.match(/^(A|AE|IP|IC|EN|N|ER|R|EM|M|CM)-?(\d+)([A-Z]?)(-\d+)?$/);
  if (!m) return null;
  let prefix = m[1];
  if (prefix === 'AE') prefix = 'A';
  if (prefix === 'N') prefix = 'EN';
  if (prefix === 'R') prefix = 'ER';
  if (prefix === 'M') prefix = 'EM';
  return `${prefix}${Number(m[2])}${m[3]}${m[4] ?? ''}`;
}

export function classifyRoadRef(ref: string): RoadClass {
  const n = normalizeRoadRef(ref);
  if (!n) return 'OUTRA';
  const p = n.match(/^[A-Z]+/)![0];
  if (p === 'A' || p === 'IP' || p === 'IC' || p === 'EN' || p === 'ER' || p === 'EM') return p;
  if (p === 'CM') return 'EM';
  return 'OUTRA';
}

/** Verdadeiro se o texto parecer uma designação de estrada (para encaminhar a pesquisa). */
export function looksLikeRoadRef(input: string): boolean {
  return normalizeRoadRef(input) !== null;
}

export type BBox = [minLon: number, minLat: number, maxLon: number, maxLat: number];

type Position = number[];
type LineGeometry =
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] };

/** Caixa envolvente de uma ou várias geometrias lineares. */
export function bboxOfLines(geoms: LineGeometry[]): BBox | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const visit = (p: Position) => {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  };
  for (const g of geoms) {
    if (g.type === 'LineString') g.coordinates.forEach(visit);
    else g.coordinates.forEach((l) => l.forEach(visit));
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}
