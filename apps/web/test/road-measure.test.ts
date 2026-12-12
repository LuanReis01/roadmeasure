import { describe, expect, it } from 'vitest';
import { measure, type LonLat, type MeasureKind, type RoadPath } from '@roadmeasure/geo';
import { planTwoPointMeasurement } from '../src/features/measure/roadMeasure';

const a: LonLat = [-8.6, 41.1];
const b: LonLat = [-8.59, 41.1];
const counts = (k: MeasureKind) => (k === 'linha' ? 2 : 4);

describe('medição por 2 pontos: o que é guardado', () => {
  it('com caminho pela estrada → linha com a geometria da estrada, sem aviso', () => {
    const path: RoadPath = { coords: [a, [-8.595, 41.102], b], length: 900, snapStart: 3.2, snapEnd: 0.4, refs: ['EN13', 'EN107'] };
    const p = planTwoPointMeasurement(a, b, path, counts);
    expect(p.kind).toBe('linha');
    expect(p.coords).toEqual(path.coords);
    expect(p.name).toBe('Pela estrada 3 (EN13 → EN107)');
    expect(p.notes).toMatch(/Rede Rodoviária Nacional/);
    expect(p.notes).toMatch(/3\.2 m e 0\.4 m/);
    expect(p.notes).toMatch(/não considera sentidos/);
    expect(p.notice).toBeNull();
    // a linha guardada mede-se pela geometria (mais longa do que a reta)
    expect(measure('linha', p.coords).length).toBeGreaterThan(measure('distancia', [a, b]).length);
  });

  it('fora da rede → distância em linha reta com aviso explícito (nunca em silêncio)', () => {
    const p = planTwoPointMeasurement(a, b, 'fora-da-rede', counts);
    expect(p.kind).toBe('distancia');
    expect(p.coords).toEqual([a, b]);
    expect(p.name).toBe('Distância 5');
    expect(p.notice).toMatch(/linha reta.*40 m/);
  });

  it('sem ligação ou rede indisponível → linha reta com o motivo', () => {
    expect(planTwoPointMeasurement(a, b, 'sem-ligacao', counts).notice).toMatch(/ligação/);
    const off = planTwoPointMeasurement(a, b, new Error('HTTP 503'), counts);
    expect(off.kind).toBe('distancia');
    expect(off.notice).toMatch(/não está disponível \(HTTP 503\)/);
  });
});
