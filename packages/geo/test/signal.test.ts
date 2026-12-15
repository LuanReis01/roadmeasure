/**
 * Avaliação da qualidade do sinal GPS (E2). Posições SIMULADAS — não são dados de campo.
 */
import { describe, expect, it } from 'vitest';
import { assessSignal, geodesicDestination, levelFromAccuracy, type LonLat, type SignalSample } from '../src';

const P: LonLat = [-8.4, 40.2];
const T0 = 1_700_000_000_000;

/** `n` posições a cada `dtS` s, a andar `step` m para leste (step 0 = parado). */
function walk(n: number, { dtS = 1, step = 1.4, acc = 4, speed = 1.4 as number | null } = {}): SignalSample[] {
  return Array.from({ length: n }, (_, i) => {
    const [lon, lat] = geodesicDestination(P, 90, i * step);
    const t = T0 + i * dtS * 1000;
    return { t, rx: t + 200, lon, lat, acc, speed };
  });
}
const nowAfter = (s: SignalSample[], ms = 500) => s[s.length - 1].rx + ms;

describe('avaliação do sinal GPS', () => {
  it('sem posições → null; classificação base pela precisão declarada', () => {
    expect(assessSignal([], T0)).toBeNull();
    expect([3, 10, 30, 80].map(levelFromAccuracy)).toEqual(['bom', 'razoável', 'fraco', 'mau']);
  });

  it('caminhada estável com ± 4 m → bom, adequado, sem motivos', () => {
    const s = walk(20);
    const q = assessSignal(s, nowAfter(s))!;
    expect(q).toMatchObject({ level: 'bom', usable: true, reasons: [], jumps: 0 });
    expect(q.intervalS).toBeCloseTo(1, 5);
  });

  it('poucas posições: nunca "bom" (não há como avaliar a estabilidade)', () => {
    const s = walk(2);
    const q = assessSignal(s, nowAfter(s))!;
    expect(q.level).toBe('razoável');
    expect(q.reasons[0]).toMatch(/poucas posições/);
  });

  it('sem posições há > 15 s → desatualizado e não adequado', () => {
    const s = walk(10);
    const q = assessSignal(s, nowAfter(s, 20_000))!;
    expect(q).toMatchObject({ level: 'desatualizado', usable: false });
    expect(q.reasons[0]).toMatch(/sem posições há 20 s/);
  });

  it('posições pouco frequentes (uma a cada 8 s) → no máximo fraco', () => {
    const s = walk(4, { dtS: 8, step: 11 });
    const q = assessSignal(s, nowAfter(s))!;
    expect(q.level).toBe('fraco');
    expect(q.usable).toBe(false);
    expect(q.reasons.join()).toMatch(/uma a cada 8,0 s/);
  });

  it('salto de posição (300 m num segundo) → fraco, com o número de saltos', () => {
    const s = walk(10);
    const [lon, lat] = geodesicDestination([s[5].lon, s[5].lat], 0, 300);
    s[6] = { ...s[6], lon, lat };
    const q = assessSignal(s, nowAfter(s))!;
    expect(q.jumps).toBe(2); // ida e volta
    expect(q.level).toBe('fraco');
  });

  it('precisão declarada instável (4 ↔ 25 m) desce um nível', () => {
    const s = walk(10).map((x, i) => ({ ...x, acc: i % 2 ? 25 : 4 }));
    s[s.length - 1].acc = 4;
    const q = assessSignal(s, nowAfter(s))!;
    expect(q.level).toBe('razoável');
    expect(q.reasons.join()).toMatch(/instável \(± 4,0 a 25 m\)/);
  });

  it('parado com oscilação maior do que a precisão declarada (aparelho otimista) desce um nível', () => {
    const s = walk(10, { step: 0, acc: 3, speed: 0 }).map((x, i) => {
      const [lon, lat] = geodesicDestination(P, i * 72, 8);
      return { ...x, lon, lat };
    });
    const q = assessSignal(s, nowAfter(s))!;
    expect(q.dispersion).toBeCloseTo(8, 0);
    expect(q.level).toBe('razoável');
    expect(q.reasons.join()).toMatch(/oscila ≈ 8,0 m/);
  });

  it('parado com oscilação dentro da precisão declarada → mantém bom', () => {
    const s = walk(10, { step: 0, acc: 4, speed: 0 }).map((x, i) => {
      const [lon, lat] = geodesicDestination(P, i * 72, 1);
      return { ...x, lon, lat };
    });
    expect(assessSignal(s, nowAfter(s))!.level).toBe('bom');
  });

  it('só posições dos últimos 30 s contam (um salto antigo deixa de pesar)', () => {
    const old = walk(5);
    const [lon, lat] = geodesicDestination(P, 0, 500);
    old[2] = { ...old[2], lon, lat };
    const fresh = walk(10).map((x) => ({ ...x, t: x.t + 60_000, rx: x.rx + 60_000 }));
    const all = [...old, ...fresh];
    expect(assessSignal(all, nowAfter(all))!).toMatchObject({ level: 'bom', jumps: 0, samples: 10 });
  });
});
