import './browser-env';
import { describe, expect, it } from 'vitest';
import { buildTrackGeometry, geodesicDistance, measure, type LonLat } from '@roadmeasure/geo';
import type { TrackPointRow, TrackRow } from '../src/features/measure/db';
import { measureDb } from '../src/features/measure/db';
import { trackStats } from '../src/features/track/trackStore';
import { fmtBytes, localCounts, techLines } from '../src/features/tech/TechDetails';

const mk = (i: number, p: Partial<TrackPointRow> = {}): TrackPointRow => ({
  trackId: 't',
  seq: i + 1,
  part: Math.floor(i / 2500),
  t: 1.7e12 + i * 1000,
  lon: -8 + i * 0.0001,
  lat: 40 + Math.sin(i / 50) * 0.0005,
  acc: 5,
  speed: 10,
  heading: 90,
  alt: null,
  status: i % 37 ? 'ok' : 'rejeitado',
  reason: i % 37 ? null : 'precisao',
  gap: i % 1000 === 0 && i > 0,
  excluded: null,
  manual: null,
  orig: null,
  ...p,
});
const track = (includeGaps = false) => ({ includeGaps }) as TrackRow;
const plain = (points: TrackPointRow[], includeGaps = false) => {
  const g = buildTrackGeometry(points, includeGaps);
  return measure('percurso', g.coords, g.breaks);
};

describe('E14: percursos longos (10 000 posições)', { timeout: 30_000 }, () => {
  it('o resumo com memória dá exatamente o mesmo que o cálculo completo, posição a posição', () => {
    let pts = Array.from({ length: 10000 }, (_, i) => mk(i));
    for (let k = 0; k < 20; k++) {
      pts = [...pts, mk(10000 + k)];
      const s = trackStats(track(), pts);
      const r = plain(pts);
      expect(s.distance).toBe(r.length);
      expect(s.excluded).toBe(r.excludedLength);
    }
  });

  it('um ponto movido ou excluído é recalculado; contar as lacunas também', () => {
    let pts = Array.from({ length: 3000 }, (_, i) => mk(i));
    trackStats(track(), pts);
    pts = pts.map((p) => (p.seq === 1500 ? { ...p, lon: p.lon + 0.001, manual: 'movido' as const, orig: [p.lon, p.lat] as LonLat } : p));
    expect(trackStats(track(), pts).distance).toBe(plain(pts).length);
    pts = pts.map((p) => (p.seq === 1700 ? { ...p, excluded: true } : p));
    expect(trackStats(track(), pts).distance).toBe(plain(pts).length);
    expect(trackStats(track(true), pts).distance).toBe(plain(pts, true).length);
    expect(trackStats(track(true), pts).distance).toBeGreaterThan(trackStats(track(false), pts).distance);
  });

  it('a mesma lista de pontos não é resumida duas vezes (painel e gravação)', () => {
    const pts = Array.from({ length: 2000 }, (_, i) => mk(i));
    expect(trackStats(track(), pts)).toBe(trackStats(track(), pts));
    expect(trackStats(track(true), pts)).not.toBe(trackStats(track(false), pts));
  });

  it('measure com uma distância própria (memória) dá o mesmo resultado', () => {
    const c: LonLat[] = [[-8, 40], [-8.01, 40.01], [-8.02, 40.0]];
    let calls = 0;
    const r = measure('percurso', c, [], (a, b) => {
      calls++;
      return geodesicDistance(a, b);
    });
    expect(calls).toBe(2);
    expect(r.length).toBe(measure('percurso', c).length);
  });

});

describe('E14: detalhes técnicos', () => {
  it('contagens locais (só leitura) e formatação', async () => {
    const c = await localCounts();
    expect(c).toMatchObject({ measurements: expect.any(Number), outbox: expect.any(Number), photoBytes: expect.any(Number) });
    expect(await measureDb.measurements.count()).toBeGreaterThanOrEqual(c.measurements);
    expect(fmtBytes(512)).toBe('512 B');
    expect(fmtBytes(2_500_000)).toBe('2,5 MB');
  });

  it('linhas com o motor PK, o GPS (precisão declarada) e o aparelho', () => {
    const lines = Object.fromEntries(
      techLines(
        { measurements: 3, tracks: 1, trackPoints: 12000, photos: 2, photoBytes: 3_000_000, elements: 5, outbox: 2, outboxErrors: 1 },
        { status: 'ready', routes: 90, buildMs: 980, osmKm: 1436.2 },
        { status: 'ok', acc: 4.4, ageS: 2 },
        { cores: 8, memoryGb: 4, online: false, ua: 'Teste' },
      ),
    );
    expect(lines['Percursos']).toBe(`1 (${(12000).toLocaleString('pt-PT')} posições)`);
    expect(lines['Por enviar']).toBe('2 alteração(ões), 1 com erro');
    expect(lines['Motor PK']).toBe('90 eixos calibrados (OSM 1436 km) · construído em 1,0 s');
    expect(lines['GPS']).toBe('com posição · precisão declarada ±4 m · há 2 s');
    expect(lines['Aparelho']).toBe('8 núcleos · 4 GB · sem rede');
  });
});
