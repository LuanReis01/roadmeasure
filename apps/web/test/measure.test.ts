import { describe, expect, it } from 'vitest';
import { geodesicDistance, type LonLat } from '@roadmeasure/geo';
import { quantities, type Measurement } from '../src/features/measure/db';
import { measurementsToGeoJSON } from '../src/features/measure/exportGeoJSON';

const base: Measurement = {
  id: 'x',
  name: 'Teste',
  kind: 'linha',
  coords: [],
  origin: 'desenho',
  width: null,
  multiplier: 1,
  notes: '',
  road: null,
  pkStart: null,
  pkEnd: null,
  pkQuality: null,
  pkSource: null,
  gpsAccuracy: null,
  createdAt: '2026-12-11T00:00:00Z',
  updatedAt: '2026-12-11T00:00:00Z',
  projectId: 'local',
  rev: 1,
  deviceId: 'teste',
  createdBy: 'teste',
  updatedBy: 'teste',
  deletedAt: null,
  calcVersion: 1,
  breaks: null,
  trackId: null,
};
const line: LonLat[] = [[-8.43, 40.2], [-8.42, 40.2]];
const L = geodesicDistance(line[0], line[1]);

describe('quantidades', () => {
  it('linha: comprimento × multiplicador e área pintada com largura', () => {
    const q = quantities({ ...base, coords: line, width: 0.15, multiplier: 2 });
    expect(q.main.unit).toBe('m');
    expect(q.main.value).toBeCloseTo(2 * L, 9);
    expect(q.extra!.unit).toBe('m²');
    expect(q.extra!.value).toBeCloseTo(2 * L * 0.15, 9);
  });
  it('linha sem largura não tem área pintada', () => {
    expect(quantities({ ...base, coords: line }).extra).toBeNull();
  });
  it('pontos: contagem × multiplicador', () => {
    const q = quantities({ ...base, kind: 'pontos', coords: [line[0], line[1], line[0]], multiplier: 3 });
    expect(q.main).toMatchObject({ value: 9, unit: 'un' });
  });
  it('área: m²', () => {
    const q = quantities({ ...base, kind: 'area', coords: [[-8.4, 40.2], [-8.39, 40.2], [-8.39, 40.21]] });
    expect(q.main.unit).toBe('m²');
    expect(q.main.value).toBeGreaterThan(0);
  });
});

describe('exportação GeoJSON', () => {
  it('linha, polígono fechado e multiponto com propriedades', () => {
    const fc = measurementsToGeoJSON([
      { ...base, coords: line, width: 0.12 },
      { ...base, id: 'a', kind: 'area', coords: [[-8.4, 40.2], [-8.39, 40.2], [-8.39, 40.21]] },
      { ...base, id: 'p', kind: 'pontos', coords: [line[0]] },
    ]);
    expect(fc.features.map((f) => f.geometry.type)).toEqual(['LineString', 'Polygon', 'MultiPoint']);
    const ring = (fc.features[1].geometry as { coordinates: number[][][] }).coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(fc.features[0].properties!.comprimento_m).toBeCloseTo(L, 3);
    expect(fc.features[0].properties!.area_pintada_m2).toBeCloseTo(L * 0.12, 3);
  });
});
