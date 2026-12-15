import { describe, expect, it } from 'vitest';
import { geodesicDestination, trackConfidence, type LonLat, type TrackPoint } from '../src';

/** Caminhada limpa: `n` pontos usados, 1 por segundo, 3 m entre eles, precisão `acc`. */
function walk(n: number, acc = 4, from: LonLat = [-8.5, 40.2], t0 = 0, seq0 = 0, part = 0): TrackPoint[] {
  const out: TrackPoint[] = [];
  let p = from;
  for (let i = 0; i < n; i++) {
    out.push({ seq: seq0 + i, part, t: t0 + i * 1000, lon: p[0], lat: p[1], acc, speed: 1.4, heading: 90, alt: null, status: 'ok', reason: null, gap: false, excluded: null, manual: null, orig: null });
    p = geodesicDestination(p, 90, 3);
  }
  return out;
}
const codes = (pts: TrackPoint[], g = false) => trackConfidence(pts, g).reasons.map((r) => r.code);

describe('E4: confiança do percurso', () => {
  it('percurso limpo: alta, sem motivos', () => {
    const c = trackConfidence(walk(40));
    expect(c.level).toBe('alta');
    expect(c.reasons).toEqual([]);
    expect(c.metrics).toMatchObject({ used: 40, received: 40, rejectedPct: 0, accMedian: 4, gapLength: 0, moved: 0, added: 0 });
    expect(c.metrics.length).toBeCloseTo(117, 0);
  });

  it('precisão: mediana > 8 m → média; > 15 m → baixa', () => {
    expect(trackConfidence(walk(20, 10)).level).toBe('media');
    expect(codes(walk(20, 10))).toEqual(['precisao-razoavel']);
    expect(trackConfidence(walk(20, 18)).level).toBe('baixa');
    expect(codes(walk(20, 18))).toEqual(['precisao-fraca']);
  });

  it('lacunas: pequenas → média; > 25 % do percurso → baixa; contadas em linha reta → motivo próprio', () => {
    const a = walk(30);
    const far = geodesicDestination([a[29].lon, a[29].lat], 90, 20);
    const b = walk(30, 4, far, 30_000, 30).map((p, k) => (k === 0 ? { ...p, gap: true } : p));
    expect(trackConfidence([...a, ...b]).level).toBe('media');
    expect(codes([...a, ...b])).toContain('lacunas');
    const veryFar = geodesicDestination([a[29].lon, a[29].lat], 90, 400);
    const c = walk(30, 4, veryFar, 30_000, 30).map((p, k) => (k === 0 ? { ...p, gap: true } : p));
    expect(trackConfidence([...a, ...c]).level).toBe('baixa');
    expect(codes([...a, ...c])).toContain('lacunas-grandes');
    const counted = trackConfidence([...a, ...b], true);
    expect(counted.reasons.map((r) => r.code)).toContain('lacunas-contadas');
    expect(counted.metrics.gapCounted).toBeCloseTo(20, 0);
    expect(counted.metrics.gapLength).toBe(0);
  });

  it('decisões manuais: poucas → média; > 20 % dos pontos movidos/acrescentados → baixa', () => {
    const pts = walk(20);
    pts[5] = { ...pts[5], manual: 'movido', orig: [pts[5].lon, pts[5].lat], lon: pts[5].lon + 1e-5, excluded: false };
    expect(trackConfidence(pts).level).toBe('media');
    expect(codes(pts)).toEqual(['edicoes']);
    for (const k of [1, 2, 3, 4, 6]) pts[k] = { ...pts[k], manual: 'movido', orig: [pts[k].lon, pts[k].lat], excluded: false };
    expect(trackConfidence(pts).level).toBe('baixa');
    expect(codes(pts)).toEqual(['edicoes-muitas']);
  });

  it('posições rejeitadas em maioria, interrupções e avisos → média, com os motivos', () => {
    const pts = walk(10);
    const rej = walk(12, 30, [-8.6, 40.2], 20_000, 10).map((p) => ({ ...p, status: 'rejeitado' as const, reason: 'impreciso' as const }));
    expect(codes([...pts, ...rej])).toContain('muitas-rejeitadas');
    const flagged = walk(10).map((p, k) => (k === 3 ? { ...p, flags: ['rumo-invalido' as const] } : k === 5 ? { ...p, resumed: true } : p));
    expect(codes(flagged).sort()).toEqual(['avisos', 'interrupcoes']);
  });

  it('menos de 2 pontos usados → baixa; a precisão dos pontos acrescentados à mão não conta', () => {
    expect(trackConfidence(walk(1)).level).toBe('baixa');
    const pts = walk(10);
    pts.push({ ...pts[9], seq: 9.5, acc: 0, manual: 'adicionado' });
    expect(trackConfidence(pts).metrics.accMedian).toBe(4);
  });

  it('motivos ordenados do mais grave para o menos grave', () => {
    const pts = walk(20, 18).map((p, k) => (k === 3 ? { ...p, flags: ['rumo-invalido' as const] } : p));
    expect(trackConfidence(pts).reasons.map((r) => r.cap)).toEqual(['baixa', 'media']);
  });
});
