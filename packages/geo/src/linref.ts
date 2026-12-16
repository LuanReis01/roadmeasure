/**
 * Referenciação linear: posição de um ponto AO LONGO do eixo da estrada (não em linha reta
 * até ao marco mais próximo) e conversão para PK por calibração com marcos quilométricos
 * ou eixos com PK inicial/final.
 *
 * Distâncias ao longo do eixo: geodésicas (elipsoide WGS84), segmento a segmento.
 * A projeção do ponto sobre cada segmento usa um plano local (erro desprezável à escala de um segmento).
 */
import type { LonLat } from './crs';
import { geodesicAzimuth, geodesicDestination, geodesicDistance, metersPerDegree } from './geodesic';

export interface Projection {
  /** Distância ao longo do eixo desde o 1.º vértice (m). */
  along: number;
  /** Distância perpendicular do ponto ao eixo (m). */
  offset: number;
  /** Lado do ponto relativamente ao sentido de digitalização do eixo. */
  side: 'esquerda' | 'direita' | 'sobre';
  /** Ponto projetado sobre o eixo. */
  point: LonLat;
  segment: number;
}

export class Route {
  readonly coords: LonLat[];
  /** Comprimento acumulado (m) até cada vértice. */
  readonly cum: number[];
  readonly length: number;

  /** `cum` (opcional): comprimentos acumulados já calculados (p. ex. num Web Worker). */
  constructor(coords: LonLat[], cum?: number[]) {
    if (coords.length < 2) throw new Error('Um eixo precisa de pelo menos 2 vértices');
    this.coords = coords;
    if (cum && cum.length === coords.length) {
      this.cum = cum;
      this.length = cum[cum.length - 1];
      return;
    }
    this.cum = [0];
    for (let i = 1; i < coords.length; i++) this.cum.push(this.cum[i - 1] + geodesicDistance(coords[i - 1], coords[i]));
    this.length = this.cum[this.cum.length - 1];
  }

  /** Projeta um ponto sobre o eixo (ponto mais próximo). */
  project(p: LonLat): Projection {
    const k = metersPerDegree(p[1]);
    let best = { d2: Infinity, seg: 0, t: 0, cross: 0 };
    for (let i = 0; i < this.coords.length - 1; i++) {
      const a = this.coords[i];
      const b = this.coords[i + 1];
      const ax = (a[0] - p[0]) * k.x;
      const ay = (a[1] - p[1]) * k.y;
      const bx = (b[0] - p[0]) * k.x;
      const by = (b[1] - p[1]) * k.y;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const qx = ax + t * dx;
      const qy = ay + t * dy;
      const d2 = qx * qx + qy * qy;
      if (d2 < best.d2) best = { d2, seg: i, t, cross: dx * -ay - dy * -ax };
    }
    const segLen = this.cum[best.seg + 1] - this.cum[best.seg];
    const along = this.cum[best.seg] + best.t * segLen;
    const point = this.pointAt(along);
    const offset = geodesicDistance(p, point);
    // produto vetorial (b-a) x (p-a): > 0 → ponto à esquerda
    const side = offset < 0.01 ? 'sobre' : best.cross > 0 ? 'esquerda' : 'direita';
    return { along, offset, side, point, segment: best.seg };
  }

  private segmentAt(along: number): number {
    let lo = 0;
    let hi = this.cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= along) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Ponto à distância `along` (m) ao longo do eixo (limitado a [0, comprimento]). */
  pointAt(along: number): LonLat {
    const s = Math.max(0, Math.min(this.length, along));
    const i = this.segmentAt(s);
    const a = this.coords[i];
    const d = s - this.cum[i];
    if (d <= 0) return a;
    return geodesicDestination(a, geodesicAzimuth(a, this.coords[i + 1]), d);
  }

  /** Rumo (graus) do eixo na posição `along`, no sentido de digitalização. */
  bearingAt(along: number): number {
    const i = this.segmentAt(Math.max(0, Math.min(this.length, along)));
    return geodesicAzimuth(this.coords[i], this.coords[i + 1]);
  }

  /** Troço do eixo entre duas posições ao longo (m), no sentido de `from` para `to`. */
  slice(from: number, to: number): LonLat[] {
    const a = Math.max(0, Math.min(this.length, Math.min(from, to)));
    const b = Math.max(0, Math.min(this.length, Math.max(from, to)));
    const out: LonLat[] = [this.pointAt(a)];
    for (let i = this.segmentAt(a) + 1; i < this.coords.length && this.cum[i] < b; i++) out.push(this.coords[i]);
    out.push(this.pointAt(b));
    return from <= to ? out : out.reverse();
  }
}

// ——————————————————— Calibração (eixo → PK) ———————————————————

/** Origem dos dados de PK: oficial (cedido pela entidade gestora), observado (lido pelo utilizador no IPKm/marco), manual (legado), não oficial. */
export type PkQuality = 'oficial' | 'observado' | 'nao-oficial' | 'manual';

export interface CalibrationPoint {
  along: number;
  pk: number;
}

export interface PkResult {
  road: string;
  pk: number;
  /** 'crescente' se o PK aumenta no sentido de digitalização do eixo. */
  direction: 'crescente' | 'decrescente';
  /** Rumo (graus) do sentido crescente do PK no ponto. */
  increasingBearing: number;
  offset: number;
  /** Lado relativamente ao sentido crescente da quilometragem. */
  side: 'esquerda' | 'direita' | 'sobre';
  point: LonLat;
  quality: PkQuality;
  sourceId: string;
  sourceName: string;
  /** Verdadeiro se o ponto está fora do intervalo entre marcos (valor extrapolado = estimativa). */
  extrapolated: boolean;
  /** Distância (m), ao longo do eixo, ao ponto de calibração mais próximo. */
  distanceToReference: number;
}

export class CalibratedRoute {
  readonly route: Route;
  readonly calib: CalibrationPoint[];
  readonly direction: 'crescente' | 'decrescente';

  constructor(
    readonly road: string,
    coords: LonLat[] | Route,
    calib: CalibrationPoint[],
    readonly quality: PkQuality,
    readonly sourceId: string,
    readonly sourceName: string,
  ) {
    this.route = coords instanceof Route ? coords : new Route(coords);
    if (calib.length < 2) throw new Error('A calibração precisa de pelo menos 2 pontos');
    this.calib = [...calib].sort((a, b) => a.along - b.along);
    const inc = this.calib[this.calib.length - 1].pk > this.calib[0].pk;
    for (let i = 1; i < this.calib.length; i++) {
      const d = this.calib[i].pk - this.calib[i - 1].pk;
      if (inc ? d <= 0 : d >= 0) throw new Error('PK não monótono ao longo do eixo');
    }
    this.direction = inc ? 'crescente' : 'decrescente';
  }

  get pkMin(): number {
    return Math.min(this.calib[0].pk, this.calib[this.calib.length - 1].pk);
  }
  get pkMax(): number {
    return Math.max(this.calib[0].pk, this.calib[this.calib.length - 1].pk);
  }

  /** PK (m) na posição `along`. Fora dos pontos de calibração extrapola com escala 1. */
  measureAt(along: number): { pk: number; extrapolated: boolean; distanceToReference: number } {
    const c = this.calib;
    const sign = this.direction === 'crescente' ? 1 : -1;
    let distanceToReference = Infinity;
    for (const p of c) distanceToReference = Math.min(distanceToReference, Math.abs(p.along - along));
    if (along < c[0].along) return { pk: c[0].pk - sign * (c[0].along - along), extrapolated: true, distanceToReference };
    const last = c[c.length - 1];
    if (along > last.along) return { pk: last.pk + sign * (along - last.along), extrapolated: true, distanceToReference };
    let i = 0;
    while (i < c.length - 2 && c[i + 1].along < along) i++;
    const a = c[i];
    const b = c[i + 1];
    const t = b.along === a.along ? 0 : (along - a.along) / (b.along - a.along);
    return { pk: a.pk + t * (b.pk - a.pk), extrapolated: false, distanceToReference };
  }

  /** Posição ao longo do eixo para um PK dentro do intervalo calibrado, ou null. */
  alongAt(pk: number): number | null {
    if (pk < this.pkMin - 1e-6 || pk > this.pkMax + 1e-6) return null;
    const c = this.calib;
    for (let i = 0; i < c.length - 1; i++) {
      const lo = Math.min(c[i].pk, c[i + 1].pk);
      const hi = Math.max(c[i].pk, c[i + 1].pk);
      if (pk >= lo - 1e-6 && pk <= hi + 1e-6) {
        const t = (pk - c[i].pk) / (c[i + 1].pk - c[i].pk);
        return c[i].along + t * (c[i + 1].along - c[i].along);
      }
    }
    return null;
  }

  /** Identifica o PK de um ponto. */
  locate(p: LonLat): PkResult {
    const proj = this.route.project(p);
    const m = this.measureAt(proj.along);
    const bearing = this.route.bearingAt(proj.along);
    const flip = this.direction === 'decrescente';
    const side = proj.side === 'sobre' ? 'sobre' : flip ? (proj.side === 'esquerda' ? 'direita' : 'esquerda') : proj.side;
    return {
      road: this.road,
      pk: m.pk,
      direction: this.direction,
      increasingBearing: flip ? (bearing + 180) % 360 : bearing,
      offset: proj.offset,
      side,
      point: proj.point,
      quality: this.quality,
      sourceId: this.sourceId,
      sourceName: this.sourceName,
      extrapolated: m.extrapolated,
      distanceToReference: m.distanceToReference,
    };
  }

  /**
   * Troço entre dois PK (ambos dentro do intervalo calibrado), medido ao longo do eixo.
   * `length` é o comprimento geodésico real do eixo — pode diferir de |pkB − pkA| quando a
   * quilometragem oficial não coincide exatamente com a geometria.
   */
  sliceByPk(pkA: number, pkB: number): { coords: LonLat[]; length: number } | null {
    const a = this.alongAt(pkA);
    const b = this.alongAt(pkB);
    if (a === null || b === null) return null;
    return { coords: this.route.slice(a, b), length: Math.abs(b - a) };
  }

  /** Marcas de PK a intervalos regulares (por defeito 100 m), só dentro do intervalo calibrado. */
  ticks(step = 100): { pk: number; point: LonLat; bearing: number }[] {
    const out: { pk: number; point: LonLat; bearing: number }[] = [];
    const start = Math.ceil((this.pkMin - 1e-6) / step) * step;
    for (let pk = start; pk <= this.pkMax + 1e-6; pk += step) {
      const along = this.alongAt(pk);
      if (along === null) continue;
      out.push({ pk, point: this.route.pointAt(along), bearing: this.route.bearingAt(along) });
    }
    return out;
  }
}

// ——————————————————— Construção a partir de marcos ———————————————————

export interface PkMarkerInput {
  road: string;
  pk: number;
  lonLat: LonLat;
}

export interface CalibrationReport {
  routes: CalibratedRoute[];
  /** Marcos usados / não associados a nenhum eixo. */
  used: number;
  unmatched: PkMarkerInput[];
  warnings: string[];
}

/** Junta troços de uma mesma estrada cujas extremidades coincidem (≤ tol m), formando eixos contínuos. */
export function chainLines(lines: LonLat[][], tol = 5): LonLat[][] {
  // rejeição rápida (aproximação plana com folga de 50 %) antes da distância geodésica exata
  const near = (a: LonLat, b: LonLat) => {
    if (Math.abs(a[1] - b[1]) * 110_000 > tol * 1.5) return false;
    const cos = Math.cos((Math.max(Math.abs(a[1]), Math.abs(b[1])) * Math.PI) / 180);
    if (Math.abs(a[0] - b[0]) * 111_320 * cos > tol * 1.5) return false;
    return geodesicDistance(a, b) <= tol;
  };
  const pool = lines.filter((l) => l.length >= 2).map((l) => [...l]);
  const out: LonLat[][] = [];
  while (pool.length) {
    let chain = pool.shift()!;
    let grown = true;
    while (grown) {
      grown = false;
      for (let i = 0; i < pool.length; i++) {
        const l = pool[i];
        const head = chain[0];
        const tail = chain[chain.length - 1];
        if (near(tail, l[0])) chain = chain.concat(l.slice(1));
        else if (near(tail, l[l.length - 1])) chain = chain.concat([...l].reverse().slice(1));
        else if (near(head, l[l.length - 1])) chain = l.slice(0, -1).concat(chain);
        else if (near(head, l[0])) chain = [...l].reverse().slice(0, -1).concat(chain);
        else continue;
        pool.splice(i, 1);
        grown = true;
        break;
      }
    }
    out.push(chain);
  }
  return out;
}

/** Maior subsequência estritamente monótona (crescente ou decrescente) de PK por ordem de "along". */
function longestMonotonic<T extends { pk: number }>(items: T[]): T[] {
  const lis = (cmp: (a: number, b: number) => boolean) => {
    const len = items.map(() => 1);
    const prev = items.map(() => -1);
    for (let i = 0; i < items.length; i++)
      for (let j = 0; j < i; j++)
        if (cmp(items[j].pk, items[i].pk) && len[j] + 1 > len[i]) {
          len[i] = len[j] + 1;
          prev[i] = j;
        }
    let end = len.indexOf(Math.max(...len));
    const seq: T[] = [];
    while (end >= 0) {
      seq.unshift(items[end]);
      end = prev[end];
    }
    return seq;
  };
  const up = lis((a, b) => a < b);
  const down = lis((a, b) => a > b);
  return up.length >= down.length ? up : down;
}

/**
 * Calibra os eixos de uma rede com marcos de PK da mesma estrada.
 * Cada eixo contínuo com ≥ 2 marcos a ≤ `tolerance` m dá origem a um CalibratedRoute.
 */
export function calibrateFromMarkers(
  roadLines: Map<string, LonLat[][]>,
  markers: PkMarkerInput[],
  opts: { quality: PkQuality; sourceId: string; sourceName: string; tolerance?: number },
): CalibrationReport {
  const tolerance = opts.tolerance ?? 50;
  const byRoad = new Map<string, PkMarkerInput[]>();
  for (const m of markers) byRoad.set(m.road, [...(byRoad.get(m.road) ?? []), m]);
  const routes: CalibratedRoute[] = [];
  const warnings: string[] = [];
  const usedSet = new Set<PkMarkerInput>();

  for (const [road, ms] of byRoad) {
    const lines = roadLines.get(road);
    if (!lines?.length) {
      warnings.push(`${road}: estrada sem geometria de referência — ${ms.length} marco(s) só são mostrados como pontos.`);
      continue;
    }
    const axes = chainLines(lines).map((c) => new Route(c));
    // cada marco é atribuído ao eixo mais próximo
    const perAxis = axes.map(() => [] as (CalibrationPoint & { m: PkMarkerInput })[]);
    for (const m of ms) {
      let best = { i: -1, proj: null as Projection | null };
      axes.forEach((ax, i) => {
        const proj = ax.project(m.lonLat);
        if (proj.offset <= tolerance && (!best.proj || proj.offset < best.proj.offset)) best = { i, proj };
      });
      if (best.proj) perAxis[best.i].push({ along: best.proj.along, pk: m.pk, m });
    }
    axes.forEach((ax, i) => {
      const pts = perAxis[i].sort((a, b) => a.along - b.along);
      if (pts.length < 2) return;
      const mono = longestMonotonic(pts);
      if (mono.length < pts.length)
        warnings.push(`${road}: ${pts.length - mono.length} marco(s) ignorado(s) por quebrarem a sequência de PK.`);
      if (mono.length < 2) return;
      const span = Math.abs(mono[mono.length - 1].pk - mono[0].pk);
      const dist = mono[mono.length - 1].along - mono[0].along;
      const ratio = span / dist;
      if (ratio < 0.9 || ratio > 1.1)
        warnings.push(
          `${road}: escala PK/geometria = ${ratio.toFixed(3)} (esperado ≈ 1) — verificar se os marcos correspondem a este eixo.`,
        );
      mono.forEach((p) => usedSet.add(p.m));
      routes.push(new CalibratedRoute(road, ax, mono, opts.quality, opts.sourceId, opts.sourceName));
    });
  }
  return { routes, used: usedSet.size, unmatched: markers.filter((m) => !usedSet.has(m)), warnings };
}
