import { describe, expect, it } from 'vitest';
import { SegmentIndex, geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { PkEngine } from '../src/features/pk/pkEngine';
import type { OsmPkData } from '../src/features/pk/osmPk';
import type { RrnData, RrnProps } from '../src/features/pk/rrnData';
import type { PkReference } from '../src/features/pk/refsModel';
// @ts-expect-error script Node em JavaScript (sem tipos)
import { normalizeOsmRef, parseOsmDistance } from '../../../scripts/build-osm-pk.mjs';

// estrada de teste "A9": reta para norte, 10 km, a partir de (-8.5, 40.0)
const start: LonLat = [-8.5, 40.0];
const at = (m: number) => geodesicDestination(start, 0, m);
const axis: LonLat[] = Array.from({ length: 101 }, (_, i) => at(i * 100));
const props: RrnProps = { ref: 'A9', cat: 'Autoestrada', cls: 'A', distrito: null, gestao: null, estado: null, n_vias: null };
const rrn: RrnData = { index: new SegmentIndex([{ coords: axis, props }], 0.01), roadLines: new Map([['A9', [axis]]]) };

// marcos OSM nos km 2, 3, 4 e 5 da estrada (PK = 10 km + distância, para testar o valor absoluto)
const osm: OsmPkData = {
  source: 'teste',
  license: 'ODbL',
  attribution: '© OSM',
  osmTimestamp: '2026-12-12T00:00:00Z',
  generatedAt: '2026-12-12T00:00:00Z',
  markers: [2000, 3000, 4000, 5000].map((d, i) => {
    const [lon, lat] = at(d);
    return [lon, lat, 'A9', 10_000 + d, 100 + i] as [number, number, string, number, number];
  }),
};

const ref = (id: string, d: number, pk: number): PkReference => {
  const [lon, lat] = at(d);
  return {
    id, road: 'A9', pk, lon, lat, accuracy: 5, direction: null, heading: null, coordSource: 'gps', observedIn: 'ipkm', user: 't', notes: '',
    status: 'validada', observedAt: '2026-12-12', createdAt: '2026-12-12', updatedAt: '2026-12-12', rev: 1, deviceId: 'd', conflict: null,
  } as PkReference;
};

describe('marcos quilométricos do OpenStreetMap (fonte não oficial)', () => {
  it('script: normaliza a estrada e o PK como aparecem no OSM', () => {
    expect(normalizeOsmRef('A 1')).toBe('A1');
    expect(normalizeOsmRef('N 2')).toBe('EN2');
    expect(normalizeOsmRef('EN 125')).toBe('EN125');
    expect(normalizeOsmRef('IC 1;A 28')).toBe('IC1');
    expect(normalizeOsmRef('R 222')).toBe('ER222');
    // o hífen faz parte do nome: a EN12-4 não é a EN124
    expect(normalizeOsmRef('EN 109-4')).toBe('EN109-4');
    expect(normalizeOsmRef('N12-4')).toBe('EN12-4');
    expect(normalizeOsmRef('ER 1-1ª')).toBe('ER1-1');
    expect(normalizeOsmRef('E-N')).toBeNull();
    expect(normalizeOsmRef('Rua X')).toBeNull();
    expect(normalizeOsmRef(undefined)).toBeNull();
    expect(parseOsmDistance('277')).toBe(277_000);
    expect(parseOsmDistance('12,5')).toBe(12_500);
    expect(parseOsmDistance('12.5 km')).toBe(12_500);
    expect(parseOsmDistance('100+250')).toBe(100_250);
    expect(parseOsmDistance('perto')).toBeNull();
  });

  it('PK calculado entre marcos, classificado como NÃO OFICIAL, com a fonte identificada', () => {
    const { engine, report } = PkEngine.build(rrn, [], [], [], [], osm);
    const id = engine.identify(at(3500), 30);
    expect(id.pk).not.toBeNull();
    expect(id.pk!.quality).toBe('nao-oficial');
    expect(id.pk!.sourceName).toMatch(/OpenStreetMap/);
    expect(id.pk!.pk).toBeCloseTo(13_500, -1);
    expect(id.calc).toBeNull(); // detalhes de "referências observadas" não se aplicam
    // troço entre os marcos 13 e 14 km, com qualidade
    expect(id.span!.fromPk).toBeCloseTo(13_000, -1);
    expect(id.span!.toPk).toBeCloseTo(14_000, -1);
    expect(id.span!.quality).toBe('boa');
    expect(report.osm).toMatchObject({ markers: 4, used: 4, roads: 1 });
    expect(report.osm!.km).toBeCloseTo(3, 1);
    // marcos mostrados no mapa com a classificação
    expect(engine.markersGeoJSON().features.every((f) => f.properties!.quality === 'nao-oficial')).toBe(true);
    // marcas de 100 m só entre o 1.º e o último marco
    const pks = engine.ticksGeoJSON().features.map((f) => f.properties!.pk as number);
    expect(Math.min(...pks)).toBeGreaterThanOrEqual(12_000);
    expect(Math.max(...pks)).toBeLessThanOrEqual(15_000);
  });

  it('sem extrapolação: fora do intervalo dos marcos não há PK', () => {
    const { engine } = PkEngine.build(rrn, [], [], [], [], osm);
    const id = engine.identify(at(8000), 30);
    expect(id.pk).toBeNull();
    expect(id.outside?.road).toBe('A9');
  });

  it('as referências observadas têm prioridade sobre o OpenStreetMap', () => {
    // referências observadas com PK ligeiramente diferente (ex.: marco OSM desatualizado)
    const refs = [ref('r1', 2500, 12_520), ref('r2', 4500, 14_520)];
    const { engine } = PkEngine.build(rrn, [], [], [], refs, osm);
    const id = engine.identify(at(3500), 30);
    expect(id.pk!.quality).toBe('observado');
    expect(id.pk!.pk).toBeCloseTo(13_520, -1);
    // onde só há OSM, continua a valer o OSM
    expect(engine.identify(at(2200), 30).pk!.quality).toBe('nao-oficial');
  });

  it('1 referência registada à mão prolonga o troço OSM (sem extrapolar além dela)', () => {
    // marcos OSM até ao km 5 da estrada; referência registada no km 7 (PK 17+000)
    const { engine, report } = PkEngine.build(rrn, [], [], [], [ref('r1', 7000, 17_000)], osm);
    const id = engine.identify(at(6000), 30);
    expect(id.pk!.quality).toBe('nao-oficial');
    expect(id.pk!.pk).toBeCloseTo(16_000, -1);
    expect(id.span!.toObserved || id.span!.fromObserved).toBe(true);
    expect(report.osm).toMatchObject({ observedUsed: 1, replaced: 0 });
    expect(engine.identify(at(8000), 30).pk).toBeNull(); // além da referência: nada
  });

  it('1 referência registada à mão corrige os marcos OSM próximos (substitui-os)', () => {
    // OSM diz 13+000 no km 3; a referência registada diz 13+050
    const { engine, report } = PkEngine.build(rrn, [], [], [], [ref('r1', 3000, 13_050)], osm);
    expect(report.osm!.replaced).toBe(1); // só o marco 13+000 (mesmo quilómetro, < 500 m de PK)
    expect(engine.identify(at(3000), 30).pk!.pk).toBeCloseTo(13_050, -1);
    expect(engine.identify(at(2500), 30).pk!.pk).toBeCloseTo(12_525, -1);
  });

  it('referência rejeitada não altera os marcos OSM', () => {
    const r = { ...ref('r1', 3000, 13_050), status: 'rejeitada' as const };
    const { engine, report } = PkEngine.build(rrn, [], [], [], [r], osm);
    expect(report.osm).toMatchObject({ replaced: 0, observedUsed: 0 });
    expect(engine.identify(at(3000), 30).pk!.pk).toBeCloseTo(13_000, -1);
  });

  it('desligado (null): nenhum PK desta fonte', () => {
    const { engine, report } = PkEngine.build(rrn, [], [], [], [], null);
    expect(engine.identify(at(3500), 30).pk).toBeNull();
    expect(report.osm).toBeNull();
  });
});
