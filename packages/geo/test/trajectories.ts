/**
 * Trajetórias de referência sintéticas (E3): caminho verdadeiro conhecido + posições GPS simuladas
 * com ruído correlacionado no tempo (como a deriva de um recetor real), com semente fixa para os
 * resultados serem reprodutíveis. NÃO substituem a validação em campo (E15).
 */
import {
  buildTrackGeometry,
  filterTrack,
  stationaryFalseDistance,
  trackErrorMetrics,
  type LonLat,
  type RawFix,
  type TrackFilterOptions,
  type TrackPoint,
} from '../src';

const ORIGIN: LonLat = [-8.5, 40.2];
const R = 6_371_008.8;
const K = Math.PI / 180;
const toLonLat = (x: number, y: number): LonLat => [ORIGIN[0] + x / (R * Math.cos(ORIGIN[1] * K)) / K, ORIGIN[1] + y / R / K];

/** Gerador pseudoaleatório com semente (mulberry32) e normal (Box–Muller). */
function rng(seed: number) {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const n = () => Math.sqrt(-2 * Math.log(u() || 1e-12)) * Math.cos(2 * Math.PI * u());
  return { u, n };
}

/** Troço do caminho: segue até (x, y) a `speed` m/s, ou fica parado `wait` s. */
export type Leg = { to: [number, number]; speed: number } | { wait: number };

export interface Scenario {
  name: string;
  mode: 'pe' | 'carro';
  legs: Leg[];
  /** Precisão declarada (m) e desvio do erro por eixo = acc/2. */
  acc: number;
  /** Correlação do erro de uma posição para a seguinte (0–1). */
  rho?: number;
  /** O aparelho declara velocidade e rumo. */
  withSpeed: boolean;
  /** Intervalos (s desde o início) sem posições (perda de sinal). */
  outages?: [number, number][];
  seed: number;
}

export interface Simulated {
  fixes: RawFix[];
  truth: LonLat[];
  /** Intervalos de hora (ms) em que se está parado. */
  still: [number, number][];
  /** Distância verdadeira percorrida durante as perdas de sinal (não contada: lacuna). */
  excluded: number;
}

const T0 = Date.UTC(2026, 11, 15, 10, 0, 0);

export function simulate(sc: Scenario): Simulated {
  const r = rng(sc.seed);
  const rho = sc.rho ?? 0.95;
  const sigma = sc.acc / 2;
  let pos: [number, number] = [0, 0];
  const truth: LonLat[] = [toLonLat(0, 0)];
  const still: [number, number][] = [];
  // amostras verdadeiras a 1 Hz
  const samples: { x: number; y: number; v: number; hdg: number | null }[] = [];
  for (const leg of sc.legs) {
    if ('wait' in leg) {
      const t0 = samples.length;
      for (let k = 0; k < leg.wait; k++) samples.push({ x: pos[0], y: pos[1], v: 0, hdg: null });
      still.push([T0 + t0 * 1000, T0 + (samples.length - 1) * 1000]);
      continue;
    }
    const [tx, ty] = leg.to;
    const dx = tx - pos[0];
    const dy = ty - pos[1];
    const len = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.round(len / leg.speed));
    const hdg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    for (let k = 1; k <= steps; k++) samples.push({ x: pos[0] + (dx * k) / steps, y: pos[1] + (dy * k) / steps, v: leg.speed, hdg });
    pos = [tx, ty];
    truth.push(toLonLat(tx, ty));
  }
  let excluded = 0;
  for (const [a, b] of sc.outages ?? []) {
    const p = samples[Math.max(0, a - 1)];
    const q = samples[Math.min(samples.length - 1, b)];
    excluded += Math.hypot(q.x - p.x, q.y - p.y);
  }
  let ex = r.n() * sigma;
  let ey = r.n() * sigma;
  const fixes: RawFix[] = [];
  samples.forEach((s, k) => {
    ex = rho * ex + Math.sqrt(1 - rho * rho) * sigma * r.n();
    ey = rho * ey + Math.sqrt(1 - rho * rho) * sigma * r.n();
    if (sc.outages?.some(([a, b]) => k >= a && k < b)) return;
    const t = T0 + k * 1000;
    const [lon, lat] = toLonLat(s.x + ex, s.y + ey);
    const acc = Math.max(1, sc.acc * (0.85 + 0.3 * r.u()));
    fixes.push({
      t,
      lon,
      lat,
      acc,
      speed: sc.withSpeed ? Math.max(0, s.v + 0.15 * r.n()) : null,
      heading: sc.withSpeed && s.hdg !== null ? (s.hdg + 5 * r.n() + 360) % 360 : null,
      alt: null,
      rx: t + 300,
    });
  });
  return { fixes, truth, still, excluded };
}

export interface ScenarioResult {
  mean: number;
  median: number;
  p95: number;
  refLength: number;
  length: number;
  lengthDiff: number;
  lengthDiffPct: number;
  falseStill: number;
  used: number;
  received: number;
}

/** Aplica o filtro e mede a trajetória resultante. */
export function evaluate(sim: Simulated, opts: TrackFilterOptions): ScenarioResult {
  const dec = filterTrack(sim.fixes.map((f) => ({ ...f, part: 0 })), opts);
  const pts: TrackPoint[] = sim.fixes.map((f, k) => ({ ...f, seq: k, part: 0, status: dec[k].status, reason: dec[k].reason, gap: dec[k].gap, excluded: null, manual: null, orig: null }));
  const g = buildTrackGeometry(pts);
  const times = g.seqs.map((s) => sim.fixes[s].t);
  const m = trackErrorMetrics(sim.truth, g.coords, g.breaks);
  // referência "contada": sem o troço percorrido durante as perdas de sinal (lacunas não contadas)
  const refLength = m.refLength - sim.excluded;
  return {
    mean: m.mean,
    median: m.median,
    p95: m.p95,
    refLength,
    length: m.length,
    lengthDiff: m.length - refLength,
    lengthDiffPct: refLength > 0 ? ((m.length - refLength) / refLength) * 100 : NaN,
    falseStill: stationaryFalseDistance(g.coords, times, sim.still, g.breaks),
    used: g.coords.length,
    received: sim.fixes.length,
  };
}

/** Filtro original (sem regras adaptativas) vs adaptativo, para o mesmo cenário simulado. */
export function compareScenario(sc: Scenario, adaptiveOpts: TrackFilterOptions): { orig: ScenarioResult; adapt: ScenarioResult } {
  const sim = simulate(sc);
  const { adaptive: _a, ...orig } = adaptiveOpts;
  return { orig: evaluate(sim, orig), adapt: evaluate(sim, adaptiveOpts) };
}

/** Média de cada métrica sobre `n` sementes diferentes do mesmo cenário (resultados menos dependentes do acaso). */
export function averageOver(sc: Scenario, n: number, run: (s: Scenario) => { orig: ScenarioResult; adapt: ScenarioResult }) {
  const acc = { orig: [] as ScenarioResult[], adapt: [] as ScenarioResult[] };
  for (let k = 0; k < n; k++) {
    const r = run({ ...sc, seed: sc.seed * 1000 + k });
    acc.orig.push(r.orig);
    acc.adapt.push(r.adapt);
  }
  const avg = (xs: ScenarioResult[]): ScenarioResult => {
    const keys = Object.keys(xs[0]) as (keyof ScenarioResult)[];
    return Object.fromEntries(keys.map((k) => [k, xs.reduce((s, x) => s + (Number.isFinite(x[k]) ? x[k] : 0), 0) / xs.length])) as unknown as ScenarioResult;
  };
  const absDiff = (xs: ScenarioResult[]) => xs.reduce((s, x) => s + Math.abs(x.lengthDiff), 0) / xs.length;
  return { orig: { ...avg(acc.orig), absDiff: absDiff(acc.orig) }, adapt: { ...avg(acc.adapt), absDiff: absDiff(acc.adapt) } };
}

/** Caminho em ziguezague de quarteirões: `n` cantos de 90°, `side` m entre cantos. */
export function blocks(n: number, side: number, speed: number): Leg[] {
  const legs: Leg[] = [];
  let x = 0;
  let y = 0;
  for (let k = 0; k < n; k++) {
    if (k % 2 === 0) x += side;
    else y += side;
    legs.push({ to: [x, y], speed });
  }
  return legs;
}

/** Círculo (rotunda) de raio `r` m, percorrido a `speed` m/s, aproximado por `n` lados. */
export function circle(r: number, speed: number, n = 36): Leg[] {
  const legs: Leg[] = [];
  for (let k = 1; k <= n; k++) {
    const a = (2 * Math.PI * k) / n;
    legs.push({ to: [r * Math.sin(a), r - r * Math.cos(a)], speed });
  }
  return legs;
}

export const SCENARIOS: Scenario[] = [
  { name: 'Parado 2 min (sem velocidade, ±5 m)', mode: 'pe', legs: [{ wait: 120 }], acc: 5, withSpeed: false, seed: 1 },
  { name: 'Parado 2 min (sem velocidade, ±10 m)', mode: 'pe', legs: [{ wait: 120 }], acc: 10, withSpeed: false, seed: 2 },
  { name: 'Parado 2 min (com velocidade, ±5 m)', mode: 'pe', legs: [{ wait: 120 }], acc: 5, withSpeed: true, seed: 3 },
  { name: 'Caminhada lenta 0,5 m/s (sem velocidade)', mode: 'pe', legs: [{ to: [0, 60], speed: 0.5 }], acc: 5, withSpeed: false, seed: 4 },
  { name: 'Caminhada lenta 0,5 m/s (±10 m)', mode: 'pe', legs: [{ to: [0, 60], speed: 0.5 }], acc: 10, withSpeed: false, seed: 5 },
  { name: 'Caminhada normal 1,4 m/s', mode: 'pe', legs: [{ to: [200, 0], speed: 1.4 }], acc: 5, withSpeed: true, seed: 6 },
  { name: 'Corrida 3 m/s', mode: 'pe', legs: [{ to: [300, 0], speed: 3 }], acc: 5, withSpeed: true, seed: 7 },
  { name: 'Quarteirões (cantos de 90° a cada 20 m)', mode: 'pe', legs: blocks(10, 20, 1.4), acc: 8, withSpeed: true, seed: 8 },
  { name: 'Rotunda a pé (raio 12 m)', mode: 'pe', legs: circle(12, 1.4), acc: 5, withSpeed: true, seed: 9 },
  { name: 'Caminhada com paragem de 1 min (sem velocidade)', mode: 'pe', legs: [{ to: [80, 0], speed: 1.4 }, { wait: 60 }, { to: [160, 0], speed: 1.4 }], acc: 5, withSpeed: false, seed: 10 },
  { name: 'Caminhada com paragem de 1 min (com velocidade)', mode: 'pe', legs: [{ to: [80, 0], speed: 1.4 }, { wait: 60 }, { to: [160, 0], speed: 1.4 }], acc: 5, withSpeed: true, seed: 11 },
  { name: 'Sinal fraco urbano (±13 m)', mode: 'pe', legs: blocks(6, 40, 1.4), acc: 13, rho: 0.9, withSpeed: true, seed: 12 },
  { name: 'Perda de sinal 40 s', mode: 'pe', legs: [{ to: [200, 0], speed: 1.4 }], acc: 5, withSpeed: true, outages: [[60, 100]], seed: 13 },
  { name: 'Automóvel 50 km/h com curvas', mode: 'carro', legs: [{ to: [600, 0], speed: 14 }, { to: [900, 300], speed: 14 }, { to: [900, 800], speed: 14 }], acc: 8, withSpeed: true, seed: 14 },
  { name: 'Caminhada normal, ruído rápido (ρ = 0,8)', mode: 'pe', legs: [{ to: [200, 0], speed: 1.4 }], acc: 5, rho: 0.8, withSpeed: true, seed: 16 },
  { name: 'Automóvel em fila (parado 1 min)', mode: 'carro', legs: [{ to: [300, 0], speed: 10 }, { wait: 60 }, { to: [600, 0], speed: 10 }], acc: 8, withSpeed: false, seed: 15 },
];
