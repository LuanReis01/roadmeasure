/** Traçados da IP desatualizados, corrigidos com o OpenStreetMap (scripts/atualizar-tracados.mjs). */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { RoadGraph, roadPathBetween, SegmentIndex, type LonLat } from '@roadmeasure/geo';
import { isCalibLine, isCurrentLine, type RrnFeature } from '../src/features/pk/roadLines';
// @ts-expect-error script .mjs sem tipos
import { roadKey, updateRoads } from '../../../scripts/atualizar-tracados.mjs';

const M = 1 / 111_100; // 1 m em latitude
const K = M / Math.cos((40 * Math.PI) / 180);
const at = (x: number, y: number): LonLat => [-8 + x * K, 40 + y * M];
const ip = (ref: string, coords: LonLat[], cls = 'IC', estado = 'Construído') => ({ type: 'Feature', properties: { ref, cls, cat: '', estado }, geometry: { type: 'LineString', coordinates: coords } });
const way = (id: number, ref: string, coords: LonLat[], highway = 'trunk') => ({ id, tags: { highway, ref }, coords });
const sits = (r: { features: { properties: { sit?: string } }[] }, s?: string) => r.features.filter((f) => f.properties.sit === s);

const OLD = [at(0, 0), at(1000, 0), at(2000, 0)];
/** Estrada refeita: entre os 500 e os 1500 m passa 50 m a norte. */
const NEW = [at(0, 0), at(500, 0), at(600, 50), at(1400, 50), at(1500, 0), at(2000, 0)];

describe('atualização de traçados', () => {
  it('EN, ER e EM com o mesmo número são a mesma estrada; o hífen conta', () => {
    expect(roadKey('EM 237')).toBe(roadKey('EN237'));
    expect(roadKey('EN12-4')).not.toBe(roadKey('EN124'));
    expect(roadKey('Rua Azul')).toBeNull();
  });

  it('separa o troço antigo e acrescenta o atual, sem apagar nada da IP', () => {
    const r = updateRoads([ip('IC8', OLD)], [way(1, 'IC 8', NEW)]);
    expect(r.report.aceites).toHaveLength(1);
    expect(sits(r, 'antigo')).toHaveLength(1);
    expect(sits(r, 'osm')[0].properties).toMatchObject({ ref: 'IC8', osmRef: 'IC 8', osmId: 1 });
    const len = (fs: unknown[]) => (fs as RrnFeature[]).flatMap((f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) as LonLat[][]).reduce((s, c) => s + c.slice(1).reduce((t, p, i) => t + Math.abs(p[0] - c[i][0]) / K, 0), 0);
    expect(len([...sits(r), ...sits(r, 'antigo')])).toBeCloseTo(2000, 0);
  });

  it('não mexe quando a estrada antiga ainda existe, quando o novo não liga as pontas ou sem número igual', () => {
    const same = (ways: unknown[]) => expect(updateRoads([ip('IC8', OLD)], ways).report.aceites).toHaveLength(0);
    same([way(1, 'IC 8', NEW), way(2, '', OLD, 'residential')]);
    same([way(1, 'IC 8', [at(0, 0), at(500, 0), at(600, 50)]), way(3, 'IC 8', [at(1500, 0), at(2000, 0)])]);
    same([way(1, 'IC 9', NEW)]);
    same([way(1, 'IC 8', [at(0, 5), at(2000, 5)])]);
  });

  it('o antigo transformado em ramo de acesso conta como desatualizado', () => {
    const r = updateRoads([ip('IC8', OLD)], [way(1, 'IC 8', NEW), way(2, '', [at(500, 0), at(1500, 0)], 'trunk_link')]);
    expect(r.report.aceites).toHaveLength(1);
  });

  it('estradas em projeto não são comparadas', () => {
    expect(updateRoads([ip('IC8', OLD, 'IC', 'Em Projeto')], [way(1, 'IC 8', NEW)]).report.aceites).toHaveLength(0);
  });
});

describe('ficheiro publicado', { timeout: 60_000 }, () => {
  type F = RrnFeature & { properties: { sit?: string; osmRef?: string } };
  let doc: { metadata: { tracados: { zonas: number; licenca: string } }; features: F[] };
  const linesOf = (fs: F[]) => fs.flatMap((f) => ((f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) as LonLat[][]).filter((c) => c.length > 1).map((coords) => ({ coords, props: f.properties })));
  beforeAll(() => {
    doc = JSON.parse(readFileSync(new URL('../public/data/rrn.geojson', import.meta.url), 'utf8'));
  });

  it('traz a origem e a licença dos traçados atualizados', () => {
    expect(doc.metadata.tracados.licenca).toBe('ODbL 1.0');
    expect(doc.metadata.tracados.zonas).toBeGreaterThan(50);
  });

  it('a calibração de PK só usa linhas da IP e o mapa só usa as atuais', () => {
    for (const f of doc.features) {
      if (f.properties.sit === 'osm') expect(isCalibLine(f.properties)).toBe(false);
      if (f.properties.sit === 'antigo') expect(isCurrentLine(f.properties)).toBe(false);
    }
  });

  it('nó do IC8 com a EN237 em Ansião: passa na estrada nova e mede-se por ela', () => {
    const near = doc.features.filter((f) => isCurrentLine(f.properties) && /^(IC8|EN237)$/.test(f.properties.ref));
    const lines = linesOf(near);
    const index = new SegmentIndex(lines, 0.01);
    const ic8 = (p: { ref: string }) => p.ref === 'IC8';
    // meio do cruzamento antigo: o IC8 já lá não passa
    expect(index.nearest([-8.398, 39.91864], 500, ic8)!.distance).toBeGreaterThan(20);
    expect(index.nearest([-8.3978191, 39.9189933], 500, ic8)!.distance).toBeLessThan(2);
    const path = roadPathBetween(new RoadGraph(lines, (p) => p.ref), [-8.40486, 39.92106], [-8.39243, 39.9216], 30);
    expect(path).toMatchObject({ refs: ['IC8'] });
    expect((path as { length: number }).length).toBeGreaterThan(1050);
    expect((path as { length: number }).length).toBeLessThan(1400);
    // da EN237, a sul, até à rotunda a norte do viaduto, sem falhas
    const over = roadPathBetween(new RoadGraph(lines, (p) => p.ref), [-8.39661, 39.9175], [-8.397955, 39.919218], 15);
    expect(over).toMatchObject({ refs: ['EN237'] });
    expect((over as { length: number }).length).toBeLessThan(400);
  });
});
