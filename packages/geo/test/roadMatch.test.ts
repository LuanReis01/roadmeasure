import { describe, expect, it } from 'vitest';
import { emptyMatch, headingGap, matchRoad, travelDirection, type RoadCandidate, type RoadMatch } from '../src';

const run = (steps: { acc?: number; heading?: number | null; c: [string, number, number][] }[], chosen: string | null = null) => {
  let state = { ...emptyMatch(), chosen };
  let match!: RoadMatch;
  for (const s of steps) {
    const c: RoadCandidate[] = s.c.map(([key, distance, bearing]) => ({ key, distance, bearing }));
    ({ state, match } = matchRoad(state, { accuracy: s.acc ?? 5, heading: s.heading ?? null }, c));
  }
  return match;
};

describe('estrada em que se está (GPS em tempo real)', () => {
  it('uma só estrada: associa, com confiança conforme a precisão', () => {
    expect(run([{ c: [['A25', 3, 90]] }])).toMatchObject({ key: 'A25', ambiguous: false, confidence: 'alta' });
    expect(run([{ acc: 40, c: [['A25', 3, 90]] }]).confidence).toBe('baixa');
  });
  it('estradas paralelas a distâncias semelhantes: ambíguo, com as duas alternativas', () => {
    const m = run([{ acc: 15, c: [['A25', 12, 90], ['EN16', 15, 92]] }]);
    expect(m).toMatchObject({ key: null, ambiguous: true });
    expect(m.options.map((o) => o.key)).toEqual(['A25', 'EN16']);
  });
  it('paralelas: posições sucessivas mais perto de uma acabam por decidir', () => {
    const c: [string, number, number][] = [['A25', 4, 90], ['EN16', 20, 90]];
    expect(run([{ acc: 12, c }]).ambiguous).toBe(true);
    expect(run(Array.from({ length: 6 }, () => ({ acc: 12, c }))).key).toBe('A25');
  });
  it('cruzamento: o rumo distingue a estrada em que se circula', () => {
    expect(run([{ heading: 88, c: [['A25', 6, 90], ['EN2', 4, 0]] }]).key).toBe('A25');
    expect(run([{ heading: null, c: [['A25', 6, 90], ['EN2', 4, 0]] }]).ambiguous).toBe(true);
  });
  it('ramo de um nó: candidato próprio, não se confunde com a estrada', () => {
    expect(run([{ heading: 120, c: [['A25', 9, 90], ['ramo:A25', 3, 121]] }, { heading: 130, c: [['A25', 25, 90], ['ramo:A25', 3, 131]] }]).key).toBe('ramo:A25');
  });
  it('ramo paralelo à mesma distância: a estrada é mais provável à partida, mas a distância continua a decidir', () => {
    let { match } = matchRoad(emptyMatch(), { accuracy: 6, heading: null }, [{ key: 'A25', distance: 0, bearing: 77 }, { key: 'ramo', distance: 6, bearing: 70, prior: -1.5 }]);
    expect(match.key).toBe('A25');
    ({ match } = matchRoad(emptyMatch(), { accuracy: 5, heading: null }, [{ key: 'A25', distance: 20, bearing: 77 }, { key: 'ramo', distance: 1, bearing: 70, prior: -1.5 }]));
    expect(match.key).toBe('ramo');
  });
  it('faixas separadas da mesma estrada contam como uma', () => {
    expect(run([{ c: [['A1', 5, 10], ['A1', 14, 190]] }]).options).toHaveLength(1);
  });
  it('a escolha do utilizador mantém-se enquanto a estrada estiver por perto', () => {
    expect(run([{ acc: 15, c: [['A25', 12, 90], ['EN16', 15, 92]] }], 'EN16').key).toBe('EN16');
    expect(run([{ c: [['A25', 5, 90]] }], 'EN16').key).toBe('A25');
  });
  it('mudar de estrada: o passado não a prende', () => {
    const old = Array.from({ length: 20 }, () => ({ heading: 0, c: [['EN2', 3, 0], ['A25', 40, 90]] as [string, number, number][] }));
    expect(run([...old, ...Array.from({ length: 4 }, () => ({ heading: 90, c: [['EN2', 30, 0], ['A25', 3, 90]] as [string, number, number][] }))]).key).toBe('A25');
  });
  it('sentido face ao PK', () => {
    expect(headingGap(350, 172)).toBe(2);
    expect(travelDirection(10, 350)).toBe('crescente');
    expect(travelDirection(170, 350)).toBe('decrescente');
    expect(travelDirection(80, 350)).toBeNull();
    expect(travelDirection(null, 0)).toBeNull();
  });
});
