/** Carro parado com posições a chegar não é perda de sinal (regras adaptativas, versão 2). Dados FICTÍCIOS. */
import { describe, expect, it } from 'vitest';
import { TRACK_PRESETS, buildTrackGeometry, filterTrack, geodesicDestination, measure, type LonLat, type RawFix, type TrackFilterOptions } from '../src';

const A: LonLat = [-8.2, 39.48];
const T0 = 1_750_000_000_000;
type Stop = 'deriva' | 'igual' | 'igual-sem-velocidade' | 'silencio';

/** 300 m a 10 m/s, paragem de 60 s, mais 300 m. */
function drive(stop: Stop) {
  const out: (RawFix & { part: number })[] = [];
  const add = (s: number, m: number, speed: number | null, side = 0) => {
    const p = geodesicDestination(geodesicDestination(A, 90, m), 0, side);
    out.push({ t: T0 + s * 1000, lon: p[0], lat: p[1], acc: 5, speed, heading: speed ? 90 : null, alt: null, part: 0 });
  };
  for (let s = 0; s <= 30; s++) add(s, s * 10, 10);
  for (let s = 31; s <= 90 && stop !== 'silencio'; s++) {
    if (stop === 'deriva') add(s, 300 + Math.sin(s), 0, Math.cos(s * 1.7));
    else add(s, 300, stop === 'igual' ? 0 : null);
  }
  for (let s = 91; s <= 120; s++) add(s, 300 + (s - 90) * 10, 10);
  return out;
}
function length(stop: Stop, opts: TrackFilterOptions) {
  const raw = drive(stop);
  const g = buildTrackGeometry(filterTrack(raw, opts).map((d, seq) => ({ ...raw[seq], ...d, seq, excluded: null, manual: null, orig: null })));
  return { m: measure('percurso', g.coords, g.breaks).length, gaps: g.breaks.length };
}

describe('paragem longa de carro', () => {
  it.each(['deriva', 'igual'] as const)('com posições a chegar (%s): não abre lacuna nem perde metros', (s) => {
    const r = length(s, TRACK_PRESETS.carro);
    expect(r.gaps).toBe(0);
    expect(Math.abs(r.m - 600)).toBeLessThan(3);
  });
  it('sem posições, ou posição repetida sem velocidade declarada: continua a ser lacuna', () => {
    expect(length('silencio', TRACK_PRESETS.carro).gaps).toBe(1);
    expect(length('igual-sem-velocidade', TRACK_PRESETS.carro).gaps).toBe(1);
  });
  it('percursos gravados com a versão 1 mantêm as decisões', () => {
    expect(length('deriva', { ...TRACK_PRESETS.carro, adaptive: 1 }).gaps).toBeGreaterThan(0);
  });
});
