import { describe, expect, it } from 'vitest';
import { RoadGraph, geodesicDestination, geodesicDistance, matchTrack, polylineLength, SegmentIndex, type LonLat, type MatchPoint } from '../src';

type P = { ref: string };
const L = (ref: string, coords: LonLat[]) => ({ coords, props: { ref } });

/** Percurso sintético ao longo de uma linha, a cada `step` m, deslocado `off` m para norte (+) / sul (−). */
function along(line: LonLat[], step: number, off: number, acc: number | null = 5, noise = 0, seed = 1): MatchPoint[] {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const out: MatchPoint[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const d = geodesicDistance(line[i], line[i + 1]);
    for (let x = 0; x < d; x += step) {
      const t = x / d;
      const p: LonLat = [line[i][0] + t * (line[i + 1][0] - line[i][0]), line[i][1] + t * (line[i + 1][1] - line[i][1])];
      const q = geodesicDestination(p, 0, off + noise * rnd());
      out.push({ lonLat: q, accuracy: acc });
    }
  }
  out.push({ lonLat: geodesicDestination(line[line.length - 1], 0, off), accuracy: acc });
  return out;
}

// estrada em L: EN1 de oeste para leste e depois para norte
const en1: LonLat[] = [
  [-8.0, 40.0],
  [-7.99, 40.0],
  [-7.99, 40.01],
];
// EN2 paralela à EN1 (perna leste-oeste), 40 m a norte; não ligada
const en2: LonLat[] = [
  [-8.0, 40.00036],
  [-7.9905, 40.00036],
];

describe('E11: candidatos por linha (índice espacial)', () => {
  it('devolve o mais próximo de cada linha, ordenado, até ao raio', () => {
    const idx = new SegmentIndex([L('A', en1), L('B', en2)]);
    const p: LonLat = [-7.995, 40.0001]; // ≈ 11 m da EN1, ≈ 29 m da EN2
    const hits = idx.nearestPerLine(p, 50);
    expect(hits.map((h) => h.line.props.ref)).toEqual(['A', 'B']);
    expect(hits[0].distance).toBeLessThan(hits[1].distance);
    expect(idx.nearestPerLine(p, 20).map((h) => h.line.props.ref)).toEqual(['A']);
    expect(idx.nearestPerLine(p, 50, 1)).toHaveLength(1);
  });

  it('uma linha que passa duas vezes perto (ida e volta, faixas na mesma linha) dá um candidato por passagem', () => {
    // ida para leste e volta para oeste 15 m a norte, na MESMA linha
    const loop: LonLat[] = [[-8.0, 40.0], [-7.99, 40.0], [-7.99, 40.000135], [-8.0, 40.000135]];
    const idx = new SegmentIndex([L('A1', loop)]);
    const hits = idx.nearestPerLine([-7.995, 40.00004], 25);
    expect(hits.map((h) => h.segment).sort()).toEqual([0, 2]);
    // a correspondência segue sempre a mesma passagem (sem saltar de faixa) e ajusta tudo
    const g = new RoadGraph<P>([L('A1', loop)], (p) => p.ref);
    const r = matchTrack(g, along([[-7.999, 40.0], [-7.991, 40.0]], 15, 3));
    expect(r.matchedShare).toBe(1);
    expect(Math.abs(r.matchedLength - r.inputLength)).toBeLessThan(5);
  });
});

describe('E11: correspondência de percursos com a rede (geometria derivada)', () => {
  const graph = new RoadGraph<P>([L('EN1', en1)], (p) => p.ref);

  it('um percurso ruidoso ao longo da estrada é ajustado; a geometria fica no eixo e a original não é alterada', () => {
    const input = along(en1, 10, 6, 6, 4);
    const before = JSON.stringify(input);
    const r = matchTrack(graph, input);
    expect(JSON.stringify(input)).toBe(before);
    expect(r.matchedShare).toBe(1);
    expect(r.segments).toHaveLength(1);
    expect(r.segments[0].status).toBe('ajustado');
    expect(r.refs).toEqual(['EN1']);
    expect(r.meanOffset!).toBeGreaterThan(2);
    expect(r.maxOffset!).toBeLessThan(15);
    // a geometria ajustada passa pelo canto da estrada e tem o comprimento da estrada (± 25 m)
    const coords = r.segments[0].coords;
    expect(coords.some((c) => geodesicDistance(c, en1[1]) < 1)).toBe(true);
    expect(Math.abs(polylineLength(coords) - polylineLength(en1))).toBeLessThan(25);
  });

  it('pontos longe da rede ficam por ajustar, com o motivo; o resto é ajustado', () => {
    const input = along(en1, 10, 5);
    // meio do percurso desviado 200 m para sul (ex.: parque de estacionamento fora da rede)
    for (let i = 30; i < 45; i++) input[i] = { ...input[i], lonLat: geodesicDestination(input[i].lonLat, 180, 200) };
    const r = matchTrack(graph, input);
    expect(r.segments.map((s) => s.status)).toEqual(['ajustado', 'nao-ajustado', 'ajustado']);
    expect(r.segments[1].reason).toBe('sem estrada da rede por perto');
    expect(r.segments[1].coords[0]).toEqual(input[r.segments[1].from].lonLat);
    expect(r.matchedShare).toBeLessThan(1);
  });

  it('entre duas estradas paralelas e equidistantes não ajusta (ambíguo)', () => {
    const g = new RoadGraph<P>([L('EN1', en1), L('EN2', en2)], (p) => p.ref);
    const mid = en1.slice(0, 2).map(([x, y]) => [x, y] as LonLat);
    const input = along([mid[0], [-7.991, 40.0]], 10, 20, 8); // a meio caminho (20 m de cada)
    const r = matchTrack(g, input);
    expect(r.segments.every((s) => s.status !== 'ajustado')).toBe(true);
    expect(r.segments.some((s) => s.status === 'ambiguo' && s.reason === 'outra estrada próxima é quase tão provável')).toBe(true);
    // perto de uma delas (3 m) já não é ambíguo
    const r2 = matchTrack(g, along([mid[0], [-7.991, 40.0]], 10, 3, 5));
    expect(r2.matchedShare).toBe(1);
    expect(r2.refs).toEqual(['EN1']);
  });

  it('duas faixas da mesma estrada não contam como ambiguidade', () => {
    const g = new RoadGraph<P>([L('A1', en1), L('A1', en2)], (p) => p.ref);
    const r = matchTrack(g, along([en1[0], [-7.991, 40.0]], 10, 20, 8));
    expect(r.segments.some((s) => s.status === 'ambiguo')).toBe(false);
    expect(r.refs).toEqual(['A1']);
  });

  it('um salto sem caminho pela rede corta a cadeia; troços curtos ficam por ajustar', () => {
    const isolated = new RoadGraph<P>([L('X', [[-8.0, 40.0], [-7.995, 40.0]]), L('Y', [[-7.994, 40.0], [-7.99, 40.0]])], (p) => p.ref);
    const r = matchTrack(isolated, along([[-8.0, 40.0], [-7.99, 40.0]], 10, 2));
    expect(r.segments.map((s) => s.status)).toContain('ajustado');
    expect(r.segments.filter((s) => s.status === 'ajustado').flatMap((s) => s.refs).sort()).toEqual(['X', 'Y']);
    // 2 pontos só → curto demais
    const r2 = matchTrack(graph, along([en1[0], [-7.9998, 40.0]], 10, 2));
    expect(r2.segments.every((s) => s.status === 'nao-ajustado')).toBe(true);
  });

  it('percurso vazio ou com um ponto: nada a ajustar, sem erro', () => {
    expect(matchTrack(graph, []).segments).toEqual([]);
    const one = matchTrack(graph, [{ lonLat: [-7.995, 40.0], accuracy: 5 }]);
    expect(one.segments.map((s) => s.status)).toEqual(['nao-ajustado']);
  });
});
