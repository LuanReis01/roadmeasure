/** PK confirmados no terreno sobre conjuntos importados e marcos OSM: efeito, registo e reversão. Dados FICTÍCIOS. */
import { describe, expect, it } from 'vitest';
import { SegmentIndex, geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { PkEngine } from '../src/features/pk/pkEngine';
import { buildRecord, pkAt, simulate } from '../src/features/pk/calibrations';
import { toObserved, type PkReference } from '../src/features/pk/refsModel';
import type { PkAxisRow, PkDataset, PkMarkerRow } from '../src/features/pk/db';
import type { OsmPkData } from '../src/features/pk/osmPk';
import type { RrnData, RrnProps } from '../src/features/pk/rrnData';

const start: LonLat = [-8.5, 40];
const at = (m: number, side = 0) => {
  const p = geodesicDestination(start, 0, m);
  return side ? geodesicDestination(p, 90, side) : p;
};
const coords = Array.from({ length: 101 }, (_, i) => at(i * 100));
const props = (ref: string, cls = 'A'): RrnProps => ({ ref, cat: '', cls, distrito: null, gestao: null, estado: null, n_vias: null });
const rrn: RrnData = { index: new SegmentIndex([{ coords, props: props('A9') }], 0.01), roadLines: new Map([['A9', [coords]]]) };

const ds = (id: string, o: Partial<PkDataset> = {}): PkDataset => ({
  id, name: id, classification: 'oficial', entity: 'Concessionária', reference: 'r', notes: '', fileName: '', importedAt: '2026-12-01', markerCount: 0, axisCount: 1, enabled: true, ...o,
});
const axis = (datasetId: string, pk: [number, number] | null, side = 0, road = 'A9'): PkAxisRow => ({ id: 0, datasetId, road, pkStart: pk?.[0] ?? null, pkEnd: pk?.[1] ?? null, coords: side ? coords.map((c) => geodesicDestination(c, 90, side)) : coords, section: 'Sublanço 1' });
const ref = (id: string, d: number, pk: number, o: Partial<PkReference> = {}): PkReference => ({
  id, road: 'A9', pk, lon: at(d)[0], lat: at(d)[1], accuracy: 5, direction: 'crescente', heading: null, coordSource: 'gps', observedIn: 'marco', user: 'Ana', notes: '',
  status: 'por-validar', observedAt: '2026-12-18T10:00:00Z', createdAt: '2026-12-18T10:00:00Z', updatedAt: '2026-12-18T10:00:00Z', rev: 1, deviceId: 'd', conflict: null, ...o,
});
const build = (datasets: PkDataset[], axes: PkAxisRow[], refs: PkReference[] = [], markers: PkMarkerRow[] = [], osm: OsmPkData | null = null) => PkEngine.build(rrn, datasets, markers, axes, refs, osm).engine;
const who = { user: 'Ana', deviceId: 'd' };

describe('conjuntos importados no motor', () => {
  it('eixo sem PK: identifica a estrada, sem inventar PK', () => {
    const e = build([ds('mun')], [axis('mun', null, 400, 'EN500')]);
    const i = e.identify(at(3000, 400), 30);
    expect(i.road?.line.props.ref).toBe('EN500');
    expect(i.axis).toMatchObject({ dataset: 'mun', section: 'Sublanço 1', hasPk: false });
    expect(i.pk).toBeNull();
    expect(i.state).toBeNull();
    expect(e.axesGeoJSON().features).toHaveLength(1);
  });

  it('marcos e eixos do mesmo conjunto: os marcos calibram os eixos do próprio conjunto', () => {
    const ms = [1000, 9000].map((d, i) => ({ id: i, datasetId: 'c', road: 'EN500', pk: d, lon: at(d, 400)[0], lat: at(d, 400)[1] })) as PkMarkerRow[];
    const e = build([ds('c')], [axis('c', null, 400, 'EN500')], [], ms);
    expect(e.identify(at(5000, 400), 30).pk?.pk).toBeCloseTo(5000, -1);
  });

  it('original junto às referências da fonte; estimado entre elas', () => {
    const e = build([ds('c')], [axis('c', [10000, 20000])]);
    expect(pkAt(e, 'A9', at(5))).toMatchObject({ state: 'original' });
    expect(pkAt(e, 'A9', at(4000))).toMatchObject({ state: 'estimado', original: null });
  });

  it('o conjunto preferido prevalece; sem preferência, o oficial', () => {
    const a = axis('oficial', [10000, 20000]);
    const b = axis('outro', [0, 10000]);
    const off = [ds('oficial'), ds('outro', { classification: 'nao-oficial' })];
    expect(pkAt(build(off, [a, b]), 'A9', at(5000)).pk?.pk).toBeCloseTo(15000, 0);
    expect(pkAt(build([off[0], { ...off[1], preferred: true }], [a, b]), 'A9', at(5000)).pk?.pk).toBeCloseTo(5000, 0);
  });
});

describe('confirmar um PK no local', () => {
  const sets = [ds('c')];
  const axes = [axis('c', [10000, 20000])];

  it('sobre um conjunto importado: o efeito previsto é o que o motor aplica', () => {
    const before = build(sets, axes);
    const r = ref('r1', 4500, 14550);
    const s = simulate(before, toObserved(r));
    expect(s).toMatchObject({ result: 'aplicada', scope: 'local' });
    expect(s.pkBefore).toBeCloseTo(14500, 1);
    expect(s.diff).toBeCloseTo(50, 1);
    expect(s.segment!.pkFrom).toBeCloseTo(10000, 1);
    expect(s.segment!.pkTo).toBeCloseTo(20000, 1);

    const after = build(sets, axes, [r]);
    const here = pkAt(after, 'A9', at(4500));
    expect(here.pk?.pk).toBeCloseTo(14550, 1);
    expect(here.state).toBe('confirmado');
    expect(here.original?.pk).toBeCloseTo(14500, 1);
    const mid = pkAt(after, 'A9', at(2250));
    expect(mid.state).toBe('recalibrado');
    expect(mid.pk?.pk).toBeCloseTo(12275, 0);
    expect(after.recalOf('r1')?.applied?.delta).toBeCloseTo(50, 1);

    const rec = buildRecord(before, after, r, 'confirmacao', '', who);
    expect(rec).toMatchObject({ kind: 'confirmacao', result: 'aplicada', road: 'A9', pkConfirmed: 14550, user: 'Ana', direction: 'crescente', accuracy: 5 });
    expect(rec.pkAfter).toBeCloseTo(14550, 1);
    expect(rec.diff).toBeCloseTo(50, 1);
  });

  it('reverter repõe exatamente os PK anteriores e fica registado', () => {
    const r = ref('r1', 4500, 14550);
    const with_ = build(sets, axes, [r]);
    const rejected: PkReference = { ...r, status: 'rejeitada' };
    const back = build(sets, axes, [rejected]);
    const orig = build(sets, axes);
    for (const d of [100, 2250, 4500, 8000]) expect(pkAt(back, 'A9', at(d)).pk?.pk).toBe(pkAt(orig, 'A9', at(d)).pk?.pk);
    const rec = buildRecord(with_, back, rejected, 'reversao', 'PK mal lido', who);
    expect(rec).toMatchObject({ result: 'revertida', reason: 'PK mal lido' });
    expect(rec.pkBefore).toBeCloseTo(14550, 1);
    expect(rec.pkAfter).toBeCloseTo(14500, 1);
    expect(rec.segment!.length).toBeCloseTo(10000, -1);
  });

  it('incompatível com a fonte: guardada, sem mudar os PK, a aguardar validação', () => {
    const dense = [{ ...axis('c', [10000, 20000]), calib: coords.map((_, i): [number, number] => [i, 10000 + i * 100]) }];
    const r = ref('r1', 4550, 14750);
    expect(simulate(build(sets, dense), toObserved(r))).toMatchObject({ result: 'pendente-validacao' });
    const after = build(sets, dense, [r]);
    expect(pkAt(after, 'A9', at(4550)).pk?.pk).toBeCloseTo(14550, 1);
    expect(buildRecord(build(sets, dense), after, r, 'confirmacao', '', who)).toMatchObject({ result: 'pendente-validacao' });
    // depois de validada, aplica-se ao segmento à volta
    const ok = build(sets, dense, [{ ...r, status: 'validada' }]);
    expect(pkAt(ok, 'A9', at(4550)).pk?.pk).toBeCloseTo(14750, 1);
    expect(pkAt(ok, 'A9', at(9000)).pk?.pk).toBeCloseTo(19000, 1);
  });

  it('outro eixo com o mesmo nome (a mais de 50 m) não é recalibrado', () => {
    const two = [axis('c', [10000, 20000]), axis('c', [10000, 20000], 300)];
    const e = build(sets, two, [ref('r1', 4500, 14550)]);
    expect(e.identify(at(4500, 300), 30, 'A9').pk?.pk ?? 14500).toBeCloseTo(14500, 1);
  });

  it('sobre os marcos OpenStreetMap: só entre os marcos vizinhos', () => {
    const osm: OsmPkData = {
      source: 't', license: 'ODbL', attribution: '', osmTimestamp: null, generatedAt: '2026-12-12T00:00:00Z',
      markers: [2000, 3000, 4000, 5000, 6000].map((d, i) => [...at(d), 'A9', 10000 + d, i] as [number, number, string, number, number]),
    };
    const before = build([], [], [], [], osm);
    const r = ref('r1', 4000, 14050);
    const s = simulate(before, toObserved(r));
    expect(s).toMatchObject({ result: 'aplicada', scope: 'local', refsUsed: ['marco OpenStreetMap 13+000', 'marco OpenStreetMap 15+000'] });
    expect(s.segment!.length).toBeCloseTo(2000, -1);
    const after = build([], [], [r], [], osm);
    expect(pkAt(after, 'A9', at(4000)).pk?.pk).toBeCloseTo(14050, 0);
    expect(pkAt(after, 'A9', at(4000)).state).toBe('confirmado');
    expect(pkAt(after, 'A9', at(3500)).state).toBe('recalibrado');
    expect(pkAt(after, 'A9', at(5500))).toMatchObject({ state: 'estimado' });
    expect(pkAt(after, 'A9', at(5500)).pk?.pk).toBeCloseTo(15500, 0);
  });

  it('confirmar entre dois marcos OSM não apaga o marco seguinte, se for coerente', () => {
    const osm: OsmPkData = {
      source: 't', license: 'ODbL', attribution: '', osmTimestamp: null, generatedAt: '2026-12-12T00:00:00Z',
      markers: [5000, 6000, 9500].map((d, i) => [...at(d), 'A9', d, i] as [number, number, string, number, number]),
    };
    const s = simulate(build([], [], [], [], osm), toObserved(ref('r1', 5500, 5550)));
    expect(s).toMatchObject({ result: 'aplicada', segment: { pkFrom: 5000, pkTo: 6000 } });
  });

  it('primeira referência de uma estrada: guardada, explica o que falta', () => {
    const s = simulate(build([], []), toObserved(ref('r1', 4000, 14000)));
    expect(s).toMatchObject({ result: 'sem-efeito', pkBefore: null, diff: null });
    expect(s.message).toMatch(/primeira referência/);
  });
});

describe('marcas no mapa', () => {
  const ticks = (e: PkEngine) => e.ticksGeoJSON(1000).features.map((f) => f.properties as { pk: number; recal: boolean; source: string });

  it('só o segmento corrigido aparece como recalibrado', () => {
    const a = [{ ...axis('c', [10000, 20000]), calib: [0, 50, 100].map((i): [number, number] => [i, 10000 + i * 100]) }];
    const t = ticks(build([ds('c')], a, [ref('r1', 2500, 12550)]));
    expect(t.filter((x) => x.recal).map((x) => x.pk)).toEqual([11000, 12000, 13000, 14000]);
  });

  it('duas fontes no mesmo sítio: só as marcas da preferida', () => {
    const e = build([ds('oficial'), ds('outro', { classification: 'nao-oficial' })], [axis('oficial', [10000, 20000]), axis('outro', [0, 10000])]);
    expect(new Set(ticks(e).map((x) => x.source))).toEqual(new Set(['oficial']));
  });
});

describe('identificação por GPS', () => {
  it('um ramo é um candidato próprio e não recebe a quilometragem da estrada', () => {
    const ramp = { coords: coords.map((c) => geodesicDestination(c, 90, 15)), props: props('A9', 'RAMO') };
    const r2: RrnData = { index: new SegmentIndex([{ coords, props: props('A9') }, ramp], 0.01), roadLines: rrn.roadLines };
    const e = PkEngine.build(r2, [ds('c')], [], [axis('c', [10000, 20000])], [], null).engine;
    expect(new Set(e.roadCandidates(at(5000, 12), 60).map((c) => c.key))).toEqual(new Set(['A9', 'ramo']));
    expect(e.identify(at(5000, 15), 30, 'ramo').pk).toBeNull();
    expect(e.identify(at(5000, 5), 30, 'A9').pk?.pk).toBeCloseTo(15000, 0);
  });

  it('referências próximas, por distância', () => {
    const e = build([ds('c')], [axis('c', [10000, 20000])], [ref('r1', 4500, 14550)], [{ id: 1, datasetId: 'c', road: 'A9', pk: 14000, lon: at(4000)[0], lat: at(4000)[1] } as PkMarkerRow]);
    expect(e.nearbyRefs(at(4400), 'A9').map((n) => [n.kind, Math.round(n.distance / 10)])).toEqual([['confirmado', 10], ['original', 40]]);
  });
});
