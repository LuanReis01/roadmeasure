/** Eixo + guias num percurso: o tipo do eixo muda pelo caminho e as guias são sempre iguais. Dados FICTÍCIOS. */
import './browser-env';
import { beforeEach, describe, expect, it } from 'vitest';
import { geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { measureDb, quantities } from '../src/features/measure/db';
import { withRole } from '../src/features/measure/lineRole';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { addAllToSheet } from '../src/features/producao/docRepo';
import { usePaintFlow } from '../src/features/producao/paintFlow';
import { axisTotals, changeAxis, currentAxis, fixAxis, recentAxis, roadArea, roadLines, stretchesOf, tidy, undoAxis, type RoadPlan } from '../src/features/producao/roadPlan';
import { TrackSession, trackPoints } from '../src/features/track/trackDb';
import { useTrackStore } from '../src/features/track/trackStore';

const item = (id: string) => CATALOG_SEED.find((c) => c.id === id)!;
const LBC = item('lbc-010');
const LBT = item('lbt-010-2-5');
const GUIA = item('guia-cont-010');
const A: LonLat = [-8.2, 39.48];
const at = (m: number) => geodesicDestination(A, 90, m);
/** Um ponto a cada 10 m e 1 s; paragem de 60 s aos `stop` m. */
const road = (length: number, stop?: number) => {
  const coords: LonLat[] = [];
  const points: { seq: number; t: number }[] = [];
  let t = 0;
  for (let m = 0, seq = 0; m <= length; m += 10, seq++) {
    coords.push(at(m));
    points.push({ seq, t });
    t += m === stop ? 60_000 : 1000;
  }
  return { geom: { coords, breaks: [] as number[], seqs: points.map((p) => p.seq) }, points };
};
const plan = (...eixo: RoadPlan['eixo']): RoadPlan => ({ guia: GUIA, eixo });
const o = { measurementId: 'm1', zone: 'EN125', notes: '', by: 'Ana' };

describe('troços do eixo', () => {
  it('contínua, tracejada e outra vez contínua: cada tipo com o seu comprimento, guias × 2', () => {
    const { geom, points } = road(1000);
    const { stretches, total } = stretchesOf(plan({ t: 0, at: null, item: LBC }, { t: 30_500, at: at(305), item: LBT }, { t: 70_000, at: at(700), item: LBC }), geom, points);
    expect(total).toBeCloseTo(1000, 3);
    expect(stretches.map((s) => [s.item!.id, Math.round(s.start)])).toEqual([['lbc-010', 0], ['lbt-010-2-5', 305], ['lbc-010', 700]]);
    const lines = roadLines(GUIA, stretches, total, o);
    expect(lines.map((l) => [l.elementId, l.position, l.qty])).toEqual([['guia-cont-010', 'guias', 2000], ['lbc-010', 'eixo', 605], ['lbt-010-2-5', 'eixo', 395]]);
    expect(lines[1].notes).toBe('Eixo em 2 troços: 0–305 m; 700–1000 m');
    // 2000 × 0,1 + 605 × 0,1 + 395 × 0,029
    expect(roadArea(lines)).toBeCloseTo(200 + 60.5 + 11.455, 6);
  });

  it('carro parado: o novo tipo começa onde o carro parou, por muito que demore a mudar', () => {
    const { geom, points } = road(1000, 400);
    for (const t of [40_500, 95_000]) {
      const { stretches } = stretchesOf(plan({ t: 0, at: null, item: LBC }, { t, at: at(402), item: LBT }), geom, points);
      expect(stretches[1].start).toBeCloseTo(402, 1);
    }
  });

  it('pausas e lacunas não contam em nenhum tipo', () => {
    const { geom, points } = road(1000);
    const { stretches, total } = stretchesOf(plan({ t: 0, at: null, item: LBC }, { t: 49_500, at: null, item: LBT }), { ...geom, breaks: [50] }, points);
    expect(total).toBeCloseTo(990, 3);
    expect(stretches[1].start).toBeCloseTo(490, 3);
  });

  it('mudança antes de arrancar ou depois de acabar, e duas seguidas no mesmo sítio', () => {
    const { geom, points } = road(100);
    const s = (...e: RoadPlan['eixo']) => stretchesOf(plan(...e), geom, points).stretches.map((x) => [x.item?.id ?? null, Math.round(x.start)]);
    expect(s({ t: -5, at: null, item: LBC }, { t: -1, at: null, item: LBT })).toEqual([['lbt-010-2-5', 0]]);
    expect(s({ t: 0, at: null, item: LBC }, { t: 99_000, at: null, item: LBT })).toEqual([['lbc-010', 0]]);
    expect(s({ t: 0, at: null, item: LBC }, { t: 5000, at: at(50), item: LBT }, { t: 5000, at: at(50), item: null })).toEqual([['lbc-010', 0], [null, 50]]);
  });

  it('troço sem eixo: as guias contam todo o percurso, o eixo só onde está pintado', () => {
    const list = [{ start: 0, item: LBC }, { start: 600, item: null }];
    expect(roadLines(GUIA, list, 1000, o).map((l) => l.qty)).toEqual([2000, 600]);
    expect(axisTotals(list, 1000).reduce((s, x) => s + x.length, 0)).toBe(1000);
    const m = { kind: 'linha' as const, coords: [A, at(1000)], width: null, multiplier: 1 };
    expect(quantities({ ...m, route: withRole(null, 'ambos', 600) }).main.value).toBeCloseTo(2600, 3);
    expect(quantities({ ...m, route: withRole(null, 'eixo', 600) }).main.value).toBeCloseTo(600, 3);
    expect(quantities({ ...m, route: withRole(null, 'ambos') }).main.value).toBeCloseTo(3000, 3);
  });

  it('mudar, corrigir, anular e tipos já usados', () => {
    let p = plan({ t: 0, at: null, item: LBC });
    expect(changeAxis(p, { t: 1, at: null, item: LBC })).toBe(p);
    p = changeAxis(p, { t: 1, at: null, item: LBT });
    expect(recentAxis(p).map((c) => c.id)).toEqual(['lbc-010']);
    expect(currentAxis(fixAxis(p, null))).toBeNull();
    expect(p.eixo).toHaveLength(2);
    expect(undoAxis(p).eixo).toHaveLength(1);
    expect(undoAxis(undoAxis(p)).eixo).toHaveLength(1);
    expect(tidy([{ start: 0, item: LBC }, { start: 50, item: LBC }, { start: 80, item: LBT }], 100).map((s) => s.start)).toEqual([0, 80]);
  });
});

describe('percurso gravado', () => {
  beforeEach(async () => {
    await Promise.all([measureDb.measurements.clear(), measureDb.prodDocs.clear(), measureDb.tracks.clear(), measureDb.trackPoints.clear()]);
    usePaintFlow.getState().close();
    localStorage.clear();
  });

  it('as mudanças ficam guardadas no aparelho, sobrevivem ao fecho e levam ao cálculo no fim', async () => {
    const t0 = Date.now();
    const s = await TrackSession.start('carro', 'Percurso 1', plan({ t: t0, at: null, item: LBC }));
    const go = async (x: TrackSession, from: number, to: number) => {
      for (let m = from; m <= to; m += 20) await x.add({ t: t0 + m * 100, lon: at(m)[0], lat: at(m)[1], acc: 4, speed: 10, heading: 90, alt: null });
    };
    await go(s, 0, 300);
    await s.setRoad(changeAxis(s.track.road!, { t: t0 + 30_050, at: at(300), item: LBT }));
    await go(s, 320, 600);
    // a aplicação fecha e reabre
    const saved = (await measureDb.tracks.get(s.track.id))!;
    expect(saved.road!.eixo.map((e) => e.item!.id)).toEqual(['lbc-010', 'lbt-010-2-5']);
    const r = await TrackSession.recover(saved);
    expect(r.track.road!.eixo).toHaveLength(2);
    const m = (await r.finish())!;

    await useTrackStore.getState().openReview(r.track.id);
    await useTrackStore.getState().closeReview(true);
    expect(usePaintFlow.getState().stage).toEqual({ at: 'estrada-resumo', trackId: r.track.id, measurementId: m.id });

    const { geom, ...rest } = await import('../src/features/track/trackDb').then((x) => x.trackGeometry(r.track.id));
    const { stretches, total } = stretchesOf(rest.track!.road!, geom, await trackPoints(r.track.id));
    expect(total).toBeCloseTo(quantities(m).main.value, 6);
    expect(stretches[1].start).toBeCloseTo(300, 0);
    const lines = roadLines(GUIA, stretches, total, { ...o, measurementId: m.id });
    await addAllToSheet('local', lines);
    // repetir não duplica: ou entram todas ou nenhuma
    await expect(addAllToSheet('local', roadLines(GUIA, stretches, total, { ...o, measurementId: m.id }))).rejects.toThrow('já está em Pinturas');
    const docs = await measureDb.prodDocs.toArray();
    expect(docs.flatMap((d) => d.data.lines)).toHaveLength(3);

    // rever outra vez o percurso não volta a pedir o cálculo
    usePaintFlow.getState().close();
    await useTrackStore.getState().openReview(r.track.id);
    await useTrackStore.getState().closeReview(true);
    expect(usePaintFlow.getState().stage).toBeNull();
  });
});
