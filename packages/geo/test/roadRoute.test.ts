import { describe, expect, it } from 'vitest';
import { RoadGraph, SegmentIndex, geodesicDistance, polylineLength, roadPathBetween, type LonLat } from '../src';

type P = { ref: string };
const L = (ref: string, coords: LonLat[]) => ({ coords, props: { ref } });

// Rede de teste (≈ Portugal, 41° N):
//  - "EN1": estrada com uma curva em U (sobe, vira e desce);
//  - "EN2": liga ao fim da EN1 e segue para leste;
//  - "EN3": linha que cruza a EN2 a meio (cruzamento em vértice partilhado, sem extremo);
//  - "ROT": rotunda (anel fechado) ligada ao fim da EN2.
const D = 0.001; // ≈ 84 m em longitude, 111 m em latitude
const en1: LonLat[] = [
  [-8.6, 41.1],
  [-8.6, 41.1 + 2 * D],
  [-8.6 + D, 41.1 + 3 * D],
  [-8.6 + 2 * D, 41.1 + 2 * D],
  [-8.6 + 2 * D, 41.1],
];
const en2: LonLat[] = [
  [-8.6 + 2 * D, 41.1],
  [-8.6 + 4 * D, 41.1],
  [-8.6 + 6 * D, 41.1],
];
const en3: LonLat[] = [
  [-8.6 + 4 * D, 41.1 - 2 * D],
  [-8.6 + 4 * D, 41.1],
  [-8.6 + 4 * D, 41.1 + 2 * D],
];
const ring: LonLat[] = [
  [-8.6 + 6 * D, 41.1],
  [-8.6 + 7 * D, 41.1 + D],
  [-8.6 + 8 * D, 41.1],
  [-8.6 + 7 * D, 41.1 - D],
  [-8.6 + 6 * D, 41.1],
];
const lines = [L('EN1', en1), L('EN2', en2), L('EN3', en3), L('ROT', ring)];
const graph = new RoadGraph<P>(lines, (p) => p.ref);

describe('caminho pela estrada (medição por pontos)', () => {
  it('na mesma estrada, acompanha a curva (mais longo do que a linha reta)', () => {
    const a: LonLat = [-8.6 + 0.00002, 41.1 + 0.5 * D]; // perto da EN1, lado oeste
    const b: LonLat = [-8.6 + 2 * D - 0.00002, 41.1 + 0.5 * D]; // lado leste da curva
    const r = roadPathBetween(graph, a, b);
    if (typeof r === 'string') throw new Error(r);
    const straight = geodesicDistance(a, b);
    expect(r.length).toBeGreaterThan(straight * 3); // vai lá acima e volta
    expect(r.coords).toContainEqual(en1[2]); // passa pelo topo da curva
    expect(r.refs).toEqual(['EN1']);
    expect(r.length).toBeCloseTo(polylineLength(r.coords), 6);
  });

  it('muda de estrada no ponto de ligação e o sentido do caminho é do ponto inicial para o final', () => {
    const a: LonLat = [-8.6, 41.1 + D]; // EN1
    const b: LonLat = [-8.6 + 5 * D, 41.1]; // EN2
    const r = roadPathBetween(graph, a, b);
    if (typeof r === 'string') throw new Error(r);
    expect(r.refs).toEqual(['EN1', 'EN2']);
    expect(geodesicDistance(r.coords[0], a)).toBeLessThan(1);
    expect(geodesicDistance(r.coords[r.coords.length - 1], b)).toBeLessThan(1);
    // inverso: mesmo comprimento, sentido oposto
    const back = roadPathBetween(graph, b, a);
    if (typeof back === 'string') throw new Error(back);
    expect(back.length).toBeCloseTo(r.length, 3);
    expect(back.refs).toEqual(['EN2', 'EN1']);
  });

  it('usa cruzamentos a meio de uma linha (vértice partilhado)', () => {
    const a: LonLat = [-8.6 + 4 * D, 41.1 + 1.5 * D]; // EN3, a norte
    const b: LonLat = [-8.6 + 5.5 * D, 41.1]; // EN2, a leste do cruzamento
    const r = roadPathBetween(graph, a, b);
    if (typeof r === 'string') throw new Error(r);
    expect(r.refs).toEqual(['EN3', 'EN2']);
    const expected = geodesicDistance(a, [-8.6 + 4 * D, 41.1]) + geodesicDistance([-8.6 + 4 * D, 41.1], b);
    expect(r.length).toBeCloseTo(expected, 0);
  });

  it('contorna a rotunda pelo lado mais curto', () => {
    const a: LonLat = [-8.6 + 5 * D, 41.1]; // EN2
    const b: LonLat = [-8.6 + 8 * D, 41.1]; // lado oposto da rotunda
    const r = roadPathBetween(graph, a, b);
    if (typeof r === 'string') throw new Error(r);
    expect(r.refs).toEqual(['EN2', 'ROT']);
    expect(r.length).toBeGreaterThan(geodesicDistance(a, b)); // não atravessa a rotunda a direito
  });

  it('os dois pontos encaixam no mesmo sítio → mesmo-ponto (não "sem ligação")', () => {
    expect(roadPathBetween(graph, [-8.6, 41.1 + D], [-8.6 + 0.000002, 41.1 + D])).toBe('mesmo-ponto');
  });

  it('fora da rede (ponto longe de qualquer estrada) → recorre à linha reta', () => {
    expect(roadPathBetween(graph, [-8.6, 41.1 + D], [-8.5, 41.2])).toBe('fora-da-rede');
  });

  it('estradas sem ligação entre si → sem-ligacao', () => {
    const isolated = [L('A', [[-8.0, 40.0], [-8.0, 40.01]] as LonLat[]), L('B', [[-8.01, 40.0], [-8.01, 40.01]] as LonLat[])];
    const g = new RoadGraph<P>(isolated, (p) => p.ref);
    expect(roadPathBetween(g, [-8.0, 40.005], [-8.01, 40.005])).toBe('sem-ligacao');
  });

  it('entroncamento em "T": a linha termina a meio de outra, sem vértice comum', () => {
    const t = [L('Principal', [[-8.0, 40.0], [-8.0, 40.02]] as LonLat[]), L('Ramal', [[-7.99, 40.01], [-8.0 + 0.00001, 40.01]] as LonLat[])];
    const g = new RoadGraph<P>(t, (p) => p.ref);
    const r = roadPathBetween(g, [-7.995, 40.01], [-8.0, 40.015]);
    if (typeof r === 'string') throw new Error(r);
    expect(r.refs).toEqual(['Ramal', 'Principal']);
    const corner: LonLat = [-8.0, 40.01];
    expect(r.length).toBeCloseTo(geodesicDistance([-7.995, 40.01], corner) + geodesicDistance(corner, [-8.0, 40.015]), -1);
    // as linhas originais não são alteradas
    expect(t[0].coords).toHaveLength(2);
  });

  it('extremos a menos de 3 m são considerados ligados (digitalização imperfeita)', () => {
    const near = [L('X', [[-8.0, 40.0], [-8.0, 40.01]] as LonLat[]), L('Y', [[-8.0 + 0.00002, 40.01], [-7.99, 40.01]] as LonLat[])];
    const g = new RoadGraph<P>(near, (p) => p.ref);
    const r = roadPathBetween(g, [-8.0, 40.005], [-7.995, 40.01]);
    expect(typeof r).not.toBe('string');
  });
});
