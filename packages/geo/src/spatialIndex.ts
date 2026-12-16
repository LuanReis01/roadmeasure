/**
 * Índice espacial em grelha para segmentos de linhas (ex.: ~509 mil segmentos da rede IP).
 * Pesquisa do segmento mais próximo de um ponto num raio máximo, em milissegundos.
 */
import type { LonLat } from './crs';
import { geodesicDistance, metersPerDegree } from './geodesic';

export interface IndexedLine<P> {
  coords: LonLat[];
  props: P;
}

export interface NearestHit<P> {
  line: IndexedLine<P>;
  lineIndex: number;
  segment: number;
  /** Ponto mais próximo sobre a linha. */
  point: LonLat;
  /** Distância geodésica (m). */
  distance: number;
}

export class SegmentIndex<P> {
  private cells = new Map<number, number[]>(); // chave da célula → [linha, segmento, linha, segmento, …]
  constructor(
    readonly lines: IndexedLine<P>[],
    private cellDeg = 0.01,
  ) {
    lines.forEach((l, li) => {
      for (let s = 0; s < l.coords.length - 1; s++) {
        const a = l.coords[s];
        const b = l.coords[s + 1];
        const x0 = Math.floor(Math.min(a[0], b[0]) / cellDeg);
        const x1 = Math.floor(Math.max(a[0], b[0]) / cellDeg);
        const y0 = Math.floor(Math.min(a[1], b[1]) / cellDeg);
        const y1 = Math.floor(Math.max(a[1], b[1]) / cellDeg);
        for (let x = x0; x <= x1; x++)
          for (let y = y0; y <= y1; y++) {
            const k = this.key(x, y);
            let arr = this.cells.get(k);
            if (!arr) this.cells.set(k, (arr = []));
            arr.push(li, s);
          }
      }
    });
  }

  private key(x: number, y: number): number {
    return (x + 20000) * 40000 + (y + 20000);
  }

  /** Segmento mais próximo de `p` até `maxDist` metros (null se nenhum). Filtro opcional por linha. */
  nearest(p: LonLat, maxDist: number, filter?: (props: P, lineIndex: number) => boolean): NearestHit<P> | null {
    const k = metersPerDegree(p[1]);
    const rx = Math.ceil(maxDist / k.x / this.cellDeg);
    const ry = Math.ceil(maxDist / k.y / this.cellDeg);
    const cx = Math.floor(p[0] / this.cellDeg);
    const cy = Math.floor(p[1] / this.cellDeg);
    let best: { d2: number; li: number; s: number; t: number } | null = null;
    const seen = new Set<number>();
    for (let x = cx - rx; x <= cx + rx; x++)
      for (let y = cy - ry; y <= cy + ry; y++) {
        const arr = this.cells.get(this.key(x, y));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i += 2) {
          const li = arr[i];
          const s = arr[i + 1];
          const id = li * 1e6 + s;
          if (seen.has(id)) continue;
          seen.add(id);
          const line = this.lines[li];
          if (filter && !filter(line.props, li)) continue;
          const a = line.coords[s];
          const b = line.coords[s + 1];
          const ax = (a[0] - p[0]) * k.x;
          const ay = (a[1] - p[1]) * k.y;
          const dx = (b[0] - a[0]) * k.x;
          const dy = (b[1] - a[1]) * k.y;
          const len2 = dx * dx + dy * dy;
          const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
          const qx = ax + t * dx;
          const qy = ay + t * dy;
          const d2 = qx * qx + qy * qy;
          if (!best || d2 < best.d2) best = { d2, li, s, t };
        }
      }
    if (!best || Math.sqrt(best.d2) > maxDist * 1.01) return null;
    const line = this.lines[best.li];
    const a = line.coords[best.s];
    const b = line.coords[best.s + 1];
    const point: LonLat = [a[0] + best.t * (b[0] - a[0]), a[1] + best.t * (b[1] - a[1])];
    const distance = geodesicDistance(p, point);
    if (distance > maxDist) return null;
    return { line, lineIndex: best.li, segment: best.s, point, distance };
  }

  /**
   * E11: o ponto mais próximo de cada PASSAGEM de cada linha até `maxDist` metros, do mais perto para o
   * mais longe (no máximo `limit`). Uma linha que passa duas vezes perto do ponto (ex.: as duas faixas
   * digitalizadas na mesma linha, ou uma volta) dá dois candidatos. Serve a correspondência de percursos.
   */
  nearestPerLine(p: LonLat, maxDist: number, limit = 5): NearestHit<P>[] {
    const k = metersPerDegree(p[1]);
    const rx = Math.ceil(maxDist / k.x / this.cellDeg);
    const ry = Math.ceil(maxDist / k.y / this.cellDeg);
    const cx = Math.floor(p[0] / this.cellDeg);
    const cy = Math.floor(p[1] / this.cellDeg);
    const hits = new Map<number, { d2: number; s: number; t: number }[]>();
    const seen = new Set<number>();
    for (let x = cx - rx; x <= cx + rx; x++)
      for (let y = cy - ry; y <= cy + ry; y++) {
        const arr = this.cells.get(this.key(x, y));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i += 2) {
          const li = arr[i];
          const s = arr[i + 1];
          const id = li * 1e6 + s;
          if (seen.has(id)) continue;
          seen.add(id);
          const line = this.lines[li];
          const a = line.coords[s];
          const b = line.coords[s + 1];
          const ax = (a[0] - p[0]) * k.x;
          const ay = (a[1] - p[1]) * k.y;
          const dx = (b[0] - a[0]) * k.x;
          const dy = (b[1] - a[1]) * k.y;
          const len2 = dx * dx + dy * dy;
          const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
          const qx = ax + t * dx;
          const qy = ay + t * dy;
          const d2 = qx * qx + qy * qy;
          if (d2 > maxDist * maxDist * 1.03) continue;
          const lst = hits.get(li) ?? [];
          lst.push({ d2, s, t });
          hits.set(li, lst);
        }
      }
    const out: NearestHit<P>[] = [];
    const passGap = 3 * maxDist;
    for (const [li, lst] of hits) {
      const coords = this.lines[li].coords;
      // distância ao longo da linha entre dois segmentos (parando quando já é grande)
      const along = (s1: number, s2: number) => {
        const [a, b] = s1 < s2 ? [s1, s2] : [s2, s1];
        let d = 0;
        for (let i = a + 1; i <= b && d <= passGap; i++) d += Math.hypot((coords[i][0] - coords[i - 1][0]) * k.x, (coords[i][1] - coords[i - 1][1]) * k.y);
        return d;
      };
      const chosen: { d2: number; s: number; t: number }[] = [];
      for (const h of lst.sort((x, y) => x.d2 - y.d2)) if (chosen.every((c) => along(c.s, h.s) > passGap)) chosen.push(h);
      for (const b of chosen) {
      const line = this.lines[li];
      const a = line.coords[b.s];
      const c = line.coords[b.s + 1];
      const point: LonLat = [a[0] + b.t * (c[0] - a[0]), a[1] + b.t * (c[1] - a[1])];
      const distance = geodesicDistance(p, point);
      if (distance <= maxDist) out.push({ line, lineIndex: li, segment: b.s, point, distance });
      }
    }
    return out.sort((x, y) => x.distance - y.distance).slice(0, limit);
  }
}
