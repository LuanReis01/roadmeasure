/**
 * Pedido do utilizador (2026-12-23): no menu Medir ficam "Eixo + guias em percurso" e as formas de medir; o tipo
 * de linha e a espessura, ou a marcação, escolhem-se depois de escolher a forma. Dados FICTÍCIOS.
 */
import './browser-env';
import { geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { measureDb } from '../src/features/measure/db';
import { roleOf } from '../src/features/measure/lineRole';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { choosable, hasBars, positionFor } from '../src/features/producao/model';
import { usePaintFlow, type SetupTool } from '../src/features/producao/paintFlow';
import { beginLine, beginMark } from '../src/features/producao/paintTools';
import { lastLines, lastMark, rememberMark, useToolMark } from '../src/features/producao/toolMark';
import { TOOL_GROUPS, TOOL_INFO, itemsFor, rolesFor, unitOf } from '../src/features/producao/tools';
import { useTrackStore } from '../src/features/track/trackStore';

const A: LonLat = [-8.2, 39.48];
const B = geodesicDestination(A, 90, 500);
const C = geodesicDestination(B, 0, 20);
const st = () => useMeasureStore.getState();
const stage = () => usePaintFlow.getState().stage;
const item = (id: string) => CATALOG_SEED.find((c) => c.id === id)!;
const lines = async () => (await measureDb.prodDocs.toArray()).flatMap((d) => d.data.lines);
const finish = async (...p: LonLat[]) => {
  for (const x of p) st().addVertex(x);
  return (await st().finish())!;
};
const TYPES = { guias: item('guia-cont-015'), eixo: item('lbt-010-4-10') };
const start = vi.fn(async () => {});

beforeEach(async () => {
  await Promise.all([measureDb.measurements.clear(), measureDb.prodDocs.clear(), measureDb.paintCatalog.clear()]);
  localStorage.clear();
  st().cancel();
  st().setFollowRoad(false);
  usePaintFlow.getState().close();
  useToolMark.setState({ eixo: undefined, guias: undefined, area: undefined });
  start.mockClear();
  useTrackStore.setState({ start });
  await st().load();
});

describe('menu Medir', () => {
  const tools = TOOL_GROUPS.flatMap((g) => g.tools);

  it('tem todas as formas de medir, cada uma uma vez', () => {
    expect([...tools].sort()).toEqual(Object.keys(TOOL_INFO).sort());
    expect(new Set(tools).size).toBe(tools.length);
  });

  it('nenhuma marcação do catálogo ficou sem sítio, e cada uma está num só tipo de medição', () => {
    const homes: SetupTool[] = ['linha', 'area', 'pontos', 'barras'];
    for (const c of CATALOG_SEED.filter(choosable)) expect(homes.filter((t) => itemsFor(t, CATALOG_SEED).includes(c)), c.id).toHaveLength(1);
    expect(itemsFor('barras', CATALOG_SEED).map((c) => c.id)).toEqual(['man-stop-barra', 'man-passadeiras']);
    expect(itemsFor('area', CATALOG_SEED).some(hasBars)).toBe(false);
  });

  it('todas as formas de medir linhas dão os mesmos tipos, repartidos por eixo e guias', () => {
    const ml = tools.filter((t) => unitOf(t) === 'ml');
    expect(ml).toHaveLength(6);
    for (const t of ml) expect(itemsFor(t, CATALOG_SEED)).toEqual(itemsFor('linha', CATALOG_SEED));
    expect(itemsFor('linha', CATALOG_SEED).every((c) => positionFor(c))).toBe(true);
  });

  it('todas deixam só medir; eixo e guias juntos não existem nas rotundas', () => {
    for (const t of tools.filter((x) => unitOf(x) === 'ml')) expect(rolesFor(t)).toContain(null);
    expect([rolesFor('linha').includes('ambos'), rolesFor('track-carro').includes('ambos'), rolesFor('rotunda').includes('ambos')]).toEqual([true, true, false]);
    expect(rolesFor('area')).toEqual([]);
  });
});

describe('começar a medir com a escolha já feita', () => {
  it.each([['linha'], ['distancia']] as const)('%s: eixo + guias vai direto para o mapa e para a folha', async (tool) => {
    await beginLine(tool, 'ambos', TYPES, false);
    expect(st().draft?.kind).toBe(tool);
    expect(st().twoPoint).toBeNull();
    expect(stage()).toBeNull();
    const m = await finish(A, B);
    expect(roleOf(m)).toBe('ambos');
    const ls = await lines();
    expect(ls.map((l) => [l.elementId, l.position])).toEqual([['guia-cont-015', 'guias'], ['lbt-010-4-10', 'eixo']]);
    expect(ls[0].qty).toBeCloseTo(1000, 2);
    expect(ls[1].qty).toBeCloseTo(500, 2);
    // os tipos ficam lembrados para a medida seguinte
    expect(lastLines()).toMatchObject({ guias: 'guia-cont-015', eixo: 'lbt-010-4-10' });
  });

  it('Linha: começa à mão, mesmo depois de uma ajustada à estrada', async () => {
    await beginLine('linha', null, {}, true);
    expect(st().followLine).toBe(true);
    st().cancel();
    await beginLine('linha', null, {}, false);
    expect(st().followLine).toBe(false);
  });

  it('2 pontos: o traçado escolhido fica lembrado; só medir não herda a posição anterior', async () => {
    await beginLine('distancia', 'guias', TYPES, true);
    expect([st().followRoad, st().role]).toEqual([true, 'guias']);
    st().cancel();
    await beginLine('distancia', null, {}, false);
    expect([st().followRoad, st().role]).toEqual([false, null]);
    await finish(A, B);
    expect(await lines()).toEqual([]);
  });

  it('rotunda: leva o tipo e a posição, e segue para a folha', async () => {
    await beginLine('rotunda', 'eixo', TYPES);
    expect(stage()).toMatchObject({ at: 'medir', tool: 'rotunda', choice: { item: { id: 'lbt-010-4-10' }, position: 'eixo' } });
    expect(st().draft?.kind).toBe('rotunda');
  });

  it('percurso: com um tipo, só medir, ou eixo + guias no ecrã próprio', async () => {
    await beginLine('track-pe', 'guias', TYPES);
    expect(start).toHaveBeenLastCalledWith('pe');
    expect(stage()).toMatchObject({ at: 'medir', tool: 'track-pe', choice: { position: 'guias' } });
    await beginLine('track-carro', null, {});
    expect(start).toHaveBeenLastCalledWith('carro');
    expect(stage()).toBeNull();
    start.mockClear();
    await beginLine('track-carro', 'ambos', TYPES);
    expect(stage()).toEqual({ at: 'estrada', mode: 'carro' });
    expect(start).not.toHaveBeenCalled();
  });

  it('sem o tipo escolhido não começa', async () => {
    await expect(beginLine('linha', 'ambos', { eixo: TYPES.eixo })).rejects.toThrow('tipo de linha');
    expect(st().draft).toBeNull();
  });

  it('área: com marcação segue para a folha; só medir fica no mapa e não esquece a última', async () => {
    const yb = { item: item('man-yellow-box'), variant: '' };
    await beginMark('area', yb);
    const m = await finish(A, B, C);
    expect(stage()).toMatchObject({ at: 'confirmar', measurementId: m.id, choice: { item: { id: 'man-yellow-box' } } });
    await beginMark('area', null);
    await finish(A, B, C);
    expect(stage()).toBeNull();
    expect(lastMark('area', itemsFor('area', CATALOG_SEED))).toMatchObject({ item: { id: 'man-yellow-box' } });
  });

  it('contar: a marcação e a variante ficam lembradas; uma retirada do catálogo já não aparece', async () => {
    const c = { item: item('man-simbolos'), variant: 'Idosos' };
    await beginMark('pontos', c);
    expect(stage()).toMatchObject({ at: 'medir', tool: 'pontos', choice: c });
    const list = itemsFor('pontos', CATALOG_SEED);
    expect(lastMark('pontos', list)).toEqual(c);
    expect(lastMark('pontos', list.filter((x) => x.id !== 'man-simbolos'))).toBeNull();
    rememberMark('barras', { item: item('man-passadeiras'), variant: '' });
    expect(lastMark('barras', itemsFor('barras', CATALOG_SEED))?.item.id).toBe('man-passadeiras');
    expect(lastMark('linha', list)).toBeNull();
  });
});
