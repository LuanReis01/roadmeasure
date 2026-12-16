/**
 * E12 — pacote por levantamento: área sem rede calculada a partir dos dados guardados.
 */
import './browser-env';
import { describe, expect, it } from 'vitest';
import { geodesicDestination, geodesicDistance, type LonLat } from '@roadmeasure/geo';
import { measureDb } from '../src/features/measure/db';
import { loadSurveyGeometry, surveyGeometry, thinLine, type SurveyGeomInput } from '../src/features/offline/surveyArea';
import { areaTiles, checkArea, tilesForCorridor, tilesForLines, lonLatToTile } from '../src/features/offline/tiles';

const A: LonLat = [-7.86, 40.66];
const line = (from: LonLat, az: number, km: number, stepM: number): LonLat[] => {
  const out: LonLat[] = [];
  for (let d = 0; d <= km * 1000; d += stepM) out.push(geodesicDestination(from, az, d));
  return out;
};
const empty = (): SurveyGeomInput => ({ measurements: [], tracks: [], trackPoints: [], elements: [], photos: [] });
const pt = (trackId: string, p: LonLat, extra: Partial<SurveyGeomInput['trackPoints'][number]> = {}) => ({ trackId, lon: p[0], lat: p[1], status: 'ok' as const, excluded: null, gap: false, ...extra });

describe('pacote por levantamento — geometria', () => {
  it('simplifica percursos densos sem afastar mais do que o passo pedido', () => {
    const dense = line(A, 45, 2, 1); // 2001 pontos, 1 m
    const thin = thinLine(dense, 25);
    expect(thin.length).toBeLessThan(100);
    expect(thin[0]).toEqual(dense[0]);
    expect(thin[thin.length - 1]).toEqual(dense[dense.length - 1]);
    for (let i = 1; i < thin.length; i++) expect(geodesicDistance(thin[i - 1], thin[i])).toBeLessThanOrEqual(26.01);
  });

  it('junta medições, percursos em curso, elementos e fotografias; ignora o que foi eliminado, arquivado ou excluído', () => {
    const d = empty();
    d.measurements.push({ coords: line(A, 90, 1, 50), deletedAt: null, trackId: null });
    d.measurements.push({ coords: line(A, 0, 1, 50), deletedAt: '2026-01-01', trackId: null });
    d.measurements.push({ coords: line(A, 180, 0.5, 50), deletedAt: null, trackId: 't-feito' });
    d.tracks.push({ id: 't-feito', status: 'terminado', measurementId: 'm' }, { id: 't-gravar', status: 'gravando', measurementId: null }, { id: 't-desc', status: 'descartado', measurementId: null });
    const B = geodesicDestination(A, 270, 3000);
    d.trackPoints.push(pt('t-gravar', B), pt('t-gravar', geodesicDestination(B, 270, 100)), pt('t-gravar', geodesicDestination(B, 270, 200), { excluded: true }));
    d.trackPoints.push(pt('t-gravar', geodesicDestination(B, 270, 300), { status: 'rejeitado' }), pt('t-gravar', geodesicDestination(B, 270, 400), { status: 'rejeitado', excluded: false }));
    d.trackPoints.push(pt('t-desc', geodesicDestination(A, 0, 5000)), pt('t-feito', geodesicDestination(A, 0, 6000)));
    d.elements.push({ coords: [geodesicDestination(A, 90, 2000)], archivedAt: null }, { coords: [geodesicDestination(A, 90, 9000)], archivedAt: '2026-01-01' });
    d.photos.push({ position: { lon: A[0], lat: A[1] + 0.01, accuracy: 5, source: 'gps', at: '' }, deletedAt: null }, { position: null, deletedAt: null }, { position: { lon: 0, lat: 0, accuracy: null, source: 'gps', at: '' }, deletedAt: 'x' });
    const g = surveyGeometry(d, 25);
    expect(g.counts).toEqual({ medicoes: 2, percursos: 1, elementos: 1, fotografias: 1 });
    // percurso em curso: só os pontos aceites ou incluídos à força (B, B+100, B+400)
    const track = g.lines.find((l) => l[0][0] === B[0])!;
    expect(track).toHaveLength(3);
    // nada vindo do percurso descartado, do arquivado ou do eliminado
    const far = g.lines.flat().filter((p) => geodesicDistance(A, p) > 4500);
    expect(far).toHaveLength(0);
  });

  it('parte os percursos nas lacunas de sinal (não cobre a linha reta da lacuna)', () => {
    const d = empty();
    d.tracks.push({ id: 't', status: 'pausado', measurementId: null });
    const C = geodesicDestination(A, 0, 5000);
    d.trackPoints.push(pt('t', A), pt('t', geodesicDestination(A, 0, 50)), pt('t', C, { gap: true }), pt('t', geodesicDestination(C, 0, 50)));
    const g = surveyGeometry(d, 25);
    expect(g.lines).toHaveLength(2);
    const tiles = new Set(areaTiles({ kind: 'levantamento', lines: g.lines, bufferM: 50, minZoom: 17, maxZoom: 17 }).map((t) => `${t.x}/${t.y}`));
    const mid = lonLatToTile(geodesicDestination(A, 0, 2500), 17);
    expect(tiles.has(`${mid.x}/${mid.y}`)).toBe(false);
  });

  it('mosaicos de várias linhas sem repetidos, iguais à união dos corredores', () => {
    const l1 = line(A, 90, 1, 100);
    const l2 = line(A, 80, 1, 100); // sobrepõe-se a l1 perto de A
    const got = tilesForLines([l1, l2, [A]], 100, 17);
    const keys = got.map((t) => `${t.x}/${t.y}`);
    expect(new Set(keys).size).toBe(keys.length);
    const union = new Set([...tilesForCorridor(l1, 100, 17), ...tilesForCorridor(l2, 100, 17)].map((t) => `${t.x}/${t.y}`));
    expect(new Set(keys)).toEqual(union);
  });

  it('aplica os mesmos limites (distância máxima e mosaicos por área)', () => {
    const lines = [line(A, 90, 1, 100)];
    expect(checkArea({ kind: 'levantamento', lines, bufferM: 400, minZoom: 12, maxZoom: 18 }, { otherAreasBytes: 0, quota: null, usage: null }).errors.join()).toMatch(/Distância ao eixo/);
    const big = [line(A, 90, 40, 200)];
    expect(checkArea({ kind: 'levantamento', lines: big, bufferM: 300, minZoom: 12, maxZoom: 19 }, { otherAreasBytes: 0, quota: null, usage: null }).errors.join()).toMatch(/limite por área/);
    const ok = checkArea({ kind: 'levantamento', lines, bufferM: 100, minZoom: 12, maxZoom: 18 }, { otherAreasBytes: 0, quota: null, usage: null });
    expect(ok.errors).toEqual([]);
    expect(ok.tiles).toBeGreaterThan(0);
  });
});

describe('pacote por levantamento — leitura da base local', () => {
  it('lê só o levantamento pedido e não altera a base', async () => {
    const P = 'proj-areas-teste';
    const base = { rev: 1, deviceId: 'd', createdBy: 'u', updatedBy: 'u', calcVersion: 1, breaks: null } as const;
    await measureDb.measurements.bulkPut([
      { ...base, id: 'm1', projectId: P, kind: 'linha', origin: 'desenho', coords: line(A, 90, 0.5, 50), deletedAt: null, trackId: null } as never,
      { ...base, id: 'm2', projectId: 'outro', kind: 'linha', origin: 'desenho', coords: line(A, 0, 0.5, 50), deletedAt: null, trackId: null } as never,
    ]);
    await measureDb.tracks.put({ id: 't1', projectId: P, status: 'gravando', measurementId: null } as never);
    await measureDb.trackPoints.bulkAdd([0, 1, 2].map((i) => ({ ...pt('t1', geodesicDestination(A, 270, 100 * i)), seq: i, part: 0, manual: null, orig: null }) as never));
    await measureDb.elements.bulkPut([
      { id: 'e1', projectId: 'outro', surveys: [P], coords: [geodesicDestination(A, 180, 300)], archivedAt: null } as never,
      { id: 'e2', projectId: 'outro', surveys: [], coords: [geodesicDestination(A, 180, 900)], archivedAt: null } as never,
    ]);
    await measureDb.photos.put({ id: 'f1', projectId: P, position: { lon: A[0], lat: A[1], accuracy: 4, source: 'gps', at: '' }, deletedAt: null } as never);
    const before = await Promise.all([measureDb.measurements.count(), measureDb.outbox.count(), measureDb.history.count()]);
    const g = await loadSurveyGeometry(P, 25);
    expect(g.counts).toEqual({ medicoes: 1, percursos: 1, elementos: 1, fotografias: 1 });
    expect(await Promise.all([measureDb.measurements.count(), measureDb.outbox.count(), measureDb.history.count()])).toEqual(before);
    expect((await loadSurveyGeometry('sem-dados', 25)).lines).toEqual([]);
  });
});
