/**
 * E11 — Correspondência de um percurso GPS com a rede de estradas (map matching), como geometria
 * DERIVADA: nunca substitui as posições recebidas nem a trajetória filtrada.
 *
 * Método: modelo de Markov escondido simples (Viterbi), como em Newson & Krumm (2009):
 *  - candidatos: a posição mais próxima em cada linha da rede até um raio que depende da precisão
 *    declarada do ponto;
 *  - emissão: gaussiana na distância do ponto ao candidato (σ = precisão declarada, mínimo 5 m);
 *  - transição: penaliza a diferença entre o caminho pela rede e a distância em linha reta.
 *
 * Regras de prudência (é preferível NÃO ajustar a ajustar mal):
 *  - um ponto sem candidatos, ou sem caminho plausível pela rede, corta a cadeia → não ajustado;
 *  - um ponto em que outra estrada é quase tão provável → "ambíguo", fica a posição filtrada;
 *  - troços ajustados com menos de `minRun` pontos não são ajustados.
 * Limitações: a rede só tem as estradas fornecidas (RRN, sem ruas municipais) e não conhece sentidos.
 */
import type { LonLat } from './crs';
import { geodesicDistance, polylineLength } from './geodesic';
import type { RoadGraph } from './roadRoute';

export const MATCH_VERSION = 1;

export interface MatchPoint {
  lonLat: LonLat;
  /** Precisão declarada (m); null = desconhecida. */
  accuracy: number | null;
}

export interface MatchOptions {
  /** Raio mínimo de procura de candidatos (m). */
  radius?: number;
  /** Raio máximo, mesmo com precisão declarada pior (m). */
  maxRadius?: number;
  maxCandidates?: number;
  /** Só se considera um ponto a cada `minStep` metros (os outros seguem o troço). */
  minStep?: number;
  /** Escala (m) da penalização da diferença rede vs. linha reta. */
  beta?: number;
  /** Diferença mínima de log-verosimilhança para a melhor estrada ser considerada certa. */
  ambiguity?: number;
  /** Troços ajustados mais curtos (em pontos considerados) ficam por ajustar. */
  minRun?: number;
}

export type MatchStatus = 'ajustado' | 'ambiguo' | 'nao-ajustado';

export interface MatchSegment {
  status: MatchStatus;
  /** Índices (no percurso fornecido) do primeiro e do último ponto do troço. */
  from: number;
  to: number;
  coords: LonLat[];
  /** Estradas percorridas (só nos troços ajustados). */
  refs: string[];
  reason: string | null;
}

export interface MatchResult {
  version: number;
  segments: MatchSegment[];
  /** Fração dos pontos considerados que foi ajustada. */
  matchedShare: number;
  /** Distância média e máxima (m) dos pontos ajustados à estrada. */
  meanOffset: number | null;
  maxOffset: number | null;
  /** Comprimento (m) da geometria ajustada e do percurso considerado. */
  matchedLength: number;
  inputLength: number;
  refs: string[];
}

interface Cand {
  line: number;
  segment: number;
  point: LonLat;
  distance: number;
  emis: number;
}

const DEFAULTS: Required<MatchOptions> = { radius: 25, maxRadius: 60, maxCandidates: 4, minStep: 15, beta: 8, ambiguity: 2, minRun: 3 };

export function matchTrack<P>(graph: RoadGraph<P>, input: MatchPoint[], options: MatchOptions = {}): MatchResult {
  const o = { ...DEFAULTS, ...options };
  // 1) pontos considerados (um a cada minStep m; o primeiro e o último sempre)
  const keep: number[] = [];
  for (let i = 0; i < input.length; i++) {
    if (!keep.length || i === input.length - 1 || geodesicDistance(input[keep[keep.length - 1]].lonLat, input[i].lonLat) >= o.minStep) keep.push(i);
  }
  if (keep.length >= 2 && keep[keep.length - 1] === keep[keep.length - 2]) keep.pop();

  // 2) candidatos
  const cands: Cand[][] = keep.map((i) => {
    const p = input[i];
    const sigma = Math.max(5, p.accuracy ?? 10);
    const r = Math.min(o.maxRadius, Math.max(o.radius, 2 * (p.accuracy ?? 0)));
    return graph.index.nearestPerLine(p.lonLat, r, o.maxCandidates).map((h) => ({
      line: h.lineIndex,
      segment: h.segment,
      point: h.point,
      distance: h.distance,
      emis: -0.5 * (h.distance / sigma) ** 2,
    }));
  });

  // duas faixas da mesma estrada não são ambiguidade (a estrada é a mesma); estradas diferentes são
  const otherRoad = (x: Cand, y: Cand) => {
    if (x.line === y.line) return false;
    const rx = graph.refOfLine(x.line);
    const ry = graph.refOfLine(y.line);
    return !rx || !ry || rx !== ry;
  };

  // 3) Viterbi por cadeias (uma cadeia termina num ponto sem candidatos ou sem transição plausível)
  const n = keep.length;
  const chosen: (number | null)[] = new Array(n).fill(null);
  const ambiguous: boolean[] = new Array(n).fill(false);
  const paths: (LonLat[] | null)[] = new Array(n).fill(null); // caminho do ponto k-1 ao k (pela rede)
  const reasons: (string | null)[] = new Array(n).fill(null);

  let k = 0;
  while (k < n) {
    if (!cands[k].length) {
      reasons[k] = 'sem estrada da rede por perto';
      k++;
      continue;
    }
    // cadeia a partir de k
    let score = cands[k].map((c) => c.emis);
    const back: number[][] = [[]];
    const routes: (LonLat[] | null)[][][] = [[]];
    const start = k;
    let end = k;
    for (let j = k + 1; j < n; j++) {
      if (!cands[j].length) break;
      const a = input[keep[j - 1]].lonLat;
      const b = input[keep[j]].lonLat;
      const straight = geodesicDistance(a, b);
      const next: number[] = [];
      const bk: number[] = [];
      const rt: (LonLat[] | null)[][] = [];
      for (let cj = 0; cj < cands[j].length; cj++) {
        const B = cands[j][cj];
        let best = -Infinity;
        let arg = -1;
        rt[cj] = [];
        for (let ci = 0; ci < cands[j - 1].length; ci++) {
          if (score[ci] === -Infinity) continue;
          const A = cands[j - 1][ci];
          const path = graph.route(A, B, straight * 2 + 100);
          rt[cj][ci] = path;
          if (!path) continue;
          const len = polylineLength(path);
          const s = score[ci] + B.emis - Math.abs(len - straight) / o.beta;
          if (s > best) {
            best = s;
            arg = ci;
          }
        }
        next.push(best);
        bk.push(arg);
      }
      if (next.every((v) => v === -Infinity)) {
        reasons[j] = 'sem caminho plausível pela rede desde o ponto anterior';
        break;
      }
      // ambiguidade: outra estrada quase tão provável neste ponto
      const order = next.map((v, i) => [v, i] as const).sort((x, y) => y[0] - x[0]);
      if (order.length > 1 && order[1][0] > -Infinity && otherRoad(cands[j][order[0][1]], cands[j][order[1][1]]) && order[0][0] - order[1][0] < o.ambiguity) ambiguous[j] = true;
      score = next;
      back.push(bk);
      routes.push(rt);
      end = j;
    }
    // ambiguidade no primeiro ponto da cadeia (só emissão)
    {
      const e = cands[start].map((c) => c.emis).sort((x, y) => y - x);
      if (e.length > 1 && e[0] - e[1] < o.ambiguity && end === start) ambiguous[start] = true;
    }
    // reconstrução
    let ci = score.indexOf(Math.max(...score));
    for (let j = end; j >= start; j--) {
      chosen[j] = ci;
      if (j > start) {
        const prev = back[j - start][ci];
        paths[j] = routes[j - start][ci][prev] ?? null;
        ci = prev;
      }
    }
    // o primeiro ponto é ambíguo se o segundo o for (decide-se pela cadeia)
    if (end > start && ambiguous[start + 1]) ambiguous[start] = true;
    if (end === start && !reasons[start]) reasons[start] = 'ponto isolado (sem vizinhos ajustáveis)';
    if (end === start) chosen[start] = null;
    k = end + 1;
  }

  // 4) estado de cada ponto considerado
  const status: MatchStatus[] = keep.map((_, j) => (chosen[j] == null ? 'nao-ajustado' : ambiguous[j] ? 'ambiguo' : 'ajustado'));
  // corridas curtas de "ajustado" → não ajustado
  for (let j = 0; j < n; ) {
    let e = j;
    while (e + 1 < n && status[e + 1] === status[j]) e++;
    if (status[j] === 'ajustado' && e - j + 1 < o.minRun) for (let x = j; x <= e; x++) {
      status[x] = 'nao-ajustado';
      reasons[x] = reasons[x] ?? 'troço demasiado curto para ajustar com segurança';
    }
    j = e + 1;
  }

  // 5) troços
  const segments: MatchSegment[] = [];
  const offsets: number[] = [];
  for (let j = 0; j < n; ) {
    let e = j;
    while (e + 1 < n && status[e + 1] === status[j]) e++;
    const from = keep[j];
    const to = keep[e];
    if (status[j] === 'ajustado') {
      const coords: LonLat[] = [cands[j][chosen[j]!].point];
      for (let x = j + 1; x <= e; x++) {
        const p = paths[x];
        if (p && p.length) coords.push(...p.slice(1));
        else coords.push(cands[x][chosen[x]!].point);
      }
      for (let x = j; x <= e; x++) offsets.push(cands[x][chosen[x]!].distance);
      const clean = coords.filter((p, i) => i === 0 || p[0] !== coords[i - 1][0] || p[1] !== coords[i - 1][1]);
      segments.push({ status: 'ajustado', from, to, coords: clean, refs: graph.refsAlong(clean), reason: null });
    } else {
      const coords = input.slice(from, to + 1).map((p) => p.lonLat);
      const why = status[j] === 'ambiguo' ? 'outra estrada próxima é quase tão provável' : (reasons.slice(j, e + 1).find(Boolean) ?? 'sem correspondência segura');
      segments.push({ status: status[j], from, to, coords, refs: [], reason: why });
    }
    j = e + 1;
  }

  const matched = status.filter((s) => s === 'ajustado').length;
  const refs: string[] = [];
  for (const s of segments) for (const r of s.refs) if (refs[refs.length - 1] !== r) refs.push(r);
  return {
    version: MATCH_VERSION,
    segments,
    matchedShare: n ? matched / n : 0,
    meanOffset: offsets.length ? offsets.reduce((a, b) => a + b, 0) / offsets.length : null,
    maxOffset: offsets.length ? Math.max(...offsets) : null,
    matchedLength: segments.filter((s) => s.status === 'ajustado').reduce((a, s) => a + polylineLength(s.coords), 0),
    inputLength: polylineLength(input.map((p) => p.lonLat)),
    refs: [...new Set(refs)],
  };
}
