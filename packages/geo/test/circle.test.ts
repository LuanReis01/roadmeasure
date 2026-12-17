/**
 * Rotunda (perímetro) e meia rotunda (arco) sobre a ortofoto: cálculo em metros a partir de pontos
 * geográficos, com o motor geodésico (Karney). Pontos gerados com geodesicDestination à volta de um
 * centro conhecido: o perímetro/arco verdadeiro é conhecido.
 */
import { describe, expect, it } from 'vitest';
import {
  fitCircle,
  fromLocal,
  geodesicDestination,
  geodesicDistance,
  halfRoundabout,
  measure,
  orthoOutline,
  pointSigma,
  roundabout,
  toLocal,
  type LonLat,
} from '../src';

const LISBOA: LonLat = [-9.1393, 38.7223];
const BRAGANCA: LonLat = [-6.757, 41.806];

/** Pontos num círculo geodésico (azimutes em graus, a partir do Norte, por ordem). */
const onCircle = (c: LonLat, r: number, azimuths: number[], noise: (i: number) => number = () => 0): LonLat[] =>
  azimuths.map((az, i) => geodesicDestination(c, az, r + noise(i)));
const range = (from: number, to: number, n: number) => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));

/** Ruído determinista (±a m) para simular a marcação à mão sobre a imagem. */
const jitter = (a: number) => (i: number) => a * Math.sin(i * 12.9898 + 78.233);

describe('conversão de coordenadas (plano local)', () => {
  it('ida e volta sem erro mensurável (< 1 mm) até 500 m do centro', () => {
    for (const [az, d] of [[0, 1], [45, 50], [133, 250], [290, 500]] as const) {
      const p = geodesicDestination(LISBOA, az, d);
      const back = fromLocal(LISBOA, toLocal(LISBOA, p));
      expect(geodesicDistance(p, back)).toBeLessThan(0.001);
    }
  });

  it('as distâncias no plano local são as distâncias geodésicas (em metros, não em graus nem píxeis)', () => {
    const a = geodesicDestination(BRAGANCA, 10, 40);
    const b = geodesicDestination(BRAGANCA, 200, 35);
    const [ax, ay] = toLocal(BRAGANCA, a);
    const [bx, by] = toLocal(BRAGANCA, b);
    expect(Math.hypot(ax - bx, ay - by)).toBeCloseTo(geodesicDistance(a, b), 2);
  });
});

describe('ajuste do círculo', () => {
  it('3 pontos definem o círculo exato', () => {
    const f = fitCircle([[10, 0], [0, 10], [-10, 0]])!;
    expect(f.cx).toBeCloseTo(0, 9);
    expect(f.cy).toBeCloseTo(0, 9);
    expect(f.r).toBeCloseTo(10, 9);
    expect(f.rms).toBeLessThan(1e-9);
  });
  it('pontos alinhados: sem círculo', () => {
    expect(fitCircle([[0, 0], [5, 5], [10, 10]])).toBeNull();
  });
});

describe('rotunda: perímetro', () => {
  it('rotunda pequena (R = 12 m), 6 pontos à volta: perímetro exato', () => {
    const r = roundabout(onCircle(LISBOA, 12, range(0, 300, 6)));
    expect(r.errors).toEqual([]);
    expect(r.length).toBeCloseTo(2 * Math.PI * 12, 2);
    expect(r.sweepDeg).toBeCloseTo(300, 0);
    expect(r.warnings).toEqual([]);
  });

  it('rotunda grande (R = 60 m) com marcação à mão (± 0,25 m): erro dentro da incerteza indicada', () => {
    const r = roundabout(onCircle(BRAGANCA, 60, range(0, 315, 8), jitter(0.25)), 0.25);
    const truth = 2 * Math.PI * 60;
    expect(Math.abs(r.length - truth)).toBeLessThan(r.uncertainty);
    expect(r.uncertainty).toBeGreaterThan(0);
    expect(r.uncertainty).toBeLessThan(2); // ≈ 1,6 m (95 %) em 377 m
  });

  it('só 3 pontos: calcula, mas aconselha mais pontos', () => {
    const r = roundabout(onCircle(LISBOA, 20, [0, 120, 240]));
    expect(r.length).toBeCloseTo(2 * Math.PI * 20, 2);
    expect(r.warnings.join(' ')).toMatch(/5 ou mais pontos/);
  });

  it('pontos só de um lado da rotunda: avisa que o perímetro é pouco fiável', () => {
    const r = roundabout(onCircle(LISBOA, 20, [0, 30, 60, 90, 120]));
    expect(r.warnings.join(' ')).toMatch(/menos de meia volta/);
  });

  it('pontos de contornos diferentes (não seguem um círculo): avisa', () => {
    const pts = onCircle(LISBOA, 20, range(0, 315, 8), (i) => (i % 2 ? 6 : 0));
    expect(roundabout(pts).warnings.join(' ')).toMatch(/afastam-se bastante/);
  });

  it('menos de 3 pontos ou pontos alinhados: erro, sem valor', () => {
    expect(roundabout(onCircle(LISBOA, 20, [0, 90])).errors.length).toBe(1);
    const line = [0, 10, 20].map((d) => geodesicDestination(LISBOA, 45, d));
    const r = roundabout(line);
    expect(r.errors.join(' ')).toMatch(/linha reta/);
    expect(r.length).toBe(0);
  });

  it('measure("rotunda") dá o perímetro e o contorno desenhado fecha o círculo', () => {
    const pts = onCircle(LISBOA, 15, range(0, 288, 5));
    expect(measure('rotunda', pts).length).toBeCloseTo(2 * Math.PI * 15, 2);
    const ring = orthoOutline('rotunda', pts);
    expect(geodesicDistance(ring[0], ring[ring.length - 1])).toBeLessThan(0.001);
    for (const p of ring) expect(geodesicDistance(LISBOA, p)).toBeCloseTo(15, 2);
  });
});

describe('meia rotunda: comprimento do arco', () => {
  it('meia volta (R = 18 m): arco = πR, nos dois sentidos de marcação', () => {
    const az = range(90, 270, 5);
    const a = halfRoundabout(onCircle(LISBOA, 18, az));
    const b = halfRoundabout(onCircle(LISBOA, 18, [...az].reverse()));
    expect(a.errors).toEqual([]);
    expect(a.length).toBeCloseTo(Math.PI * 18, 2);
    expect(b.length).toBeCloseTo(a.length, 6);
    expect(a.sweepDeg).toBeCloseTo(180, 1);
  });

  it('o arco segue os pontos intermédios (lado maior, 270°), não o caminho mais curto', () => {
    const r = halfRoundabout(onCircle(LISBOA, 10, [0, 90, 180, 270]));
    expect(r.sweepDeg).toBeCloseTo(270, 1);
    expect(r.length).toBeCloseTo((3 / 2) * Math.PI * 10, 2);
  });

  it('curva de estrada (R = 200 m, 40°): arco certo e coincide com a linha muito densa', () => {
    const r = halfRoundabout(onCircle(BRAGANCA, 200, range(10, 50, 4)));
    expect(r.length).toBeCloseTo(200 * 40 * (Math.PI / 180), 2);
    const dense = onCircle(BRAGANCA, 200, range(10, 50, 2001));
    expect(measure('linha', dense).length).toBeCloseTo(r.length, 2);
  });

  it('arco curto (< 30°): calcula, mas avisa', () => {
    const r = halfRoundabout(onCircle(LISBOA, 30, [0, 10, 20]));
    expect(r.warnings.join(' ')).toMatch(/muito curto/);
  });

  it('pontos fora de ordem: erro', () => {
    const r = halfRoundabout(onCircle(LISBOA, 18, [90, 200, 150, 270]));
    expect(r.errors.join(' ')).toMatch(/ordem/);
    expect(r.length).toBe(0);
  });

  it('measure("meia-rotunda") com 2 pontos: erro', () => {
    expect(measure('meia-rotunda', onCircle(LISBOA, 18, [90, 270])).errors.length).toBe(1);
  });
});

describe('incerteza e nível de zoom', () => {
  // metros por píxel do ecrã (Web Mercator, mosaicos de 512 px), como no mapa
  const mpp = (lat: number, z: number) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** z);

  it('cada ponto vale o maior entre a resolução da imagem (0,25 m) e um píxel do ecrã', () => {
    expect(pointSigma(0.25, mpp(39.5, 15))).toBeCloseTo(mpp(39.5, 15), 6); // ≈ 1,9 m
    expect(pointSigma(0.25, mpp(39.5, 18))).toBe(0.25); // ≈ 0,23 m < 0,25 m
    expect(pointSigma(0.25, mpp(39.5, 21))).toBe(0.25);
  });

  it('aproximar reduz a incerteza até ao limite da imagem; o valor medido não depende do zoom', () => {
    const pts = onCircle(LISBOA, 25, range(0, 315, 8), jitter(0.2));
    const at = (z: number) => roundabout(pts, pointSigma(0.25, mpp(LISBOA[1], z)));
    const [z15, z17, z19, z21] = [15, 17, 19, 21].map(at);
    expect(z15.uncertainty).toBeGreaterThan(z17.uncertainty);
    expect(z17.uncertainty).toBeGreaterThan(z19.uncertainty);
    expect(z19.uncertainty).toBeCloseTo(z21.uncertainty, 9);
    expect(z15.length).toBe(z21.length);
  });
});

describe('a incerteza indicada cobre ~95 % dos casos (simulação de marcação à mão)', () => {
  // gerador determinista (mulberry32) e ruído gaussiano (Box-Muller)
  const rng = (seed: number) => () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rand = rng(2026);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const mark = (c: LonLat, r: number, az: number[], s: number) =>
    az.map((a) => {
      const p = geodesicDestination(c, a, r);
      return geodesicDestination(p, rand() * 360, Math.abs(gauss()) * s);
    });

  it('rotunda (R = 25 m, 7 pontos, σ = 0,25 m) e meia rotunda (R = 18 m, 180°, 5 pontos)', () => {
    let okR = 0;
    let okA = 0;
    const N = 400;
    for (let i = 0; i < N; i++) {
      const r = roundabout(mark(LISBOA, 25, range(0, 308, 7), 0.25), 0.25);
      if (Math.abs(r.length - 2 * Math.PI * 25) <= r.uncertainty) okR++;
      const a = halfRoundabout(mark(LISBOA, 18, range(90, 270, 5), 0.25), 0.25);
      if (Math.abs(a.length - Math.PI * 18) <= a.uncertainty) okA++;
    }
    expect(okR / N).toBeGreaterThan(0.9);
    expect(okA / N).toBeGreaterThan(0.9);
  });
});
