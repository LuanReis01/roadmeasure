/**
 * Estrada em que o utilizador está, a partir de posições GPS sucessivas (em tempo real).
 * Complementa o mapMatch.ts (E11), que ajusta um percurso já gravado.
 *
 * Cada estrada próxima recebe uma pontuação: distância face à precisão declarada, rumo face ao do
 * eixo e continuidade com as posições anteriores. Se a segunda estrada for quase tão provável, o
 * resultado é "ambíguo": mostram-se as alternativas e nada é associado automaticamente.
 */
import type { LonLat } from './crs';
import { geodesicAzimuth } from './geodesic';

export interface RoadCandidate {
  /** Estrada (ou ramo): os candidatos com a mesma chave são a mesma estrada. */
  key: string;
  distance: number;
  /** Direção do eixo no ponto (graus). */
  bearing: number;
  /** Probabilidade à partida (log, ≤ 0): ex. um ramo é menos provável do que a estrada ao lado. */
  prior?: number;
}

export interface MatchFix {
  accuracy: number;
  /** Rumo do deslocamento (graus), só em movimento. */
  heading: number | null;
}

export type MatchConfidence = 'alta' | 'média' | 'baixa';

export interface RoadMatch {
  /** Estrada associada, ou null se for ambíguo ou não houver estrada. */
  key: string | null;
  ambiguous: boolean;
  confidence: MatchConfidence | null;
  /** Por ordem de probabilidade; probabilidades relativas entre as estradas próximas. */
  options: { key: string; distance: number; p: number }[];
}

export interface RoadMatchState {
  scores: Map<string, number>;
  /** Estrada escolhida pelo utilizador, até se afastar dela. */
  chosen: string | null;
}

export const emptyMatch = (): RoadMatchState => ({ scores: new Map(), chosen: null });

/** Diferença mínima de pontuação (log-verosimilhança) para associar sem perguntar. */
const MARGIN = 2;
/** Peso do passado: a vantagem acumulada fica limitada a ~3 posições. */
const MEMORY = 0.7;

export const headingGap = (a: number, b: number) => {
  const d = Math.abs((((a - b) % 180) + 180) % 180); // um eixo pode ser percorrido nos dois sentidos
  return Math.min(d, 180 - d);
};

export function matchRoad(state: RoadMatchState, fix: MatchFix, cands: RoadCandidate[]): { state: RoadMatchState; match: RoadMatch } {
  const sigma = Math.max(5, fix.accuracy);
  const best = new Map<string, { s: number; distance: number }>();
  for (const c of cands) {
    let s = (c.prior ?? 0) - 0.5 * (c.distance / sigma) ** 2;
    if (fix.heading !== null) s -= 0.5 * Math.min(3, headingGap(fix.heading, c.bearing) / 20) ** 2;
    const cur = best.get(c.key);
    if (!cur || s > cur.s) best.set(c.key, { s, distance: Math.min(c.distance, cur?.distance ?? Infinity) });
    else cur.distance = Math.min(cur.distance, c.distance);
  }
  if (!best.size) return { state: emptyMatch(), match: { key: null, ambiguous: false, confidence: null, options: [] } };
  const floor = Math.min(0, ...state.scores.values());
  const scores = new Map<string, number>();
  for (const [k, b] of best) scores.set(k, b.s + MEMORY * (state.scores.get(k) ?? (state.scores.size ? floor : 0)));
  const top = Math.max(...scores.values());
  for (const [k, v] of scores) scores.set(k, Math.max(-12, v - top)); // relativo ao melhor
  const z = [...scores.values()].reduce((a, v) => a + Math.exp(v), 0);
  const options = [...scores].map(([key, v]) => ({ key, distance: best.get(key)!.distance, p: Math.exp(v) / z })).sort((a, b) => b.p - a.p);

  const chosen = state.chosen && best.has(state.chosen) ? state.chosen : null;
  const gap = options.length > 1 ? -scores.get(options[1].key)! : Infinity;
  const ambiguous = !chosen && gap < MARGIN;
  const key = chosen ?? (ambiguous ? null : options[0].key);
  let confidence: MatchConfidence | null = null;
  if (key) {
    const d = best.get(key)!.distance;
    confidence = fix.accuracy > 30 || d > 2 * sigma ? 'baixa' : (chosen || gap > 4) && fix.accuracy <= 12 && d <= 20 ? 'alta' : 'média';
  }
  return { state: { scores, chosen }, match: { key, ambiguous, confidence, options } };
}

/** Sentido em que se circula face aos PK (null: parado, ou rumo quase perpendicular ao eixo). */
export function travelDirection(heading: number | null, increasingBearing: number): 'crescente' | 'decrescente' | null {
  if (heading === null) return null;
  const d = Math.abs((((heading - increasingBearing) % 360) + 540) % 360 - 180);
  return d < 60 ? 'crescente' : d > 120 ? 'decrescente' : null;
}

export const segmentBearing = (coords: LonLat[], segment: number) => geodesicAzimuth(coords[segment], coords[segment + 1]);
