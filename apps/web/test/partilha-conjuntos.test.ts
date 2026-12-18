/**
 * Partilha de conjuntos de PK por projeto: motor de sincronização real contra as migrações reais (PGlite).
 * Vários "aparelhos" em sequência no mesmo IndexedDB. Dados FICTÍCIOS.
 */
import './browser-env';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb } from '../src/features/measure/db';
import { createProject } from '../src/features/measure/projects';
import { pkDb, saveDataset, type PkDataset } from '../src/features/pk/db';
import { DATASET_BUCKET, clearShareNotices, datasetPath, decodeDataset, encodeDataset, shareDataset, shareNotices, unshareDataset } from '../src/features/sync/datasetShare';
import { RemoteError, type Remote } from '../src/features/sync/remote';
import { syncOnce } from '../src/features/sync/syncEngine';

const [A, B, C] = ['a1', 'b1', 'c1'].map((x) => `00000000-0000-4000-8000-0000000016${x}`);
let db: PGlite;
let project = '';
const blobs = new Map<string, Uint8Array>();

async function q<T>(uid: string, sql: string, p: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(sql, p)).rows[0]?.r as T;
}
const remote = (uid: string): Remote => ({
  push: (ops) => q(uid, 'select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)]),
  pull: (since, p = null) => q(uid, 'select rm.sync_pull($1, $2) r', [since, p]),
  myProjects: () => q(uid, 'select rm.my_projects() r'),
  datasets: {
    list: () => q(uid, 'select rm.my_shared_datasets() r'),
    share: (p, d, m) => q(uid, 'select rm.share_dataset($1, $2, $3::jsonb) r', [p, d, JSON.stringify(m)]),
    unshare: (p, d) => q(uid, 'select rm.unshare_dataset($1, $2) r', [p, d]),
  },
  files: {
    async put(b, path, bytes) {
      await q(uid, 'insert into storage.objects (bucket_id, name, owner) values ($1, $2, auth.uid()) on conflict (bucket_id, name) do update set updated_at = now()', [b, path]);
      blobs.set(`${b}/${path}`, bytes);
    },
    async get(b, path) {
      if (!(await q<number>(uid, 'select 1 r from storage.objects where bucket_id = $1 and name = $2', [b, path]))) throw new Error('Object not found');
      return blobs.get(`${b}/${path}`)!;
    },
    async list() {
      return [];
    },
    async remove(b, path) {
      if (!(await q<number>(uid, 'delete from storage.objects where bucket_id = $1 and name = $2 returning 1 r', [b, path]))) throw new Error('Object not found');
      blobs.delete(`${b}/${path}`);
    },
  },
});

const dataset = (o: Partial<PkDataset> = {}): PkDataset => ({
  id: crypto.randomUUID(), name: 'Concessão (ensaio)', classification: 'nao-oficial', entity: 'E', reference: '', notes: '', fileName: 'a.geojson', importedAt: '2026-12-18T10:00:00Z', markerCount: 1, axisCount: 1, enabled: true, preferred: true, license: 'Reservada', fileHash: 'h1', ...o,
});
async function importHere(o: Partial<PkDataset> = {}) {
  const d = dataset(o);
  await saveDataset(d, [{ road: 'A9', pk: 10000, lon: -8.5, lat: 40 }], [{ road: 'A9', pkStart: 10000, pkEnd: 11000, coords: [[-8.5, 40], [-8.5, 40.009]], calib: [[0, 10000], [1, 11000]], section: 'S1' }], new File(['original'], 'a.geojson'));
  return d;
}
/** Outro aparelho: sem dados de PK. */
async function device() {
  await Promise.all([pkDb.datasets.clear(), pkDb.markers.clear(), pkDb.axes.clear(), pkDb.files.clear()]);
  clearShareNotices();
}

beforeAll(async () => {
  db = await createDb();
  for (const [u, n] of [[A, 'ana'], [B, 'bruno'], [C, 'carla']]) await createUser(db, u, n, `${n}@teste.invalid`);
  await measureDb.open();
  const p = await createProject('Projeto (ensaio)');
  await syncOnce(remote(A), A);
  project = (await measureDb.projects.get(p.id))!.remoteId!;
  await q(A, 'select rm.add_member($1, $2, $3) r', [project, 'bruno@teste.invalid', 'leitor']);
}, 120000);
beforeEach(device);

describe('partilha de conjuntos de PK', () => {
  it('importar não partilha nada; partilhar leva eixos, marcos e origem, mas não o ficheiro original', async () => {
    const d = await importHere();
    await syncOnce(remote(A), A);
    expect(blobs.size).toBe(0);
    await shareDataset(remote(A), d.id, project);
    await shareDataset(remote(A), d.id, project); // repetir não faz nada
    const mine = await syncOnce(remote(A), A);
    expect(mine.datasets).toMatchObject({ received: 0, changed: true });
    expect(await pkDb.datasets.get(d.id)).toMatchObject({ enabled: true, preferred: true, shares: [{ project, projectName: 'Projeto (ensaio)', mine: true, canRemove: true }] });

    await device(); // Bruno, leitor
    const r = await syncOnce(remote(B), B);
    expect(r.datasets).toMatchObject({ received: 1, failed: 0 });
    expect(await pkDb.datasets.get(d.id)).toMatchObject({ received: true, enabled: true, preferred: false, license: 'Reservada', shares: [{ by: 'ana', mine: false, canRemove: false }] });
    expect(await pkDb.axes.toArray()).toMatchObject([{ datasetId: d.id, section: 'S1', calib: [[0, 10000], [1, 11000]] }]);
    expect(await pkDb.markers.count()).toBe(1);
    expect(await pkDb.files.count()).toBe(0);
    expect((await syncOnce(remote(B), B)).datasets).toMatchObject({ received: 0, changed: false });
    await expect(shareDataset(remote(B), d.id, project)).rejects.toThrow('Só quem importou');

    await device(); // Carla não é membro
    expect((await syncOnce(remote(C), C)).datasets.received).toBe(0);
  });

  it('deixar de partilhar: apaga do servidor, retira a cópia do colega com aviso e mantém o original de quem importou', async () => {
    const d = await importHere({ name: 'Outro' });
    await shareDataset(remote(A), d.id, project);
    await syncOnce(remote(A), A);
    expect(await unshareDataset(remote(A), d.id, project)).toBeNull();
    expect(blobs.has(`${DATASET_BUCKET}/${datasetPath(project, d.id)}`)).toBe(false);
    await syncOnce(remote(A), A);
    expect(await pkDb.datasets.get(d.id)).toMatchObject({ shares: [] });
    expect(await pkDb.files.count()).toBe(1);

    await pkDb.datasets.update(d.id, { received: true }); // aparelho do colega, com a cópia
    const r = await syncOnce(remote(B), B);
    expect(r.datasets.removed).toEqual(['Outro']);
    expect(await pkDb.datasets.get(d.id)).toBeUndefined();
    expect(await pkDb.axes.where('datasetId').equals(d.id).count()).toBe(0);
    expect(shareNotices()).toEqual(['Outro']);
  });

  it('sem rede ou sem a migração 0014, nada é retirado', async () => {
    const d = await importHere({ received: true });
    const bad = (e: Error): Remote => ({ ...remote(B), datasets: { ...remote(B).datasets!, list: () => Promise.reject(e) } });
    await expect(syncOnce(bad(new Error('Sem rede')), B)).rejects.toThrow('Sem rede');
    expect((await syncOnce(bad(new RemoteError('x', 404, 'PGRST202')), B)).datasets.unavailable).toBe(true);
    expect(await pkDb.datasets.get(d.id)).toBeTruthy();
    await pkDb.datasets.update(d.id, { received: false });
    await expect(shareDataset(bad(new RemoteError('x', 404, 'PGRST202')), d.id, project)).rejects.toThrow('falta a migração 0014');
  });

  it('o mesmo ficheiro já importado pelo colega: a cópia recebida fica desligada', async () => {
    const d = await importHere({ fileHash: 'igual' });
    await shareDataset(remote(A), d.id, project);
    await device();
    const own = await importHere({ fileHash: 'igual' });
    await syncOnce(remote(B), B);
    expect((await pkDb.datasets.get(d.id))?.enabled).toBe(false);
    expect((await pkDb.datasets.get(own.id))?.enabled).toBe(true);
  });

  it('ficheiro estragado ou trocado é recusado e não impede a sincronização', async () => {
    const d = await importHere();
    const bytes = await encodeDataset(d.id);
    await expect(decodeDataset(bytes, 'outro-id')).rejects.toThrow('não é um conjunto');
    await pkDb.axes.toCollection().modify({ coords: [[999, 40], [1, 2]] });
    await expect(decodeDataset(await encodeDataset(d.id), d.id)).rejects.toThrow('dados inválidos');
    await shareDataset(remote(A), d.id, project);
    await device();
    const r = await syncOnce(remote(B), B);
    expect(r.datasets.failed).toBe(1);
    expect(r.datasets.error).toMatch(/dados inválidos/);
    expect(await pkDb.datasets.get(d.id)).toBeUndefined();
  });

  it('quem é retirado do projeto perde a cópia na sincronização seguinte', async () => {
    await syncOnce(remote(B), B);
    expect(await pkDb.datasets.count()).toBeGreaterThan(0);
    await q(A, 'select rm.remove_member($1, $2) r', [project, B]);
    await syncOnce(remote(B), B);
    expect(await pkDb.datasets.count()).toBe(0);
  });
});
