import { describe, expect, it } from 'vitest';
import { RoadGraph, TRACK_PRESETS, buildTrackGeometry, matchTrack, type LonLat } from '@roadmeasure/geo';
import type { TrackPointRow, TrackRow } from '../src/features/measure/db';
import { matchKey, matchParts, matchSummary, matchedFeatures, mergeMatches } from '../src/features/track/trackMatch';
import { trackLayers } from '../src/features/track/trackExport';

const pt = (seq: number, lon: number, p: Partial<TrackPointRow> = {}): TrackPointRow => ({
  trackId: 't1',
  seq,
  part: 0,
  t: 1_700_000_000_000 + seq * 1000,
  lon,
  lat: 40.00005, // ≈ 5,5 m a norte do eixo
  acc: 6,
  speed: 10,
  heading: 90,
  alt: null,
  status: 'ok',
  reason: null,
  gap: false,
  excluded: null,
  manual: null,
  orig: null,
  ...p,
});
const track: TrackRow = {
  id: 't1',
  name: 'Percurso de teste',
  mode: 'carro',
  status: 'terminado',
  opts: { ...TRACK_PRESETS.carro },
  includeGaps: false,
  part: 1,
  startedAt: '2026-12-16T09:00:00.000Z',
  endedAt: '2026-12-16T09:05:00.000Z',
  updatedAt: '2026-12-16T09:05:00.000Z',
  measurementId: null,
  projectId: 'local',
  deviceId: 'd',
  createdBy: 'ana',
  rev: 1,
};
const road: LonLat[] = [
  [-8.0, 40.0],
  [-7.98, 40.0],
];
const graph = new RoadGraph([{ coords: road, props: { ref: 'EN1' } }], (p) => p.ref);
// 2 partes (pausa a meio), passo ≈ 17 m; um ponto rejeitado; um acrescentado na revisão
const points: TrackPointRow[] = [
  ...Array.from({ length: 30 }, (_, i) => pt(i + 1, -8.0 + i * 0.0002)),
  ...Array.from({ length: 30 }, (_, i) => pt(i + 31, -7.993 + i * 0.0002, { part: 1 })),
];
points[5] = { ...points[5], status: 'rejeitado', reason: 'precisao' };
points[10] = { ...points[10], manual: 'adicionado', acc: 0 };

describe('E11: ajuste à rede no percurso (geometria derivada)', () => {
  it('divide pelas pausas/lacunas e leva a precisão declarada de cada ponto (desconhecida nos acrescentados)', () => {
    const geom = buildTrackGeometry(points, false);
    const parts = matchParts(points, geom);
    expect(parts.map((p) => p.offset)).toEqual([0, geom.breaks[0]]);
    expect(parts[0].points).toHaveLength(29); // sem o rejeitado
    expect(parts[1].points).toHaveLength(30);
    expect(parts[0].points[0].accuracy).toBe(6);
    expect(parts[0].points.find((p) => p.lonLat[0] === points[10].lon)!.accuracy).toBeNull();
  });

  it('junta as partes com índices da trajetória final; nunca liga a pausa pela rede', () => {
    const geom = buildTrackGeometry(points, false);
    const parts = matchParts(points, geom);
    const r = mergeMatches(parts.map((p) => ({ offset: p.offset, result: matchTrack(graph, p.points) })));
    expect(r.segments).toHaveLength(2);
    expect(r.segments.every((s) => s.status === 'ajustado')).toBe(true);
    expect(r.segments[1].from).toBe(geom.breaks[0]);
    expect(r.segments[1].to).toBe(geom.coords.length - 1);
    // a 1.ª parte acaba antes do início da 2.ª: o troço da pausa não é desenhado
    expect(r.segments[0].coords.at(-1)![0]).toBeLessThan(r.segments[1].coords[0][0]);
    expect(r.matchedShare).toBe(1);
    expect(r.refs).toEqual(['EN1']);
    expect(r.meanOffset!).toBeGreaterThan(4);
    expect(r.meanOffset!).toBeLessThan(7);
    // as posições do percurso ficam intactas
    expect(points[0].lat).toBe(40.00005);

    const sum = matchSummary(r);
    expect(sum.headline).toMatch(/^100 % ajustado à rede/);
    expect(sum.details.at(-1)).toContain('ruas municipais nunca são ajustadas');
  });

  it('exportação: camada "ajustada" só quando calculada, ao lado das outras, com estado e motivo', () => {
    const geom = buildTrackGeometry(points, false);
    const r = mergeMatches(matchParts(points, geom).map((p) => ({ offset: p.offset, result: matchTrack(graph, p.points) })));
    const without = trackLayers(track, points, []);
    expect(without.features.some((f) => f.properties.camada === 'ajustada')).toBe(false);
    const fc = trackLayers(track, points, [], r);
    const adj = fc.features.filter((f) => f.properties.camada === 'ajustada');
    expect(adj).toHaveLength(2);
    expect(adj[0].properties).toMatchObject({ estado: 'ajustado', estradas: ['EN1'], versao_metodo: 1 });
    for (const c of ['recebidas', 'filtrada', 'final']) expect(fc.features.some((f) => f.properties.camada === c)).toBe(true);
    expect(matchedFeatures({ ...r, segments: [{ ...r.segments[0], status: 'ambiguo', reason: 'x' }] })[0].properties.descricao).toContain('mantém a trajetória medida');
  });

  it('o resultado fica obsoleto quando o percurso muda', () => {
    const k = matchKey(track, points);
    expect(matchKey(track, points)).toBe(k);
    expect(matchKey(track, points.map((p, i) => (i === 3 ? { ...p, excluded: true } : p)))).not.toBe(k);
    expect(matchKey({ ...track, includeGaps: true }, points)).not.toBe(k);
  });
});
