/**
 * Rotundas e meias rotundas medidas sobre a ortofoto: perímetro e comprimento do arco.
 *
 * Os pontos marcados no contorno passam para um plano local (projeção azimutal equidistante
 * centrada no centroide, com distâncias e azimutes geodésicos de Karney — o mesmo motor das outras
 * medições), ajusta-se um círculo por mínimos quadrados e calcula-se:
 *  - rotunda: perímetro = 2πR;
 *  - meia rotunda: comprimento do arco = R × ângulo percorrido do 1.º ao último ponto, pelo lado
 *    dos pontos intermédios.
 * Tudo em metros; nunca em píxeis. Até ~500 m do centroide o erro da projeção local é < 1 mm.
 * São estimativas por imagem aérea: a incerteza indicada combina a resolução da imagem, a escala
 * do ecrã ao marcar e o afastamento dos pontos ao círculo ajustado.
 */
import type { LonLat, XY } from './crs';
import { geodesicAzimuth, geodesicDestination, geodesicDistance } from './geodesic';

const DEG = Math.PI / 180;

/** Plano local (m): x para Este, y para Norte, a partir de `origin`. */
export function toLocal(origin: LonLat, p: LonLat): XY {
  const d = geodesicDistance(origin, p);
  if (d === 0) return [0, 0];
  const az = geodesicAzimuth(origin, p) * DEG;
  return [d * Math.sin(az), d * Math.cos(az)];
}

/** Inverso de `toLocal`. */
export function fromLocal(origin: LonLat, [x, y]: XY): LonLat {
  const d = Math.hypot(x, y);
  if (d === 0) return origin;
  return geodesicDestination(origin, Math.atan2(x, y) / DEG, d);
}

export function centroidLonLat(pts: LonLat[]): LonLat {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
  }
  return [x / pts.length, y / pts.length];
}

export interface CircleFit {
  cx: number;
  cy: number;
  r: number;
  /** Afastamento médio quadrático dos pontos ao círculo (m). */
  rms: number;
  /** Maior afastamento de um ponto ao círculo (m). */
  maxDev: number;
}

/**
 * Círculo de mínimos quadrados (ajuste algébrico de Kåsa, refinado pelo método de Gauss-Newton
 * sobre a distância geométrica). null se os pontos estiverem (quase) alinhados.
 */
export function fitCircle(xy: XY[]): CircleFit | null {
  const n = xy.length;
  if (n < 3) return null;
  // Kåsa: x² + y² + D x + E y + F = 0
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  for (const [x, y] of xy) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z;
  }
  // sistema normal 3×3 em (D, E, F)
  const A = [
    [sxx, sxy, sx],
    [sxy, syy, sy],
    [sx, sy, n],
  ];
  const b = [-sxz, -syz, -sz];
  const sol = solve3(A, b);
  if (!sol) return null;
  let cx = -sol[0] / 2;
  let cy = -sol[1] / 2;
  let r = Math.sqrt(Math.max(0, cx * cx + cy * cy - sol[2]));
  if (!Number.isFinite(r) || r === 0) return null;
  // Gauss-Newton: minimizar Σ (|p − c| − r)²
  for (let it = 0; it < 30; it++) {
    let j11 = 0, j12 = 0, j13 = 0, j22 = 0, j23 = 0, j33 = 0, g1 = 0, g2 = 0, g3 = 0;
    for (const [x, y] of xy) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy) || 1e-12;
      const res = d - r;
      const a1 = -dx / d;
      const a2 = -dy / d;
      const a3 = -1;
      j11 += a1 * a1; j12 += a1 * a2; j13 += a1 * a3; j22 += a2 * a2; j23 += a2 * a3; j33 += a3 * a3;
      g1 += a1 * res; g2 += a2 * res; g3 += a3 * res;
    }
    const step = solve3([[j11, j12, j13], [j12, j22, j23], [j13, j23, j33]], [-g1, -g2, -g3]);
    if (!step) break;
    cx += step[0];
    cy += step[1];
    r += step[2];
    if (Math.hypot(step[0], step[1], step[2]) < 1e-9) break;
  }
  if (!Number.isFinite(r) || r <= 0) return null;
  let s2 = 0;
  let maxDev = 0;
  for (const [x, y] of xy) {
    const dev = Math.abs(Math.hypot(x - cx, y - cy) - r);
    s2 += dev * dev;
    maxDev = Math.max(maxDev, dev);
  }
  return { cx, cy, r, rms: Math.sqrt(s2 / n), maxDev };
}

function solve3(A: number[][], b: number[]): number[] | null {
  const m = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k];
    }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}

/** Diferença angular com sinal, em (−π, π]. */
function angleDiff(a: number, b: number): number {
  let d = b - a;
  while (d <= -Math.PI) d += 2 * Math.PI;
  while (d > Math.PI) d -= 2 * Math.PI;
  return d;
}

/** Raio a partir do qual os pontos se consideram alinhados (não descrevem uma curva). */
export const MAX_RADIUS_M = 2000;
/** Afastamento médio a partir do qual os pontos não seguem um círculo. */
const RMS_WARN_FRACTION = 0.05;

export interface CurveResult {
  /** Perímetro (rotunda) ou comprimento do arco (meia rotunda), m. */
  length: number;
  /** Incerteza estimada do comprimento (m), intervalo de ~95 % (2σ), ver `pointSigma`. */
  uncertainty: number;
  /** Ângulo coberto pelos pontos (graus). Rotunda: em volta do centro; meia rotunda: arco medido. */
  sweepDeg: number;
  fit: CircleFit | null;
  /** Centro do círculo ajustado (para desenhar). */
  center: LonLat | null;
  /** Geometria para desenhar: o círculo (rotunda) ou o arco (meia rotunda). */
  outline: LonLat[];
  errors: string[];
  warnings: string[];
}

/**
 * Incerteza de cada ponto marcado na imagem (m): o maior entre a resolução da imagem (GSD) e o
 * tamanho de um píxel do ecrã ao zoom em que se marcou.
 */
export function pointSigma(gsd: number, metersPerScreenPixel: number | null): number {
  return Math.max(gsd, metersPerScreenPixel ?? 0);
}

/** Fator para um intervalo de ~95 % (2 desvios-padrão). */
const K95 = 2;

function sigmaRadius(sigmaPt: number, fit: CircleFit, n: number): number {
  return Math.sqrt(sigmaPt * sigmaPt + fit.rms * fit.rms) * Math.sqrt(2 / n);
}

function prepare(coords: LonLat[]) {
  const origin = centroidLonLat(coords);
  const xy = coords.map((p) => toLocal(origin, p));
  const fit = fitCircle(xy);
  const ok = !!fit && fit.r < MAX_RADIUS_M;
  return { origin, xy, fit: ok ? fit : null };
}

/** Perímetro de uma rotunda a partir de ≥ 3 pontos no contorno. */
export function roundabout(coords: LonLat[], sigmaPt = 0.25): CurveResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (coords.length < 3) {
    errors.push('Marque pelo menos 3 pontos no contorno da rotunda.');
    return { length: 0, uncertainty: 0, sweepDeg: 0, fit: null, center: null, outline: [], errors, warnings };
  }
  const { origin, xy, fit } = prepare(coords);
  if (!fit) {
    errors.push('Os pontos estão praticamente em linha reta: não descrevem uma rotunda.');
    return { length: 0, uncertainty: 0, sweepDeg: 0, fit: null, center: null, outline: [], errors, warnings };
  }
  // cobertura: maior intervalo angular sem pontos
  const ang = xy.map(([x, y]) => Math.atan2(y - fit.cy, x - fit.cx)).sort((a, b) => a - b);
  let maxGap = 0;
  for (let i = 0; i < ang.length; i++) {
    const next = i + 1 < ang.length ? ang[i + 1] : ang[0] + 2 * Math.PI;
    maxGap = Math.max(maxGap, next - ang[i]);
  }
  const sweepDeg = 360 - maxGap / DEG;
  if (sweepDeg < 180) warnings.push('Pontos em menos de meia volta: distribua-os à volta toda.');
  if (coords.length < 5) warnings.push('Com 5 ou mais pontos o perímetro é mais fiável.');
  if (fit.rms > RMS_WARN_FRACTION * fit.r) warnings.push('Os pontos afastam-se bastante de um círculo: estão todos no mesmo contorno?');
  const center = fromLocal(origin, [fit.cx, fit.cy]);
  const outline: LonLat[] = [];
  for (let i = 0; i <= 72; i++) {
    const t = (i / 72) * 2 * Math.PI;
    outline.push(fromLocal(origin, [fit.cx + fit.r * Math.cos(t), fit.cy + fit.r * Math.sin(t)]));
  }
  const length = 2 * Math.PI * fit.r;
  const uncertainty = K95 * 2 * Math.PI * sigmaRadius(sigmaPt, fit, coords.length);
  return { length, uncertainty, sweepDeg, fit, center, outline, errors, warnings };
}

/**
 * Comprimento do arco de uma meia rotunda: do 1.º ao último ponto, pelo lado dos pontos intermédios
 * (marcados por ordem ao longo do arco).
 */
export function halfRoundabout(coords: LonLat[], sigmaPt = 0.25): CurveResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (coords.length < 3) {
    errors.push('Marque pelo menos 3 pontos ao longo do arco: o início, um ou mais intermédios e o fim.');
    return { length: 0, uncertainty: 0, sweepDeg: 0, fit: null, center: null, outline: [], errors, warnings };
  }
  const { origin, xy, fit } = prepare(coords);
  if (!fit) {
    errors.push('Os pontos estão praticamente em linha reta: não descrevem um arco.');
    return { length: 0, uncertainty: 0, sweepDeg: 0, fit: null, center: null, outline: [], errors, warnings };
  }
  const ang = xy.map(([x, y]) => Math.atan2(y - fit.cy, x - fit.cx));
  let total = 0;
  let sign = 0;
  let ordered = true;
  for (let i = 1; i < ang.length; i++) {
    const d = angleDiff(ang[i - 1], ang[i]);
    if (sign === 0) sign = Math.sign(d);
    else if (Math.sign(d) !== sign && Math.abs(d) > 1e-9) ordered = false;
    total += d;
  }
  if (!ordered) {
    errors.push('Os pontos não estão por ordem ao longo do arco: marque-os do início para o fim.');
    return { length: 0, uncertainty: 0, sweepDeg: 0, fit, center: null, outline: [], errors, warnings };
  }
  const sweep = Math.abs(total);
  const sweepDeg = sweep / DEG;
  if (sweepDeg < 30) warnings.push('Arco muito curto (< 30°): o valor depende muito da precisão dos pontos.');
  if (fit.rms > RMS_WARN_FRACTION * fit.r) warnings.push('Os pontos afastam-se bastante de um arco: estão todos no mesmo contorno?');
  const center = fromLocal(origin, [fit.cx, fit.cy]);
  const steps = Math.max(8, Math.ceil(sweepDeg / 5));
  const outline: LonLat[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = ang[0] + (total * i) / steps;
    outline.push(fromLocal(origin, [fit.cx + fit.r * Math.cos(t), fit.cy + fit.r * Math.sin(t)]));
  }
  const length = fit.r * sweep;
  // raio (σR × ângulo) e as extremidades (cada uma ± σ ao longo do arco)
  const uncertainty = K95 * Math.hypot(sweep * sigmaRadius(sigmaPt, fit, coords.length), Math.SQRT2 * Math.max(sigmaPt, fit.rms));
  return { length, uncertainty, sweepDeg, fit, center, outline, errors, warnings };
}

/** Rotunda ou meia rotunda, conforme o tipo de medição. */
export function orthoCurve(kind: 'rotunda' | 'meia-rotunda', coords: LonLat[], sigmaPt = 0.25): CurveResult {
  return kind === 'rotunda' ? roundabout(coords, sigmaPt) : halfRoundabout(coords, sigmaPt);
}

/** Geometria para mostrar uma rotunda/meia rotunda guardada (círculo ou arco; os pontos se não houver ajuste). */
export function orthoOutline(kind: 'rotunda' | 'meia-rotunda', coords: LonLat[]): LonLat[] {
  const c = orthoCurve(kind, coords);
  return c.outline.length >= 2 ? c.outline : coords;
}
