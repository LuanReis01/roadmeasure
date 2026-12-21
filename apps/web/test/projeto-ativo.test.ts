/**
 * Pedido do utilizador (2026-12-21):
 * 1) as medições avulsas (sem projeto, no "Projeto local") apagam-se com um só toque;
 * 2) as medições e os desenhos ficam só no seu projeto: ao trocar de projeto aparecem os do escolhido.
 */
import './browser-env';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LonLat } from '@roadmeasure/geo';
import { LOCAL_PROJECT_ID, measureDb } from '../src/features/measure/db';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { createMeasurement } from '../src/features/measure/measureRepo';
import { createProject } from '../src/features/measure/projects';
import { useSyncStore } from '../src/features/sync/syncStore';

vi.mock('../src/features/sync/remote', async (orig) => ({ ...(await orig<object>()), remoteConfig: () => null }));

const ms = () => useMeasureStore.getState();
const line = (name: string, projectId?: string) =>
  createMeasurement({
    name,
    kind: 'linha',
    origin: 'desenho',
    coords: [[-8.2, 39.48], [-8.199, 39.481]],
    width: null,
    multiplier: 1,
    notes: '',
    road: null,
    pkStart: null,
    pkEnd: null,
    pkQuality: null,
    pkSource: null,
    gpsAccuracy: null,
    ...(projectId ? { projectId } : {}),
  });

let obra = '';
beforeEach(async () => {
  ms().cancel();
  await Promise.all([measureDb.measurements.clear(), measureDb.history.clear(), measureDb.outbox.clear()]);
  if (!obra) obra = (await createProject('Obra (teste)')).id;
  await useSyncStore.getState().loadProjects();
  await useSyncStore.getState().setActive(LOCAL_PROJECT_ID);
});

describe('medições avulsas: apagar todas com um só toque', () => {
  it('apaga só as do Projeto local, de forma reversível; as dos projetos ficam', async () => {
    await line('Avulsa 1');
    await line('Avulsa 2');
    await line('Da obra', obra);
    await ms().load();
    expect(ms().list.map((m) => m.name).sort()).toEqual(['Avulsa 1', 'Avulsa 2']);

    const ids = await ms().removeAll();
    expect(ids).toHaveLength(2);
    expect(ms().list).toEqual([]);
    expect(ms().deleted.map((m) => m.name).sort()).toEqual(['Avulsa 1', 'Avulsa 2']); // ficam em "Apagadas"
    const all = await measureDb.measurements.toArray();
    expect(all.find((m) => m.name === 'Da obra')!.deletedAt).toBeNull();
    expect(all).toHaveLength(3); // nada é apagado de vez
    // fica no histórico e segue para a base central como as eliminações uma a uma
    expect((await measureDb.history.toArray()).filter((h) => h.action === 'apagada')).toHaveLength(2);
    expect(new Set((await measureDb.outbox.toArray()).filter((o) => ids.includes(o.entityId)).map((o) => o.entityId)).size).toBe(2);

    await ms().restoreMany(ids); // "Desfazer"
    expect(ms().list.map((m) => m.name).sort()).toEqual(['Avulsa 1', 'Avulsa 2']);
    expect((await measureDb.history.toArray()).filter((h) => h.action === 'reposta')).toHaveLength(2);
  });

  it('as já apagadas não contam; sem avulsas não faz nada', async () => {
    const a = await line('Avulsa');
    await ms().load();
    await ms().remove(a.id);
    expect(await ms().removeAll()).toEqual([]);
  });
});

describe('cada projeto mostra só as suas medições e desenhos', () => {
  it('ao trocar de projeto a lista passa a ser a do projeto escolhido', async () => {
    await line('Avulsa');
    await line('Da obra', obra);
    await ms().load();
    expect(ms().list.map((m) => m.name)).toEqual(['Avulsa']);
    await useSyncStore.getState().setActive(obra);
    expect(ms().list.map((m) => m.name)).toEqual(['Da obra']);
    await useSyncStore.getState().setActive(LOCAL_PROJECT_ID);
    expect(ms().list.map((m) => m.name)).toEqual(['Avulsa']);
  });

  it('um desenho por acabar não passa para o outro projeto (é cancelado, com aviso)', async () => {
    ms().startDraw('area');
    for (const c of [[-8.2, 39.48], [-8.199, 39.48], [-8.199, 39.481]] as LonLat[]) ms().addVertex(c);
    await useSyncStore.getState().setActive(obra);
    expect(ms().draft).toBeNull();
    expect(ms().notice).toMatch(/cancelada/);
    expect(await measureDb.measurements.count()).toBe(0); // nada foi guardado no projeto novo
  });

  it('voltar a escolher o mesmo projeto não cancela o desenho', async () => {
    ms().startDraw('linha');
    ms().addVertex([-8.2, 39.48]);
    await useSyncStore.getState().setActive(LOCAL_PROJECT_ID);
    expect(ms().draft?.coords).toHaveLength(1);
  });
});

describe('trocas rápidas de projeto', () => {
  it('a lista final é sempre a do último projeto escolhido', async () => {
    await line('Avulsa');
    await line('Da obra', obra);
    const s = useSyncStore.getState();
    await Promise.all([s.setActive(obra), s.setActive(LOCAL_PROJECT_ID), s.setActive(obra)]);
    expect(useSyncStore.getState().activeProject).toBe(obra);
    expect(ms().list.map((m) => m.name)).toEqual(['Da obra']);
  });
});
