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
