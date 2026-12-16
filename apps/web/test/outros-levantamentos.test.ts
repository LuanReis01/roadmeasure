/**
 * E8 — medições e fotografias dos outros levantamentos no mapa (só leitura).
 */
import './browser-env';
import { describe, expect, it } from 'vitest';
import type { LonLat } from '@roadmeasure/geo';
import { measureDb, type Measurement } from '../src/features/measure/db';
import { otherSurveyFeatures, useOtherSurveys } from '../src/features/surveys/otherSurveys';

const L: LonLat[] = [
  [-8.43, 40.2],
  [-8.42, 40.2],
  [-8.42, 40.21],
];
let n = 0;
const m = (p: Partial<Measurement>): Measurement =>
  ({ id: `m${++n}`, name: `Medição ${n}`, kind: 'linha', coords: L, origin: 'desenho', width: null, multiplier: 1, notes: '', road: 'EN1', projectId: 'B', deletedAt: null, breaks: null, updatedAt: '2026-12-16T10:00:00Z', ...p }) as Measurement;
const projects = [
  { id: 'A', name: 'Ativo', deletedAt: null },
  { id: 'B', name: 'Lote B', deletedAt: null },
  { id: 'C', name: 'Eliminado', deletedAt: '2026-12-01' },
];

describe('outros levantamentos — geometria', () => {
  it('só os outros levantamentos não eliminados; nada do ativo nem do eliminado; apagados fora', () => {
    const fc = otherSurveyFeatures(projects, [m({ projectId: 'A' }), m({}), m({ projectId: 'C' }), m({ deletedAt: 'x' })], [], 'A');
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].properties).toMatchObject({ kind: 'medicao', survey: 'Lote B', title: expect.stringMatching(/^Medição/) });
    expect(String(fc.features[0].properties!.detail)).toMatch(/m · EN1 · 16\/12\/2026/);
  });

  it('áreas como polígono fechado, pontos como pontos, percursos partidos nas pausas', () => {
    const fc = otherSurveyFeatures(projects, [m({ kind: 'area' }), m({ kind: 'pontos' }), m({ kind: 'percurso', coords: [...L, [-8.41, 40.21], [-8.4, 40.21]], breaks: [3] })], [], 'A');
    const types = fc.features.map((f) => f.geometry.type);
    expect(types.filter((t) => t === 'Polygon')).toHaveLength(1);
    expect(types.filter((t) => t === 'Point')).toHaveLength(3);
    expect(types.filter((t) => t === 'LineString')).toHaveLength(2);
    const poly = fc.features.find((f) => f.geometry.type === 'Polygon')!.geometry as { coordinates: LonLat[][] };
    expect(poly.coordinates[0][0]).toEqual(poly.coordinates[0][poly.coordinates[0].length - 1]);
  });

  it('fotografias com posição (PK indicado como estimado); sem posição ou apagadas ficam fora', () => {
    const photos = [
      { id: 'f1', projectId: 'B', position: { lon: -8.43, lat: 40.2, accuracy: 5, source: 'gps' as const, at: '' }, deletedAt: null, fileName: 'IMG_1.jpg', takenAt: '2026-12-16T10:00:00', place: { road: 'EN1', pk: 12100, sentido: null, quality: null } },
      { id: 'f2', projectId: 'B', position: null, deletedAt: null, fileName: 'IMG_2.jpg', takenAt: '', place: null },
      { id: 'f3', projectId: 'B', position: { lon: 0, lat: 0, accuracy: null, source: 'gps' as const, at: '' }, deletedAt: 'x', fileName: 'IMG_3.jpg', takenAt: '', place: null },
      { id: 'f4', projectId: 'A', position: { lon: 0, lat: 0, accuracy: null, source: 'gps' as const, at: '' }, deletedAt: null, fileName: 'IMG_4.jpg', takenAt: '', place: null },
    ];
    const fc = otherSurveyFeatures(projects, [], photos, 'A');
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].properties).toMatchObject({ kind: 'fotografia', title: 'IMG_1.jpg', detail: 'Fotografia · EN1 (PK estimado) · 16/12/2026' });
  });
});

describe('outros levantamentos — base local', () => {
  it('desligado por omissão; ligado lê os outros levantamentos sem alterar a base', async () => {
    const st = useOtherSurveys.getState;
    expect(st().visible).toBe(false);
    await measureDb.projects.put({ id: 'outro-lev', name: 'Outro', createdAt: '2026-12-16' });
    await measureDb.measurements.put(m({ id: 'mo1', projectId: 'outro-lev' }) as never);
    const before = await Promise.all([measureDb.measurements.count(), measureDb.outbox.count()]);
    await st().load();
    expect(st().data.features).toHaveLength(0);
    st().setVisible(true);
    await st().load();
    expect(st().data.features.some((f) => f.properties?.survey === 'Outro')).toBe(true);
    expect(st().surveys).toBeGreaterThanOrEqual(1);
    expect(await Promise.all([measureDb.measurements.count(), measureDb.outbox.count()])).toEqual(before);
    st().setVisible(false);
    await st().load();
    expect(st().data.features).toHaveLength(0);
  });
});

describe('outros levantamentos — percursos sem medição', () => {
  const pt = (trackId: string, seq: number, lon: number, extra: Record<string, unknown> = {}) => ({ trackId, seq, lon, lat: 40.2, status: 'ok' as const, excluded: null, gap: false, ...extra });
  it('só percursos sem medição e não descartados; pontos excluídos/rejeitados fora; partidos nas lacunas', async () => {
    const { openTrackFeatures } = await import('../src/features/surveys/otherSurveys');
    const tracks = [
      { id: 't1', projectId: 'B', name: 'Percurso 1', status: 'pausado' as const, measurementId: null, startedAt: '2026-12-16T09:00:00Z' },
      { id: 't2', projectId: 'B', name: 'Percurso 2', status: 'terminado' as const, measurementId: 'm9', startedAt: '' },
      { id: 't3', projectId: 'B', name: 'Percurso 3', status: 'descartado' as const, measurementId: null, startedAt: '' },
      { id: 't4', projectId: 'A', name: 'Ativo', status: 'gravando' as const, measurementId: null, startedAt: '' },
    ];
    const points = [
      pt('t1', 3, -8.41, { gap: true }),
      pt('t1', 0, -8.43),
      pt('t1', 1, -8.425, { excluded: true }),
      pt('t1', 2, -8.42),
      pt('t1', 4, -8.405, { status: 'rejeitado' }),
      pt('t1', 5, -8.4, { status: 'rejeitado', excluded: false }),
      pt('t2', 0, -8.43), pt('t2', 1, -8.42), pt('t3', 0, -8.43), pt('t3', 1, -8.42), pt('t4', 0, -8.43), pt('t4', 1, -8.42),
    ];
    const f = openTrackFeatures(projects, tracks, points, 'A');
    expect(f).toHaveLength(2);
    expect(f.map((x) => (x.geometry as { coordinates: number[][] }).coordinates.map((c) => c[0]))).toEqual([
      [-8.43, -8.42],
      [-8.41, -8.4],
    ]);
    expect(f[0].properties).toMatchObject({ kind: 'percurso', survey: 'Lote B', title: 'Percurso 1', detail: 'Percurso · em pausa · 16/12/2026' });
  });
});

describe('outros levantamentos — percursos na base local', () => {
  it('lê os pontos de um percurso em curso de outro levantamento', async () => {
    await measureDb.projects.put({ id: 'lev-percurso', name: 'Com percurso', createdAt: '2026-12-16' });
    await measureDb.tracks.put({ id: 'trk-outro', projectId: 'lev-percurso', name: 'Ida', status: 'gravando', measurementId: null, startedAt: '2026-12-16T09:00:00Z' } as never);
    await measureDb.trackPoints.bulkAdd([0, 1, 2].map((i) => ({ trackId: 'trk-outro', seq: i, lon: -8.43 + i * 0.001, lat: 40.2, status: 'ok', excluded: null, gap: false, part: 0, manual: null, orig: null }) as never));
    const st = useOtherSurveys.getState;
    st().setVisible(true);
    await st().load();
    const f = st().data.features.find((x) => x.properties?.title === 'Ida');
    expect(f?.properties).toMatchObject({ kind: 'percurso', survey: 'Com percurso' });
    expect((f!.geometry as { coordinates: number[][] }).coordinates).toHaveLength(3);
    st().setVisible(false);
  });
});
