/**
 * O administrador tem acesso a todas as obras, mas o telemóvel dele só descarrega fotografias e percursos
 * GPS das que abrir (sync/fileOrder.ts); o projeto aberto vem sempre primeiro. Migrações reais (PGlite), dados FICTÍCIOS.
 */
import './browser-env';
import Dexie from 'dexie';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb, type LocalProject } from '../src/features/measure/db';
import { createMeasurement } from '../src/features/measure/measureRepo';
import { createProject, setActiveProjectId } from '../src/features/measure/projects';
import { addPhoto, type Reducer } from '../src/features/photos/photoRepo';
import { usePhotoStore } from '../src/features/photos/photoStore';
import { setUserName } from '../src/features/pk/identity';
import { fileOrder } from '../src/features/sync/fileOrder';
import type { FileStore, Remote } from '../src/features/sync/remote';
import { useSyncStore } from '../src/features/sync/syncStore';
import { syncOnce } from '../src/features/sync/syncEngine';

const [OBRA, CHEFIA] = ['a1', 'c1'].map((x) => `00000000-0000-4000-8000-0000000026${x}`);
let db: PGlite;
const blobs = new Map<string, Uint8Array>();
const gets: string[] = [];
const reduce: Reducer = async (bytes) => ({ bytes: bytes.slice(0, 8), width: 160, height: 120, srcWidth: 4000, srcHeight: 3000 });
const jpeg = (k: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, k, 2, 3, 0xff, 0xd9]);
async function q<T>(uid: string, sql: string, p: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(`select ${sql} r`, p)).rows[0].r;
}
const files = (uid: string): FileStore => ({
  async put(bucket, path, bytes) {
    await asUser(db, uid);
    await db.query('insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3) on conflict (bucket_id, name) do update set updated_at = now()', [bucket, path, uid]);
    blobs.set(`${bucket}/${path}`, bytes);
  },
  async get(bucket, path) {
    gets.push(path);
    return blobs.get(`${bucket}/${path}`)!;
  },
  async list(bucket, folder) {
    await asUser(db, uid);
    const r = await db.query<{ name: string; updated_at: string }>('select name, updated_at::text from storage.objects where bucket_id = $1 and name like $2 order by name', [bucket, `${folder}/%`]);
    return r.rows.map((o) => ({ name: o.name.slice(folder.length + 1), updatedAt: o.updated_at }));
  },
});
const remote = (uid: string): Remote => ({
  files: files(uid),
  push: (ops) => q(uid, 'rm.sync_push($1::jsonb)', [JSON.stringify(ops)]),
  pull: (since, project = null) => q(uid, 'rm.sync_pull($1, $2)', [since, project]),
  myProjects: () => q(uid, 'rm.my_projects()'),
  company: { me: () => q(uid, 'rm.my_company()'), people: () => q(uid, 'rm.company_people()'), setCargo: (u, c) => q(uid, 'rm.company_set_cargo($1::uuid, $2)', [u, c]) },
});
async function newDevice(name: string) {
  measureDb.close();
  await Dexie.delete('roadmeasure-measure');
  await measureDb.open();
  localStorage.clear();
  setUserName(name);
}
const sync = () => syncOnce(remote(CHEFIA), CHEFIA);
const at = async (name: string) => (await measureDb.projects.toArray()).find((p) => p.name === name)!;
const photosOf = async (name: string) => measureDb.photos.where('projectId').equals((await at(name)).id).count();

beforeAll(async () => {
  db = await createDb();
  await createUser(db, OBRA, 'Obra (teste)');
  await createUser(db, CHEFIA, 'Chefia (teste)');
  await newDevice('Obra (teste)');
  for (const [i, name] of ['Obra A', 'Obra B', 'Obra C'].entries()) {
    const p = await createProject(name);
    setActiveProjectId(p.id);
    for (let k = 0; k < 2; k++) await addPhoto({ projectId: p.id, bytes: jpeg(i * 10 + k), mime: 'image/jpeg', fileName: `${i}-${k}.jpg`, source: 'camara', reduce });
    await createMeasurement({ name: `Linha ${name}`, projectId: p.id, kind: 'linha', origin: 'desenho', coords: [[-9.1, 38.7], [-9.1, 38.701]], width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null } as never);
  }
  expect((await syncOnce(remote(OBRA), OBRA)).photosUploaded).toBe(6);
  await asAdmin(db);
  await db.query('select rm.set_admin($1)', [`${CHEFIA}@teste.invalid`]);
  await newDevice('Chefia (teste)');
}, 120000);

describe('ficheiros grandes no aparelho do administrador', () => {
  it('recebe todas as obras com as medições, mas nenhuma fotografia das que não abriu', async () => {
    const r = await sync();
    expect(r).toMatchObject({ photosReceived: 0, photosReceiveLeft: 0, filesLater: 3 });
    expect(await measureDb.measurements.count()).toBe(3);
    expect(gets).toEqual([]);
  });

  it('ao abrir uma obra, chegam as fotografias dela e só dela', async () => {
    await useSyncStore.getState().setActive((await at('Obra B')).id);
    expect(await sync()).toMatchObject({ photosReceived: 2, filesLater: 2 });
    expect([await photosOf('Obra A'), await photosOf('Obra B'), await photosOf('Obra C')]).toEqual([0, 2, 0]);
    await usePhotoStore.getState().load();
    expect(usePhotoStore.getState().list).toHaveLength(2);
  });

  it('a obra já aberta continua a receber depois de se passar para outra, e a aberta vem primeiro', async () => {
    await useSyncStore.getState().setActive((await at('Obra C')).id);
    const { now, later } = fileOrder(await measureDb.projects.toArray());
    expect(now.map((p) => p.name)).toEqual(['Obra C', 'Obra B']);
    expect(later.map((p) => p.name)).toEqual(['Obra A']);
    expect(await sync()).toMatchObject({ photosReceived: 2, filesLater: 1 });
  });
});

describe('ordem dos ficheiros nos outros cargos', () => {
  const p = (id: string, x: Partial<LocalProject> = {}): LocalProject => ({ id, name: id, createdAt: '', remoteId: id, role: 'editor', own: false, ...x });
  const names = (l: LocalProject[]) => l.map((x) => x.id).join('');
  const list = [p('a'), p('b'), p('c', { own: true }), p('d', { deletedAt: 'x' }), p('e', { revoked: true }), p('f', { remoteId: null })];
  it('coordenador, utilizador e contas sem cargo recebem tudo, com o projeto aberto primeiro', () => {
    for (const c of ['coordenador', 'utilizador', null] as const) {
      const o = fileOrder(list, 'b', c);
      expect([names(o.now), names(o.later)]).toEqual(['bac', '']);
    }
  });
  it('administrador: as que criou e a que está aberta chegam sempre', () => {
    const o = fileOrder(list, 'b', 'administrador');
    expect([names(o.now), names(o.later)]).toEqual(['bc', 'a']);
  });
});
