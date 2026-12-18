/** Recalibração de eixos importados com PK confirmados no terreno. Dados FICTÍCIOS. */
import { describe, expect, it } from 'vitest';
import { CalibratedRoute, geodesicDestination, recalibrateRoute, type LonLat, type ObservedRef } from '../src';

const start: LonLat = [-8.5, 40];
const at = (m: number) => geodesicDestination(start, 0, m);
const KM10 = [at(0), at(2500), at(5000), at(7500), at(10000)];
/** Eixo de 10 km, PK 10+000 a 20+000, com referências originais de `step` em `step` metros. */
const base = (step: number, dir: 1 | -1 = 1) =>
  new CalibratedRoute('A9', KM10, Array.from({ length: 10000 / step + 1 }, (_, i) => ({ along: i * step, pk: dir > 0 ? 10000 + i * step : 20000 - i * step })), 'oficial', 'ds', 'Projeto');
let n = 0;
const ref = (along: number, pk: number, status: ObservedRef['status'] = 'por-validar', lonLat = at(along)): ObservedRef => ({
  id: `r${++n}`, road: 'A9', pk, lonLat, accuracy: 5, direction: null, heading: null, status, createdAt: `2026-12-18T10:00:${String(n % 60).padStart(2, '0')}Z`,
});
const pkAt = (r: CalibratedRoute, along: number) => r.measureAt(along).pk;

describe('recalibrateRoute', () => {
  it('o exemplo do pedido: 10+450 na base, 10+500 confirmado (+50 m), só entre as referências vizinhas', () => {
    const b = base(5000);
    const before = JSON.stringify(b.calib);
    const r = recalibrateRoute(b, [ref(3450, 13500)]);
    expect(r.applied[0]).toMatchObject({ scope: 'local' });
    expect(r.applied[0].delta).toBeCloseTo(50, 2);
    expect(pkAt(r.route!, 3450)).toBeCloseTo(13500, 2);
    expect(pkAt(r.route!, 1725)).toBeCloseTo(11725 + 25, 1); // a meio caminho: metade da correção
    expect(pkAt(r.route!, 0)).toBeCloseTo(10000, 3);
    expect(pkAt(r.route!, 5000)).toBeCloseTo(15000, 3); // referências originais respeitadas
    expect(pkAt(r.route!, 7000)).toBeCloseTo(17000, 3); // fora do segmento: nada muda
    expect(r.segments).toMatchObject([{ alongFrom: 0, alongTo: 5000 }]);
    expect(JSON.stringify(b.calib)).toBe(before); // o original nunca é alterado
  });

  it('PK decrescente no sentido do eixo', () => {
    const r = recalibrateRoute(base(5000, -1), [ref(2500, 17530)]);
    expect(pkAt(r.route!, 2500)).toBeCloseTo(17530, 2);
    expect(r.route!.direction).toBe('decrescente');
  });

  it('referências originais de 100 em 100 m contradizem +50 m: sem efeito até haver validação', () => {
    const b = base(100);
    const c = ref(5050, 15100);
    const r = recalibrateRoute(b, [c]);
    expect(r.route).toBeNull();
    expect(r.rejected[0]).toMatchObject({ refId: c.id, reason: 'incompativel' });
    const v = recalibrateRoute(b, [{ ...c, status: 'validada' }]);
    expect(v.applied[0].scope).toBe('segmento');
    expect(pkAt(v.route!, 5050)).toBeCloseTo(15100, 2);
    expect(v.segments[0].alongTo - v.segments[0].alongFrom).toBeLessThan(1500);
    expect(pkAt(v.route!, 3000)).toBeCloseTo(13000, 3);
  });

  it('duas confirmações concordantes ajustam o segmento entre elas sem voltar a zero no meio', () => {
    const r = recalibrateRoute(base(100), [ref(3050, 13100), ref(6050, 16104)]);
    expect(r.segments).toHaveLength(1);
    expect(r.segments[0]).toMatchObject({ scope: 'segmento' });
    expect(pkAt(r.route!, 4500)).toBeCloseTo(14552, 0);
    expect(pkAt(r.route!, 9500)).toBeCloseTo(19500, 3);
  });

  it('correção de todo o eixo só com 3 confirmações validadas, concordantes e bem distribuídas', () => {
    const pts: [number, number][] = [[1050, 11350], [5050, 15350], [9050, 19350]];
    const r = recalibrateRoute(base(1000), pts.map(([a, p]) => ref(a, p, 'validada')));
    expect(r.applied.every((x) => x.scope === 'eixo')).toBe(true);
    expect(pkAt(r.route!, 10000)).toBeCloseTo(20300, 1);
    const semValidar = recalibrateRoute(base(1000), pts.map(([a, p]) => ref(a, p)));
    expect(semValidar.applied.some((x) => x.scope === 'eixo')).toBe(false);
  });

  it('leituras contraditórias no mesmo local: nenhuma; com uma validada, vale essa', () => {
    const a = ref(2500, 12510);
    const b = ref(2510, 12600);
    expect(recalibrateRoute(base(5000), [a, b]).route).toBeNull();
    const r = recalibrateRoute(base(5000), [{ ...a, status: 'validada' }, b]);
    expect(r.applied.map((x) => x.refId)).toEqual([a.id]);
    expect(r.rejected.map((x) => x.reason)).toEqual(['contraditoria']);
  });

  it('sem propagação: outra estrada, rejeitada, longe do eixo ou fora dele não entram', () => {
    const r = recalibrateRoute(base(5000), [
      { ...ref(2500, 12510), road: 'A10' },
      ref(2500, 12510, 'rejeitada'),
      ref(2500, 12510, 'validada', geodesicDestination(at(2500), 90, 80)),
      ref(0, 9000, 'validada', geodesicDestination(start, 180, 40)),
    ]);
    expect(r.route).toBeNull();
    expect(r.rejected.map((x) => x.reason).sort()).toEqual(['fora-do-eixo', 'longe-do-eixo'].sort());
  });

  it('usa a distância ao longo da estrada, não em linha reta', () => {
    const corner = at(1000);
    const bend = [start, corner, geodesicDestination(corner, 90, 1000)];
    const b = new CalibratedRoute('A9', bend, [{ along: 0, pk: 0 }, { along: 2000, pk: 2000 }], 'oficial', 'ds', 'P');
    const r = recalibrateRoute(b, [ref(0, 1020, 'por-validar', corner)]);
    expect(r.applied[0].delta).toBeCloseTo(20, 1);
    expect(pkAt(r.route!, 1500)).toBeCloseTo(1510, 1);
  });

  it('propriedade: com confirmações aleatórias o PK mantém-se monótono e os pontos aplicados batem certo', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 300; k++) {
      const b = base([100, 500, 1000, 5000, 10000][k % 5], k % 2 ? 1 : -1);
      const refs = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => {
        const a = rnd() * 10000;
        return ref(a, b.measureAt(a).pk + (rnd() - 0.5) * 300, rnd() > 0.5 ? 'validada' : 'por-validar');
      });
      const r = recalibrateRoute(b, refs);
      expect(r.applied.length + r.rejected.length).toBeLessThanOrEqual(refs.length);
      for (const x of r.applied) expect(pkAt(r.route!, x.along)).toBeCloseTo(refs.find((q) => q.id === x.refId)!.pk, 1);
    }
  });
});
