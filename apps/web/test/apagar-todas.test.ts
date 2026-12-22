/**
 * Pedido do utilizador (2026-12-22): as medições avulsas (sem projeto) têm "Apagar todas" no fim da lista e
 * um toque apaga as medições e as suas linhas e áreas no mapa — nas duas listas: a do mapa e a de Pinturas.
 */
import './browser-env';
import type { LonLat } from '@roadmeasure/geo';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PART, part } from '../src/components/parts';
import { setSavedMeasurements } from '../src/map/measureLayer';
import { LOCAL_PROJECT_ID, measureDb } from '../src/features/measure/db';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { createProject } from '../src/features/measure/projects';
import { ensureCatalog, listCatalog } from '../src/features/producao/catalogRepo';
import { addLine, createDoc, requestSubmit } from '../src/features/producao/docRepo';
import { clearLines, looseLines, undoClear } from '../src/features/producao/looseClear';
import { usePaintFlow } from '../src/features/producao/paintFlow';
import { NO_FILTER, dashRows } from '../src/features/producao/prodStats';
import { useSheetFollow } from '../src/features/producao/sheetFollow';
import { useToolMark } from '../src/features/producao/toolMark';
import { useSyncStore } from '../src/features/sync/syncStore';

vi.mock('../src/features/sync/remote', async (o) => ({ ...(await o<object>()), remoteConfig: () => null }));

const st = () => useMeasureStore.getState();
const docs = () => measureDb.prodDocs.toArray();
const lines = async () => (await docs()).filter((d) => !d.deletedAt).flatMap((d) => d.data.lines);
/** O que Pinturas → Medições mostra. */
const rows = async (project = LOCAL_PROJECT_ID as string) => dashRows(await docs(), { ...NO_FILTER, project });
/** O que fica desenhado no mapa com as medições guardadas. */
const drawn = () => {
  let n = -1;
  setSavedMeasurements({ getSource: () => ({ setData: (d: { features: unknown[] }) => (n = d.features.length) }) } as never, st().list, null, null);
  return n;
};
const TRI: LonLat[] = [[-8.2, 39.48], [-8.1999, 39.48], [-8.1999, 39.4801]];
const LINE: LonLat[] = [[-8.2, 39.48], [-8.199, 39.481]];
const draw = async (kind: 'linha' | 'area', coords: LonLat[]) => {
  st().startDraw(kind);
  for (const c of coords) st().addVertex(c);
  return (await st().finish())!;
};
const submit = async (id: string) => {
  const doc = (await measureDb.prodDocs.get(id))!;
  await measureDb.prodDocs.update(id, { data: { ...doc.data, cliente: 'X', local: 'Y', chefe: 'Z', responsavel: 'W', centroCusto: '1' } });
  await requestSubmit(id);
};

let obra = '';
beforeAll(async () => {
  vi.stubGlobal('alert', () => undefined);
  await ensureCatalog();
  obra = (await createProject('Obra (teste)')).id;
});
beforeEach(async () => {
  st().cancel();
  usePaintFlow.getState().close();
  useSheetFollow.setState({ ask: null, busy: false, error: null });
  useToolMark.setState({ area: { item: (await listCatalog()).find((c) => c.unit === 'm²' && c.factor !== null)!, variant: '' } });
  await Promise.all([measureDb.measurements.clear(), measureDb.history.clear(), measureDb.outbox.clear(), measureDb.prodDocs.clear(), measureDb.prodLog.clear()]);
  await useSyncStore.getState().loadProjects();
  await useSyncStore.getState().setActive(LOCAL_PROJECT_ID);
  await st().load();
});

describe('Medições (mapa): "Apagar todas" as avulsas', () => {
  it('um toque: sai a lista, o desenho no mapa e a folha, sem perguntas; "Desfazer" repõe tudo', async () => {
    await draw('area', TRI);
    await draw('linha', LINE); // só medida: não está na folha
    const before = await lines();
    expect(before).toHaveLength(1);
    expect(drawn()).toBeGreaterThan(0);

    const ids = await st().removeAll();
    expect(ids).toHaveLength(2);
    expect(st().list).toEqual([]);
    expect(drawn()).toBe(0);
    expect(await lines()).toEqual([]);
    expect(useSheetFollow.getState().ask).toBeNull();

    await st().restoreMany(ids);
    expect(st().list).toHaveLength(2);
    expect(drawn()).toBeGreaterThan(0);
    expect(await lines()).toEqual(before);
  });

  it('folha já submetida não muda: a medida sai do mapa e a aplicação avisa', async () => {
    await draw('area', TRI);
    await submit((await docs())[0].id);
    await st().removeAll();
    expect(drawn()).toBe(0);
    expect(await lines()).toHaveLength(1);
    const ask = useSheetFollow.getState().ask!;
    expect(ask.lines.every((l) => l.locked)).toBe(true);
  });

  it('fecha o resultado do "2 pontos" que se apagou', async () => {
    const m = await draw('linha', LINE);
    useMeasureStore.setState({ twoPoint: { phase: 'done', savedId: m.id } });
    await st().removeAll();
    expect(st().twoPoint).toBeNull();
  });
});

describe('Pinturas → Medições: "Apagar todas" as avulsas', () => {
  it('apaga as medições de pintura e as suas linhas e áreas no mapa; "Desfazer" repõe tudo', async () => {
    const area = await draw('area', TRI);
    const doc = (await docs())[0];
    // uma medição por quantidade (sem desenho no mapa) e uma fotografia ligada à área
    const first = doc.data.lines[0];
    await addLine(doc.id, { ...first, id: 'manual', measurementId: null });
    const photo = { id: 'foto', sha256: '', lineId: first.id, caption: '', by: '', at: '' };
    await measureDb.prodDocs.update(doc.id, { data: { ...(await measureDb.prodDocs.get(doc.id))!.data, photos: [photo] } });
    const before = await lines();

    const done = await clearLines(await rows());
    await st().load();
    expect(done.measurementIds).toEqual([area.id]);
    expect(done.lines).toHaveLength(2);
    expect(await lines()).toEqual([]);
    expect(st().list).toEqual([]);
    expect(drawn()).toBe(0);

    await undoClear(done);
    await st().load();
    expect((await lines()).map((l) => l.id).sort()).toEqual(before.map((l) => l.id).sort());
    expect((await docs())[0].data.photos).toEqual([photo]);
    expect(st().list.map((m) => m.id)).toEqual([area.id]);
    // desfazer duas vezes não repete nada
    await undoClear(done);
    expect(await lines()).toHaveLength(2);
  });

  it('não toca nas medições dos projetos nem nas folhas submetidas, nem no que está desenhado delas', async () => {
    await draw('area', TRI);
    await submit((await docs())[0].id);
    const inDraft = await draw('area', TRI);
    await useSyncStore.getState().setActive(obra);
    await st().load();
    await draw('area', TRI);

    const all = await rows('');
    expect(all).toHaveLength(3);
    expect(looseLines(all)).toHaveLength(1);
    const done = await clearLines(all);
    expect(done.measurementIds).toEqual([inDraft.id]);
    expect(await lines()).toHaveLength(2);
    expect((await measureDb.measurements.toArray()).filter((m) => !m.deletedAt)).toHaveLength(2);
  });

  it('uma medida que ainda está noutra medição (fora do filtro) continua no mapa', async () => {
    const m = await draw('area', TRI);
    const doc = (await docs())[0];
    await addLine(doc.id, { ...doc.data.lines[0], id: 'outra', type: doc.data.lines[0].type === 'spray' ? 'manual' : 'spray' });
    const done = await clearLines((await rows()).filter((r) => r.line.id === 'outra'));
    expect(done.measurementIds).toEqual([]);
    expect((await measureDb.measurements.get(m.id))!.deletedAt).toBeNull();
    expect(await lines()).toHaveLength(1);
  });

  it('tudo ou nada: se o mapa falhar, a folha fica como estava', async () => {
    await draw('area', TRI);
    const spy = vi.spyOn(measureDb.history, 'add').mockImplementation(() => Promise.reject(new Error('sem espaço')) as never);
    await expect(clearLines(await rows())).rejects.toThrow('sem espaço');
    spy.mockRestore();
    await st().load();
    expect(await lines()).toHaveLength(1);
    expect(st().list).toHaveLength(1);
  });
});

it('listas longas: só se desenha a primeira parte, e diz-se quantas faltam', () => {
  const all = Array.from({ length: 3000 }, (_, i) => i);
  expect(part(all, PART)).toEqual({ shown: all.slice(0, PART), left: 3000 - PART });
  expect(part(all.slice(0, PART), PART)).toEqual({ shown: all.slice(0, PART), left: 0 });
  expect(part(all, 5000).left).toBe(0);
});

it('folha nova sem medições: não há nada para apagar', async () => {
  await createDoc(LOCAL_PROJECT_ID, 'folha');
  expect(looseLines(await rows())).toEqual([]);
});
