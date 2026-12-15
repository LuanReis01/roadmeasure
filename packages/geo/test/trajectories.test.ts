/**
 * E3: filtro adaptativo avaliado com trajetórias de referência sintéticas (média de 10 sementes por
 * cenário). Critério de aceitação: nenhum cenário pior do que o filtro original na diferença de
 * distância nem na distância falsa parado; o erro lateral P95 pode subir no máximo 1,5 m (há menos
 * vértices, mais espaçados). Simulação ≠ validação em campo (E15).
 */
import { describe, expect, it } from 'vitest';
import { ADAPTIVE_VERSION, TRACK_PRESETS, TrackFilter, filterTrack, motionState, rejectCounts, type MotionSample, type RawFix } from '../src';
import { SCENARIOS, averageOver, compareScenario, simulate } from './trajectories';

const SEEDS = 10;
const results = new Map(SCENARIOS.map((sc) => [sc.name, averageOver(sc, SEEDS, (s) => compareScenario(s, TRACK_PRESETS[s.mode]))]));
const res = (prefix: string) => [...results.entries()].find(([k]) => k.startsWith(prefix))![1];

describe('E3: trajetórias de referência (adaptativo vs original)', () => {
  for (const sc of SCENARIOS) {
    it(`não piora: ${sc.name}`, () => {
      const { orig, adapt } = results.get(sc.name)!;
      expect(adapt.absDiff).toBeLessThanOrEqual(orig.absDiff + 0.5);
      expect(adapt.falseStill).toBeLessThanOrEqual(orig.falseStill + 0.5);
      expect(adapt.p95).toBeLessThanOrEqual(orig.p95 + 1.5);
    });
  }

  it('parado sem velocidade do aparelho: a distância falsa desce para menos de 20 % da original', () => {
    for (const p of ['Parado 2 min (sem velocidade, ±5 m)', 'Parado 2 min (sem velocidade, ±10 m)']) {
      const { orig, adapt } = res(p);
      expect(adapt.falseStill).toBeLessThan(0.2 * orig.falseStill);
    }
    expect(res('Caminhada com paragem de 1 min (sem').adapt.falseStill).toBeLessThan(0.5 * res('Caminhada com paragem de 1 min (sem').orig.falseStill);
    expect(res('Automóvel em fila').adapt.falseStill).toBeLessThan(0.5 * res('Automóvel em fila').orig.falseStill);
  });

  it('caminhada lenta não é eliminada: a distância medida não fica abaixo da real', () => {
    for (const p of ['Caminhada lenta 0,5 m/s (sem velocidade)', 'Caminhada lenta 0,5 m/s (±10 m)']) {
      const { adapt } = res(p);
      expect(adapt.length).toBeGreaterThan(0.9 * adapt.refLength);
    }
  });

  it('curvas e cantos: a diferença de distância melhora nos quarteirões e não piora na rotunda', () => {
    expect(res('Quarteirões').adapt.absDiff).toBeLessThan(res('Quarteirões').orig.absDiff);
    expect(res('Rotunda').adapt.absDiff).toBeLessThanOrEqual(res('Rotunda').orig.absDiff);
  });

  it('o automóvel em andamento fica exatamente igual (as regras só atuam com espaçamento curto)', () => {
    const { orig, adapt } = res('Automóvel 50 km/h');
    expect(adapt.length).toBeCloseTo(orig.length, 6);
  });
});

describe('E3: compatibilidade e regras', () => {
  it('os percursos novos gravam a versão das regras; sem ela, o filtro é o original', () => {
    expect(TRACK_PRESETS.pe.adaptive).toBe(ADAPTIVE_VERSION);
    expect(TRACK_PRESETS.carro.adaptive).toBe(ADAPTIVE_VERSION);
    const { adaptive: _a, ...orig } = TRACK_PRESETS.pe;
    const f = new TrackFilter(orig);
    expect(f.motion).toBeNull();
    expect(f.closePart()).toEqual([]);
    // decisões do filtro original num cenário fixo (regressão: os percursos antigos não mudam)
    const sim = simulate(SCENARIOS.find((s) => s.name.startsWith('Caminhada com paragem de 1 min (sem'))!);
    const dec = filterTrack(sim.fixes.map((x) => ({ ...x, part: 0 })), orig);
    expect({ ok: dec.filter((d) => d.status === 'ok').length, ...rejectCounts(dec.map((d) => ({ status: d.status, reason: d.reason }))) }).toMatchInlineSnapshot(`
      {
        "ok": 62,
        "proximo": 112,
      }
    `);
  });

  it('estado de movimento pela janela: parado, a pé, veículo; sem posições suficientes → null', () => {
    const mk = (n: number, v: number, jitter = 0): MotionSample[] =>
      Array.from({ length: n }, (_, k) => ({ t: k * 1000, lon: -8.5 + (v * k) / 85_000 + ((k % 3) - 1) * jitter, lat: 40.2, acc: 5 }));
    expect(motionState(mk(5, 1.4))).toBeNull();
    expect(motionState(mk(30, 0, 0.00002))).toBe('parado');
    expect(motionState(mk(30, 1.4))).toBe('a-pe');
    expect(motionState(mk(30, 0.6))).toBe('lento');
    expect(motionState(mk(30, 14))).toBe('veiculo');
  });

  it('fecho da parte: a última posição rejeitada só por "próximo" passa a aceite (a medição chega ao fim)', () => {
    const fixes: (RawFix & { part: number })[] = [];
    for (let k = 0; k < 12; k++) fixes.push({ t: k * 1000, lon: -8.5 + (k * 3) / 85_000, lat: 40.2, acc: 5, speed: 3, heading: 90, alt: null, part: 0 });
    // última posição 2 m depois da anterior (abaixo do espaçamento de 5 m)
    fixes.push({ ...fixes[11], t: 12_000, lon: fixes[11].lon + 2 / 85_000 });
    const dec = filterTrack(fixes, TRACK_PRESETS.pe);
    expect(dec[12].status).toBe('ok');
    const { adaptive: _a, ...orig } = TRACK_PRESETS.pe;
    expect(filterTrack(fixes, orig)[12]).toMatchObject({ status: 'rejeitado', reason: 'proximo' });
  });
});
