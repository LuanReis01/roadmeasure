/** Linha, 2 pontos e Área entram sozinhas na folha de medições. Dados FICTÍCIOS. */
import './browser-env';
import { beforeEach, describe, expect, it } from 'vitest';
import { geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { measureDb, quantities, type Measurement } from '../src/features/measure/db';
import type { LineRole } from '../src/features/measure/lineRole';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { removeLines } from '../src/features/producao/docRepo';
import { usePaintFlow } from '../src/features/producao/paintFlow';
import { useToolMark } from '../src/features/producao/toolMark';

const A: LonLat = [-8.2, 39.48];
const B = geodesicDestination(A, 90, 500);
const C = geodesicDestination(B, 0, 20);
const st = () => useMeasureStore.getState();
const mark = () => useToolMark.getState();
const stage = () => usePaintFlow.getState().stage;
const item = (id: string) => CATALOG_SEED.find((c) => c.id === id)!;
const lines = async () => (await measureDb.prodDocs.toArray()).flatMap((d) => d.data.lines);

async function draw(kind: 'linha' | 'distancia' | 'area', role: LineRole | null = null): Promise<Measurement> {
  st().startDraw(kind);
  st().setRole(role);
  for (const p of kind === 'area' ? [A, B, C] : [A, B]) st().addVertex(p);
  return (await st().finish())!;
}

beforeEach(async () => {
  await Promise.all([measureDb.measurements.clear(), measureDb.prodDocs.clear(), measureDb.paintCatalog.clear()]);
  localStorage.clear();
  st().cancel();
  st().setFollowRoad(false);
  usePaintFlow.getState().close();
  useToolMark.setState({ eixo: undefined, guias: undefined, area: undefined });
  await st().load();
});

describe('medidas do mapa na folha, sem passos a mais', () => {
  it.each([['linha'], ['distancia']] as const)('%s: guias a dobrar e eixo uma vez, cada um com o seu tipo', async (kind) => {
    mark().setLine('guias', item('lbc-015'));
    mark().setLine('eixo', item('lbt-010-4-10'));
    const m = await draw(kind, 'ambos');
    const ls = await lines();
    expect(ls.map((l) => [l.elementId, l.position, l.measurementId])).toEqual([['lbc-015', 'guias', m.id], ['lbt-010-4-10', 'eixo', m.id]]);
    expect(ls[0].qty).toBeCloseTo(1000, 2);
    expect(ls[1].qty).toBeCloseTo(500, 2);
    expect(stage()).toMatchObject({ at: 'junto', kind, measurementId: m.id, lineIds: ls.map((l) => l.id) });
  });

  it('só guias ou só eixo: uma linha; medidas seguidas ficam na mesma folha', async () => {
    mark().setLine('guias', item('lbc-015'));
    mark().setLine('eixo', item('lbc-010'));
    await draw('linha', 'guias');
    await draw('linha', 'eixo');
    expect((await lines()).map((l) => l.position)).toEqual(['guias', 'eixo']);
    expect(await measureDb.prodDocs.count()).toBe(1);
  });

  it('área: entra em m² com a marcação escolhida', async () => {
    mark().setArea({ item: item('man-passadeiras'), variant: '' });
    const m = await draw('area');
    const [l] = await lines();
    expect(l).toMatchObject({ elementId: 'man-passadeiras', unit: 'm²', measurementId: m.id });
    expect(l.qty).toBeCloseTo(quantities(m).main.value, 2);
  });

  it('área sem marcação: pergunta qual é, não fica esquecida', async () => {
    const m = await draw('area');
    expect(await lines()).toEqual([]);
    expect(stage()).toMatchObject({ at: 'escolher', measurementId: m.id });
  });

  it('"só medir" não vai para a folha', async () => {
    mark().setLine('eixo', item('lbc-010'));
    await draw('linha');
    mark().setArea(null);
    await draw('area');
    expect(await lines()).toEqual([]);
    expect(stage()).toBeNull();
    expect(await measureDb.measurements.count()).toBe(2);
  });

  it('falta o tipo: a medida guarda-se no mapa e há aviso', async () => {
    mark().setLine('guias', item('lbc-015'));
    await draw('linha', 'ambos');
    expect(await lines()).toEqual([]);
    expect(await measureDb.measurements.count()).toBe(1);
    expect(st().notice).toMatch(/não entrou na folha/);
  });

  it('editar a geometria não acrescenta outra medição; retirar da folha deixa a medida no mapa', async () => {
    mark().setLine('eixo', item('lbc-010'));
    const m = await draw('linha', 'eixo');
    const s = stage() as { docId: string; lineIds: string[] };
    st().editGeometry(m.id);
    st().setCoords([A, C]);
    await st().finish();
    expect(await lines()).toHaveLength(1);
    await removeLines(s.docId, s.lineIds);
    expect(await lines()).toEqual([]);
    expect(await measureDb.measurements.count()).toBe(1);
  });

  it('usa o fator atual do catálogo e lembra os últimos tipos, menos os desativados', async () => {
    mark().setLine('eixo', item('lbc-010'));
    mark().setLine('guias', item('lbc-015'));
    mark().setArea({ item: item('man-passadeiras'), variant: '' });
    useToolMark.setState({ eixo: undefined, guias: undefined, area: undefined });
    await measureDb.paintCatalog.bulkPut([{ ...item('lbc-010'), version: 2, factor: 0.5 }, { ...item('lbc-015'), active: false }]);
    await mark().load();
    expect([mark().eixo?.id, mark().guias?.id, mark().area?.item.id]).toEqual(['lbc-010', undefined, 'man-passadeiras']);
    await draw('linha', 'eixo');
    expect((await lines())[0]).toMatchObject({ factor: 0.5, catalogVersion: 2 });
  });
});
