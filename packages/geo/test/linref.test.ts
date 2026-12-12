import { describe, expect, it } from 'vitest';
import {
  CalibratedRoute,
  Route,
  SegmentIndex,
  calibrateFromMarkers,
  chainLines,
  formatPk,
  geodesicDestination,
  geodesicDistance,
  parsePkQuery,
  parsePkValue,
  polylineLength,
  type LonLat,
} from '../src';

/** Eixo de teste: 5 km para Norte a partir de (40°N, 8,4°W), vértices a cada 50 m (geometria exata conhecida). */
const ORIGIN: LonLat = [-8.4, 40.0];
function northLine(lengthM = 5000, step = 50, start: LonLat = ORIGIN): LonLat[] {
  const pts: LonLat[] = [];
  for (let s = 0; s <= lengthM; s += step) pts.push(geodesicDestination(start, 0, s));
  return pts;
}
/** Ponto a `along` m do início do eixo, desviado `offset` m para Este. */
const pointNear = (along: number, offset = 0): LonLat => geodesicDestination(geodesicDestination(ORIGIN, 0, along), 90, offset);

describe('Geodesia (WGS84, Karney)', () => {
  it('1° de longitude no Equador = 111 319,491 m', () => {
    expect(geodesicDistance([0, 0], [1, 0])).toBeCloseTo(111319.491, 2);
  });
  it('1° de latitude a partir do Equador = 110 574,389 m', () => {
    expect(geodesicDistance([0, 0], [0, 1])).toBeCloseTo(110574.389, 2);
  });
  it('comprimento da polilinha = soma dos segmentos', () => {
    expect(polylineLength(northLine())).toBeCloseTo(5000, 3);
  });
});

describe('Route — projeção sobre o eixo', () => {
  const r = new Route(northLine());

  it('distância ao longo do eixo e distância perpendicular com erro < 5 cm', () => {
    const p = r.project(pointNear(1234.5, 20));
    expect(Math.abs(p.along - 1234.5)).toBeLessThan(0.05);
    expect(Math.abs(p.offset - 20)).toBeLessThan(0.05);
    expect(p.side).toBe('direita'); // eixo para Norte, ponto a Este
    expect(r.project(pointNear(3000, -15)).side).toBe('esquerda');
  });

  it('pointAt é o inverso de project', () => {
    const q = r.pointAt(2777.7);
    expect(Math.abs(r.project(q).along - 2777.7)).toBeLessThan(0.01);
  });

  it('pontos para lá das extremidades projetam nas extremidades', () => {
    expect(r.project(pointNear(-100)).along).toBe(0);
    expect(r.project(pointNear(5300)).along).toBeCloseTo(5000, 3);
  });
});

describe('CalibratedRoute — PK por referenciação linear', () => {
  // PK decrescente no sentido Norte: along 0 → PK 105+000 … along 5000 → PK 100+000
  const calib = [0, 1000, 2000, 3000, 4000, 5000].map((a) => ({ along: a, pk: 105000 - a }));
  const cr = new CalibratedRoute('A1', northLine(), calib, 'nao-oficial', 'teste', 'Teste');

  it('sentido decrescente detetado', () => {
    expect(cr.direction).toBe('decrescente');
    expect(cr.pkMin).toBe(100000);
    expect(cr.pkMax).toBe(105000);
  });

  it('PK de um ponto com erro < 1 m (requisito da fase)', () => {
    const res = cr.locate(pointNear(2500, 12));
    expect(Math.abs(res.pk - 102500)).toBeLessThan(1);
    expect(res.extrapolated).toBe(false);
    expect(Math.abs(res.offset - 12)).toBeLessThan(0.1);
    // sentido crescente = Sul; ponto a Este fica à esquerda de quem segue para Sul
    expect(res.side).toBe('esquerda');
    expect(Math.abs(res.increasingBearing - 180)).toBeLessThan(0.01);
  });

  it('interpolação proporcional quando os marcos não distam exatamente 1000 m', () => {
    // marcos físicos: PK 0+000 em along 0, PK 1+000 em along 1010 (troço com 1010 m reais)
    const c2 = new CalibratedRoute('EN1', northLine(), [{ along: 0, pk: 0 }, { along: 1010, pk: 1000 }], 'manual', 'm', 'M');
    expect(c2.direction).toBe('crescente');
    expect(c2.measureAt(505).pk).toBeCloseTo(500, 6);
  });

  it('extrapolação fora dos marcos é assinalada como estimativa', () => {
    const c3 = new CalibratedRoute('EN1', northLine(), [{ along: 1000, pk: 50000 }, { along: 2000, pk: 51000 }], 'manual', 'm', 'M');
    const m = c3.measureAt(2300);
    expect(m.extrapolated).toBe(true);
    expect(m.pk).toBeCloseTo(51300, 6);
    expect(m.distanceToReference).toBeCloseTo(300, 6);
  });

  it('alongAt inverte measureAt e devolve null fora do intervalo', () => {
    expect(cr.alongAt(101250)).toBeCloseTo(3750, 6);
    expect(cr.alongAt(99000)).toBeNull();
  });

  it('marcas de PK a cada 100 m', () => {
    const ticks = cr.ticks(100);
    expect(ticks.length).toBe(51); // 100+000 … 105+000
    expect(ticks.every((t) => t.pk % 100 === 0)).toBe(true);
    for (let i = 1; i < ticks.length; i++) {
      expect(Math.abs(geodesicDistance(ticks[i - 1].point, ticks[i].point) - 100)).toBeLessThan(0.01);
    }
    // cada marca, identificada de novo, devolve o próprio PK
    for (const t of ticks.filter((_, i) => i % 10 === 3)) expect(Math.abs(cr.locate(t.point).pk - t.pk)).toBeLessThan(0.05);
  });

  it('rejeita calibração não monótona', () => {
    expect(
      () => new CalibratedRoute('A1', northLine(), [{ along: 0, pk: 0 }, { along: 100, pk: 200 }, { along: 200, pk: 100 }], 'manual', 'x', 'x'),
    ).toThrow();
  });
});

describe('Calibração a partir de marcos sobre a rede', () => {
  const full = northLine(6000);
  // eixo da estrada dividido em 2 troços, um deles digitalizado ao contrário
  const partA = full.slice(0, 61); // 0–3000 m
  const partB = full.slice(60).reverse(); // 3000–6000 m, invertido

  it('chainLines junta troços contíguos', () => {
    const chains = chainLines([partA, partB]);
    expect(chains).toHaveLength(1);
    expect(polylineLength(chains[0])).toBeCloseTo(6000, 2);
  });

  it('associa marcos, ignora outliers e marcos fora do eixo', () => {
    const markers = [
      ...[0, 1000, 2000, 3000, 4000, 5000, 6000].map((a) => ({ road: 'A1', pk: 200000 + a, lonLat: pointNear(a, 8) })),
      { road: 'A1', pk: 999000, lonLat: pointNear(2500, 5) }, // outlier (quebra a sequência)
      { road: 'A1', pk: 300000, lonLat: pointNear(1500, 400) }, // a 400 m do eixo
      { road: 'IP3', pk: 1000, lonLat: pointNear(100) }, // estrada sem geometria
    ];
    const rep = calibrateFromMarkers(new Map([['A1', [partA, partB]]]), markers, {
      quality: 'nao-oficial',
      sourceId: 's',
      sourceName: 'S',
    });
    expect(rep.routes).toHaveLength(1);
    expect(rep.used).toBe(7);
    expect(rep.unmatched).toHaveLength(3);
    expect(rep.warnings.some((w) => w.includes('IP3'))).toBe(true);
    expect(rep.warnings.some((w) => w.includes('sequência'))).toBe(true);
    const res = rep.routes[0].locate(pointNear(4321, -3));
    expect(Math.abs(res.pk - 204321)).toBeLessThan(1);
  });
});

describe('Índice espacial', () => {
  it('devolve o mesmo resultado que a pesquisa exaustiva', () => {
    const lines = Array.from({ length: 40 }, (_, i) =>
      ({ coords: northLine(2000, 100, [-8.4 + i * 0.003, 40 + (i % 5) * 0.004]), props: { id: i } }),
    );
    const idx = new SegmentIndex(lines);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 200; k++) {
      const p: LonLat = [-8.41 + rnd() * 0.14, 39.99 + rnd() * 0.05];
      const hit = idx.nearest(p, 300);
      let brute = { d: Infinity, id: -1 };
      for (const l of lines) {
        const d = new Route(l.coords).project(p).offset;
        if (d < brute.d) brute = { d, id: l.props.id };
      }
      if (brute.d <= 299) {
        expect(hit).not.toBeNull();
        expect(Math.abs(hit!.distance - brute.d)).toBeLessThan(0.05);
      } else if (brute.d > 301) expect(hit).toBeNull();
    }
  });
});

describe('Formatos de PK', () => {
  it('formatPk', () => {
    expect(formatPk(100250)).toBe('100+250');
    expect(formatPk(5)).toBe('0+005');
    expect(formatPk(99999.7)).toBe('100+000');
    expect(formatPk(1234.56, 1)).toBe('1+234.6');
  });
  it('parsePkValue', () => {
    expect(parsePkValue('100+250')).toBe(100250);
    expect(parsePkValue('PK 12 + 5,5')).toBe(12005.5);
    expect(parsePkValue('100,25')).toBe(100250);
    expect(parsePkValue('100.25', 'm')).toBe(100.25);
    expect(parsePkValue('1+1000')).toBeNull();
    expect(parsePkValue('abc')).toBeNull();
    expect(parsePkValue(12.5)).toBe(12500);
  });
  it('parsePkQuery', () => {
    expect(parsePkQuery('A1 PK 100+250')).toEqual({ road: 'A1', pk: 100250 });
    expect(parsePkQuery('a1 100+250')).toEqual({ road: 'A1', pk: 100250 });
    expect(parsePkQuery('EN125 km 12,5')).toEqual({ road: 'EN125', pk: 12500 });
    expect(parsePkQuery('N 1 pk 5')).toEqual({ road: 'EN1', pk: 5000 });
    expect(parsePkQuery('A1')).toBeNull();
    expect(parsePkQuery('EN 125')).toBeNull(); // é uma estrada, não um PK
    expect(parsePkQuery('Coimbra 12')).toBeNull();
  });
});
