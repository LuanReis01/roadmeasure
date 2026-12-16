/**
 * E14: a calibração dos marcos OSM calculada à parte (Web Worker) e reconstruída tem de dar
 * exatamente o mesmo motor PK que o cálculo no processo principal — com a rede e os marcos reais.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SegmentIndex, calibrateReferences, type LonLat } from '@roadmeasure/geo';
import { PkEngine, observedCalib, osmCalibInput, osmCalibKey } from '../src/features/pk/pkEngine';
import { OSM_CALIB_OPTS, type OsmPkData } from '../src/features/pk/osmPk';
import { deserializeCalib, serializeCalib } from '../src/features/pk/osmCalibData';
import { roadLinesOf, type RrnFeature } from '../src/features/pk/roadLines';
import type { RrnData, RrnProps } from '../src/features/pk/rrnData';
import type { PkReference } from '../src/features/pk/refsModel';

const fc = JSON.parse(readFileSync(new URL('../public/data/rrn.geojson', import.meta.url), 'utf8')) as { features: (RrnFeature & { properties: RrnProps })[] };
const osmAll = JSON.parse(readFileSync(new URL('../public/data/osm-pk.json', import.meta.url), 'utf8')) as OsmPkData;
// estradas com mais marcos (mantém o teste rápido; inclui estradas com faixas separadas)
const ROADS = new Set(['EN2', 'EN1', 'EN125', 'EN8', 'A1', 'IP3']);
const osm: OsmPkData = { ...osmAll, markers: osmAll.markers.filter((m) => ROADS.has(m[2])) };
const roadLines = roadLinesOf(fc.features);
const lines: { coords: LonLat[]; props: RrnProps }[] = [];
for (const f of fc.features) {
  if (!ROADS.has(f.properties.ref)) continue;
  const parts = (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) as LonLat[][];
  for (const coords of parts) if (coords.length >= 2) lines.push({ coords, props: f.properties });
}
const rrn: RrnData = { index: new SegmentIndex(lines, 0.01), roadLines };

/** Uma referência observada perto do 1.º marco OSM da EN2 (substitui esse marco). */
const m0 = osm.markers.find((m) => m[2] === 'EN2')!;
const observed: PkReference = {
  id: 'obs-1', road: 'EN2', pk: m0[3], lon: m0[0], lat: m0[1], accuracy: 4, direction: null, heading: null, coordSource: 'gps', observedIn: 'ipkm', user: 't', notes: '',
  status: 'validada', observedAt: '2026-12-16', createdAt: '2026-12-16', updatedAt: '2026-12-16', rev: 1, deviceId: 'd', conflict: null,
} as PkReference;

/** Ida e volta pela forma transferível (structuredClone, como no postMessage). */
const viaWorker = (refs: PkReference[]) => {
  const input = osmCalibInput(observedCalib(rrn, refs), refs, osm).refs;
  const direct = calibrateReferences(roadLines, input, OSM_CALIB_OPTS);
  const { data } = serializeCalib(direct);
  return { key: osmCalibKey(input), calib: deserializeCalib(structuredClone(data)), direct };
};

describe('E14: calibração OSM em segundo plano (equivalência, dados reais)', { timeout: 30_000 }, () => {
  it('a calibração reconstruída é igual à calculada diretamente', () => {
    const { calib, direct } = viaWorker([]);
    expect(direct.runs.length).toBeGreaterThan(5);
    expect(calib.runs.length).toBe(direct.runs.length);
    calib.runs.forEach((r, i) => {
      const d = direct.runs[i];
      expect(r.road).toBe(d.road);
      expect(r.refIds).toEqual(d.refIds);
      expect(r.segments).toEqual(d.segments);
      expect(r.route.route.coords).toEqual(d.route.route.coords);
      expect(r.route.route.cum).toEqual(d.route.route.cum);
      expect(r.route.route.length).toBe(d.route.route.length);
      expect(r.route.calib).toEqual(d.route.calib);
      expect([r.route.quality, r.route.sourceId, r.route.sourceName, r.route.direction]).toEqual([d.route.quality, d.route.sourceId, d.route.sourceName, d.route.direction]);
    });
    expect([...calib.used].sort()).toEqual([...direct.used].sort());
    expect(calib.coverage).toEqual(direct.coverage);
    expect(calib.issues).toEqual(direct.issues);
  });

  it('o motor com o pré-cálculo responde exatamente como o motor calculado no processo principal', () => {
    for (const refs of [[], [observed]]) {
      const pre = viaWorker(refs);
      const a = PkEngine.build(rrn, [], [], [], refs, osm);
      const b = PkEngine.build(rrn, [], [], [], refs, osm, { key: pre.key, calib: pre.calib });
      expect(b.report).toEqual(a.report);
      expect(b.engine.routes.length).toBe(a.engine.routes.length);
      // amostra: pontos ao longo de cada eixo calibrado + pontos deslocados 20 m
      let checked = 0;
      a.engine.routes.forEach((r) => {
        for (let k = 1; k < 10; k++) {
          const p = r.route.pointAt((r.route.length * k) / 10);
          for (const q of [p, [p[0] + 0.00025, p[1]] as LonLat]) {
            expect(b.engine.identify(q, 60)).toEqual(a.engine.identify(q, 60));
            checked++;
          }
        }
        expect(b.engine.findPk(r.road, (r.pkMin + r.pkMax) / 2)).toEqual(a.engine.findPk(r.road, (r.pkMin + r.pkMax) / 2));
      });
      expect(checked).toBeGreaterThan(100);
      expect(b.engine.ticksGeoJSON(500)).toEqual(a.engine.ticksGeoJSON(500));
    }
  });

  it('um pré-cálculo feito com outras referências é ignorado (o motor recalcula)', () => {
    const stale = viaWorker([]); // sem a referência observada
    const a = PkEngine.build(rrn, [], [], [], [observed], osm);
    const b = PkEngine.build(rrn, [], [], [], [observed], osm, { key: stale.key, calib: stale.calib });
    expect(b.report).toEqual(a.report);
    expect(stale.key).not.toBe(viaWorker([observed]).key);
    expect(b.report.osm!.replaced).toBeGreaterThan(0);
    const p: LonLat = [m0[0], m0[1]];
    expect(b.engine.identify(p, 60)).toEqual(a.engine.identify(p, 60));
  });

  it('a chave muda com qualquer alteração das referências', () => {
    const base = osmCalibInput(observedCalib(rrn, []), [], osm).refs;
    const k = osmCalibKey(base);
    expect(osmCalibKey([...base])).toBe(k);
    expect(osmCalibKey(base.map((r, i) => (i === 3 ? { ...r, pk: r.pk + 1 } : r)))).not.toBe(k);
    expect(osmCalibKey(base.map((r, i) => (i === 3 ? { ...r, lonLat: [r.lonLat[0] + 1e-7, r.lonLat[1]] as LonLat } : r)))).not.toBe(k);
    expect(osmCalibKey(base.slice(1))).not.toBe(k);
  });

  it('roadLinesOf dá as mesmas linhas de calibração que o carregamento do processo principal', () => {
    let n = 0;
    for (const f of fc.features) if (f.properties.ref && f.properties.cls !== 'RAMO') n += (f.geometry.type === 'LineString' ? 1 : f.geometry.coordinates.length);
    const total = [...roadLines.values()].reduce((s, l) => s + l.length, 0);
    expect(total).toBeGreaterThan(1000);
    expect(total).toBeLessThanOrEqual(n);
  });
});
