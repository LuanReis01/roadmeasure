/**
 * Casos de comparação sobre GEOMETRIA REAL da Rede Rodoviária Nacional (IP, CC-BY 4.0) com
 * referências de PK FICTÍCIAS (valores inventados para teste — não são PK oficiais).
 */
import { Route, chainLines, geodesicDestination, primaryAxes, type LonLat } from '@roadmeasure/geo';
import type { CompareCase } from './lrCompare';

/** Troço de ~`len` m do eixo principal de `road`, a partir de `from` m do início do eixo. */
export function axisWindow(roadLines: Map<string, LonLat[][]>, road: string, from: number, len: number): LonLat[] | null {
  const lines = roadLines.get(road);
  if (!lines) return null;
  const { axes } = primaryAxes(chainLines(lines).map((c) => new Route(c)));
  const ax = axes[0];
  if (!ax || ax.length < from + len) return null;
  return ax.slice(from, from + len) as LonLat[];
}

/** Ponto a `along` m do início, afastado `offset` m para a direita (+) / esquerda (−). */
function off(route: Route, along: number, offset: number): LonLat {
  const p = route.pointAt(along);
  return offset ? geodesicDestination(p, route.bearingAt(along) + (offset > 0 ? 90 : -90), Math.abs(offset)) : p;
}

export function buildCases(roadLines: Map<string, LonLat[][]>): CompareCase[] {
  const axis = axisWindow(roadLines, 'A25', 20000, 5000);
  if (!axis) return [];
  const r = new Route(axis);
  const probes = [0.3, 0.9, 1.5, 2.2, 2.75, 3.4, 4.6].map((k) => off(r, k * 1000, 4));
  // PK fictícios: 1000 m de PK a cada ~1003 m de eixo (diferença realista entre eixo e marcos)
  const s = 1.003;
  const inc = [0, 1, 2, 3, 4].map((k) => ({ pk: 50000 + k * 1000, lonLat: off(r, 300 + k * 1000 * s, 3) }));
  const pksInc = [50000, 50250, 51500, 52900, 53999, 54000, 54100];
  return [
    {
      id: 'crescente',
      title: 'A25 (eixo real) — PK crescente no sentido de digitalização',
      road: 'A25',
      axis,
      refs: inc,
      probes,
      pks: pksInc,
    },
    {
      id: 'decrescente',
      title: 'A25 (eixo real) — PK decrescente no sentido de digitalização',
      road: 'A25',
      axis,
      refs: inc.map((x, k) => ({ pk: 80000 - k * 1000, lonLat: x.lonLat })),
      probes,
      pks: [80000, 79500, 78250, 76010, 76000],
    },
    {
      id: 'alinhamento',
      title: 'A25 (eixo real) — mudança de alinhamento / PK incompatível (52+000 registado como 53+000)',
      road: 'A25',
      axis,
      refs: inc.map((x) => (x.pk === 52000 ? { ...x, pk: 53000 } : x.pk >= 53000 ? { ...x, pk: x.pk + 1000 } : x)),
      probes,
      pks: [50500, 51500, 53500],
    },
    {
      id: 'sequencia',
      title: 'A25 (eixo real) — referência fora de sequência (erro de introdução 51+000 → 57+000)',
      road: 'A25',
      axis,
      refs: inc.map((x) => (x.pk === 51000 ? { ...x, pk: 57000 } : x)),
      probes,
      pks: [50500, 52500, 53500],
    },
  ];
}

/** Estrutura dos eixos da RRN por estrada (descontinuidades e rotundas). */
export function axisStructure(roadLines: Map<string, LonLat[][]>, roads: string[]) {
  return roads
    .filter((r) => roadLines.has(r))
    .map((road) => {
      const lines = roadLines.get(road)!;
      const rings = lines.filter((c) => c.length > 3 && Math.hypot(c[0][0] - c[c.length - 1][0], c[0][1] - c[c.length - 1][1]) < 1e-7).length;
      const chains = chainLines(lines).map((c) => new Route(c));
      const { axes, twins } = primaryAxes(chains);
      return {
        road,
        parts: lines.length,
        rings,
        chains: chains.length,
        primaryAxes: axes.length,
        twinAxes: twins.reduce((s, t) => s + t.length, 0),
        longestKm: axes.length ? axes[0].length / 1000 : 0,
        totalKm: axes.reduce((s, a) => s + a.length, 0) / 1000,
      };
    });
}
