/**
 * Referências observadas: calibração troço a troço e controlo de qualidade.
 * DADOS FICTÍCIOS — estrada "A99" inventada (eixo reto N-S perto de Coimbra).
 */
import { describe, expect, it } from 'vitest';
import { Route, calibrateReferences, geodesicDestination, type LonLat, type ObservedRef } from '../src/index';

// eixo fictício com ~5,5 km, digitalizado de sul para norte, com vértices intermédios
const AXIS: LonLat[] = [[-8.4, 40.0], [-8.4, 40.01], [-8.4, 40.02], [-8.4, 40.03], [-8.4, 40.04], [-8.4, 40.05]];
const axis = new Route(AXIS);
const lines = new Map<string, LonLat[][]>([['A99', [AXIS]]]);

let n = 0;
/** Referência fictícia a `along` m do início do eixo, opcionalmente afastada `offset` m para leste. */
function ref(pk: number, along: number, extra: Partial<ObservedRef> & { offset?: number } = {}): ObservedRef {
  const { offset = 3, ...rest } = extra;
  const onAxis = axis.pointAt(along);
  return {
    id: `r${++n}`,
    road: 'A99',
    pk,
    lonLat: offset ? geodesicDestination(onAxis, 90, offset) : onAxis,
    accuracy: 5,
    direction: null,
    heading: null,
    status: 'por-validar',
    createdAt: `2026-12-11T10:00:${String(n % 60).padStart(2, '0')}Z`,
    ...rest,
  };
}
const codes = (r: ReturnType<typeof calibrateReferences>, id?: string) => r.issues.filter((i) => !id || i.refId === id).map((i) => i.code);

describe('cálculo de PK intermédios', () => {
  it('A99 12+000 e 13+000 → marcas de 100 m de 12+000 a 13+000 (11 valores)', () => {
    const r = calibrateReferences(lines, [ref(12000, 1000), ref(13000, 2000)]);
    expect(r.runs).toHaveLength(1);
    const ticks = r.runs[0].route.ticks(100).map((t) => t.pk);
    expect(ticks).toEqual([12000, 12100, 12200, 12300, 12400, 12500, 12600, 12700, 12800, 12900, 13000]);
    // o PK 12+500 fica a meio caminho ao longo do eixo (erro < 0,5 m)
    const along = r.runs[0].route.alongAt(12500)!;
    expect(Math.abs(along - 1500)).toBeLessThan(0.5);
    expect(r.segments[0].quality).toBe('boa');
    expect(r.issues).toEqual([]);
  });

  it('quilometragem decrescente no sentido de digitalização', () => {
    const r = calibrateReferences(lines, [ref(20000, 1000), ref(19000, 2000), ref(18000, 3000)]);
    const route = r.runs[0].route;
    expect(route.direction).toBe('decrescente');
    expect(route.locate(axis.pointAt(1500)).pk).toBeCloseTo(19500, 0);
    expect(route.ticks(100)[0].pk).toBe(18000);
    expect(route.ticks(100)).toHaveLength(21);
  });

  it('não extrapola: fora do intervalo entre referências não há PK calculado', () => {
    const r = calibrateReferences(lines, [ref(12000, 1000), ref(13000, 2000)]);
    const route = r.runs[0].route;
    expect(route.alongAt(11900)).toBeNull();
    expect(route.alongAt(13100)).toBeNull();
    expect(route.locate(axis.pointAt(500)).extrapolated).toBe(true);
    expect(r.coverage[0].calibrated).toBeCloseTo(1000, 0);
    expect(r.coverage[0].percent).toBeCloseTo((100 * 1000) / axis.length, 3);
  });

  it('uma só referência não calibra nada', () => {
    const r = calibrateReferences(lines, [ref(12000, 1000)]);
    expect(r.runs).toHaveLength(0);
    expect(r.coverage[0].calibrated).toBe(0);
  });

  it('cobertura: referências, espaçamentos e extensão', () => {
    const r = calibrateReferences(lines, [ref(10000, 500), ref(11000, 1500), ref(13000, 3500)]);
    const c = r.coverage[0];
    expect(c.refs).toBe(3);
    expect(c.used).toBe(3);
    expect(c.spacings.map(Math.round)).toEqual([1000, 2000]);
    expect(c.calibrated).toBeCloseTo(3000, 0);
    expect(c.uncalibrated).toBeCloseTo(axis.length - 3000, 0);
    // troços sem calibração: antes da 1.ª e depois da última referência
    expect(c.gaps.map((g) => [Math.round(g.from), Math.round(g.to)])).toEqual([
      [0, 500],
      [3500, Math.round(axis.length)],
    ]);
    expect(c.gaps.reduce((s, g) => s + g.length, 0)).toBeCloseTo(c.uncalibrated, 3);
  });
});

describe('faixas de rodagem separadas (um eixo por faixa na RRN)', () => {
  // faixa oposta fictícia a 20 m para leste, digitalizada no sentido contrário
  const OPP: LonLat[] = AXIS.map((p) => geodesicDestination(p, 90, 20)).reverse();
  const dual = new Map<string, LonLat[][]>([['A99', [AXIS, OPP]]]);

  it('referências em faixas opostas calibram a mesma quilometragem e a extensão não é contada duas vezes', () => {
    const a = ref(12000, 1000);
    const b = { ...ref(13000, 2000, { offset: 0 }), lonLat: geodesicDestination(axis.pointAt(2000), 90, 19) }; // na faixa oposta
    const r = calibrateReferences(dual, [a, b]);
    expect(r.axes.get('A99')).toHaveLength(1);
    expect(r.issues).toEqual([]);
    expect(r.runs).toHaveLength(1);
    expect(r.runs[0].route.ticks(100)).toHaveLength(11);
    expect(r.coverage[0].length).toBeCloseTo(axis.length, 0);
    expect(r.projections.get(b.id)!.offset).toBeLessThan(2); // medido à faixa onde foi registada
  });
});

describe('controlo de qualidade', () => {
  it('duplicada: mesmo PK no mesmo local → uma não é usada', () => {
    const a = ref(12000, 1000, { accuracy: 8 });
    const b = ref(12001, 1005, { accuracy: 3 });
    const r = calibrateReferences(lines, [a, b, ref(13000, 2000)]);
    expect(codes(r, a.id)).toContain('duplicada'); // fica a de melhor precisão
    expect(r.used.has(b.id)).toBe(true);
    expect(r.used.has(a.id)).toBe(false);
  });

  it('contraditória: PK muito diferentes no mesmo local → erro em ambas', () => {
    const a = ref(12000, 1000);
    const b = ref(15000, 1010);
    const r = calibrateReferences(lines, [a, b, ref(13000, 2000)]);
    expect(codes(r, a.id)).toContain('contraditoria');
    expect(codes(r, b.id)).toContain('contraditoria');
    expect(r.runs).toHaveLength(0);
  });

  it('a referência validada prevalece numa contradição', () => {
    const a = ref(12000, 1000, { status: 'validada' });
    const b = ref(15000, 1010);
    const r = calibrateReferences(lines, [a, b, ref(13000, 2000)]);
    expect(codes(r, a.id)).not.toContain('contraditoria');
    expect(codes(r, b.id)).toContain('contraditoria');
    expect(r.runs).toHaveLength(1);
  });

  it('mesmo PK em dois locais distantes → contraditória', () => {
    const a = ref(12000, 1000);
    const b = ref(12000, 3000);
    const r = calibrateReferences(lines, [a, b]);
    expect(codes(r, a.id)).toContain('contraditoria');
  });

  it('fora de sequência: erro de introdução (21+000 em vez de 12+000) é excluído', () => {
    const wrong = ref(21000, 2000);
    const r = calibrateReferences(lines, [ref(10000, 0), ref(11000, 1000), wrong, ref(13000, 3000), ref(14000, 4000)]);
    expect(codes(r, wrong.id)).toContain('fora-de-sequencia');
    expect(r.used.has(wrong.id)).toBe(false);
    expect(r.runs).toHaveLength(1);
    expect(r.runs[0].refIds).toHaveLength(4);
  });

  it('PK incompatível com a distância (escala 0,7) → troço não interpolado', () => {
    const a = ref(10000, 1000);
    const b = ref(10700, 2000);
    const r = calibrateReferences(lines, [a, b]);
    expect(codes(r, a.id)).toContain('mudanca-alinhamento');
    expect(r.segments[0].broken).toBe(true);
    expect(r.runs).toHaveLength(0);
  });

  it('mudança de alinhamento a meio: cada lado calibrado separadamente', () => {
    // 10→11 km normal; salto de PK (12,5 → 13,5) a 1 km de distância; 13,5→14,5 normal
    const r = calibrateReferences(lines, [ref(10000, 0), ref(11000, 1000), ref(13500, 2000), ref(14500, 3000)]);
    expect(r.runs).toHaveLength(2);
    expect(r.runs.map((x) => [x.route.pkMin, x.route.pkMax])).toEqual([[10000, 11000], [13500, 14500]]);
  });

  it('escala 0,9 → aviso "PK incompatível", calibração fraca mas usada', () => {
    const a = ref(10000, 1000);
    const b = ref(10900, 2000);
    const r = calibrateReferences(lines, [a, b]);
    expect(codes(r, a.id)).toContain('pk-incompativel');
    expect(r.runs).toHaveLength(1);
    expect(r.segments[0].quality).toBe('fraca');
  });

  it('coordenadas afastadas do eixo', () => {
    const far = ref(11000, 1500, { offset: 120 });
    const near = ref(11000, 1500, { offset: 25, accuracy: 4 });
    const r = calibrateReferences(lines, [far]);
    expect(codes(r, far.id)).toEqual(['fora-do-eixo']);
    expect(codes(calibrateReferences(lines, [near]), near.id)).toEqual(['longe-do-eixo']);
  });

  it('erros de introdução: estrada inexistente, PK inválido, fora de Portugal', () => {
    const r = calibrateReferences(lines, [
      { ...ref(1000, 100), id: 'x1', road: 'A999' },
      { ...ref(-5, 100), id: 'x2' },
      { ...ref(1000, 100), id: 'x3', lonLat: [8.4, 40.1] },
    ]);
    expect(codes(r, 'x1')).toEqual(['estrada-desconhecida']);
    expect(codes(r, 'x2')).toEqual(['pk-invalido']);
    expect(codes(r, 'x3')).toEqual(['fora-de-portugal']);
  });

  it('sentido declarado incoerente com o rumo GPS', () => {
    // PK cresce para norte; o observador declara "crescente" mas desloca-se para sul (180°)
    const bad = ref(12000, 1000, { direction: 'crescente', heading: 180 });
    const ok = ref(13000, 2000, { direction: 'crescente', heading: 2 });
    const r = calibrateReferences(lines, [bad, ok]);
    expect(codes(r, bad.id)).toContain('sentido-inconsistente');
    expect(codes(r, ok.id)).not.toContain('sentido-inconsistente');
  });

  it('referências rejeitadas são ignoradas (mas não apagadas)', () => {
    const rej = ref(21000, 1500, { status: 'rejeitada' });
    const r = calibrateReferences(lines, [ref(12000, 1000), rej, ref(13000, 2000)]);
    expect(codes(r, rej.id)).toEqual([]);
    expect(r.used.has(rej.id)).toBe(false);
    expect(r.runs).toHaveLength(1);
  });
});
