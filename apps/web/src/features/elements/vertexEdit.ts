/**
 * E9 — edição dos vértices de um elemento linear (funções puras, testadas): mover, inserir no
 * ponto médio de um troço e apagar (uma linha fica sempre com pelo menos 2 pontos).
 * Nunca alteram a lista recebida (devolvem uma cópia).
 */
import type { LonLat } from '@roadmeasure/geo';

export const MIN_LINE_POINTS = 2;

export function moveVertex(coords: LonLat[], i: number, ll: LonLat): LonLat[] {
  if (i < 0 || i >= coords.length) return coords;
  const out = coords.slice();
  out[i] = ll;
  return out;
}

/** Insere um vértice depois do índice `after` (no troço after → after+1). */
export function insertVertex(coords: LonLat[], after: number, ll: LonLat): LonLat[] {
  if (after < 0 || after >= coords.length - 1) return coords;
  return [...coords.slice(0, after + 1), ll, ...coords.slice(after + 1)];
}

export function deleteVertex(coords: LonLat[], i: number): LonLat[] {
  if (coords.length <= MIN_LINE_POINTS || i < 0 || i >= coords.length) return coords;
  return coords.filter((_, k) => k !== i);
}

/** Pontos médios de cada troço (para inserir vértices): `i` = índice do vértice inicial do troço. */
export function midpoints(coords: LonLat[]): { i: number; at: LonLat }[] {
  const out: { i: number; at: LonLat }[] = [];
  for (let i = 0; i < coords.length - 1; i++) out.push({ i, at: [(coords[i][0] + coords[i + 1][0]) / 2, (coords[i][1] + coords[i + 1][1]) / 2] });
  return out;
}

export const sameLine = (a: LonLat[], b: LonLat[]) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);
