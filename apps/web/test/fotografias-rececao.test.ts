/**
 * E7 — receber as fotografias dos colegas: PostgreSQL real (PGlite com as migrações, incluindo a
 * 0008 e as permissões do contentor). Dois "aparelhos" em sequência: A tira e envia; B (leitor do
 * levantamento) recebe só a cópia reduzida. Imagens e dados FICTÍCIOS.
 */
import './browser-env';
import Dexie from 'dexie';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb } from '../src/features/measure/db';
import { createProject } from '../src/features/measure/projects';
import { addPhoto, updatePhotoInfo, type Reducer } from '../src/features/photos/photoRepo';
import { PHOTO_RECEIVE_LIMIT, photoFromRemote } from '../src/features/photos/photoReceive';
import { setUserName } from '../src/features/pk/identity';
import type { FileStore, OpResult, PullResult, Remote, RemoteProject, ServerOp } from '../src/features/sync/remote';
import { syncOnce } from '../src/features/sync/syncEngine';

const A = '00000000-0000-4000-8000-0000000000a7';
const B = '00000000-0000-4000-8000-0000000000b7';
const C = '00000000-0000-4000-8000-0000000000c7';
let db: PGlite;
const blobs = new Map<string, Uint8Array>();
const jpeg = (k: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, k, 2, 3, 0xff, 0xd9]);
const reduce: Reducer = async (bytes) => ({ bytes: bytes.slice(0, 8), width: 160, height: 120, srcWidth: 4000, srcHeight: 3000 });

function files(uid: string): FileStore {
  return {
    async put(bucket, path, bytes) {
      await asUser(db, uid);
      await db.query(`insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3) on conflict (bucket_id, name) do update set updated_at = now() + interval '1 second'`, [bucket, path, uid]);
      blobs.set(`${bucket}/${path}`, bytes);
    },
    async get(bucket, path) {
      await asUser(db, uid);
      const r = await db.query(`select 1 from storage.objects where bucket_id = $1 and name = $2`, [bucket, path]);
      if (!r.rows.length) throw new Error('Object not found');
      return blobs.get(`${bucket}/${path}`)!;
    },
    async list(bucket, folder) {
      // as permissões de leitura do contentor (RLS da 0008) decidem o que aparece
      await asUser(db, uid);
      const r = await db.query<{ name: string; updated_at: string }>(`select name, updated_at::text from storage.objects where bucket_id = $1 and name like $2 order by name`, [bucket, `${folder}/%`]);
      return r.rows.map((o) => ({ name: o.name.slice(folder.length + 1), updatedAt: o.updated_at }));
    },
  };
}
function remote(uid: string): Remote {
  return {
    files: files(uid),
    async push(ops: ServerOp[]) {
      await asUser(db, uid);
      return (await db.query<{ r: OpResult[] }>('select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)])).rows[0].r;
    },
    async pull(since: string, project: string | null = null) {
      await asUser(db, uid);
      return (await db.query<{ r: PullResult }>('select rm.sync_pull($1, $2) r', [since, project])).rows[0].r;
    },
    async myProjects() {
      await asUser(db, uid);
      return (await db.query<{ r: RemoteProject[] }>('select rm.my_projects() r')).rows[0].r;
    },
  };
}
async function newDevice() {
  measureDb.close();
  await Dexie.delete('roadmeasure-measure');
  await measureDb.open();
  localStorage.clear();
}

let photoId = '';
let remoteProject = '';

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Técnico A (teste)', 'a.fotos@teste.invalid');
  await createUser(db, B, 'Leitor B (teste)', 'b.fotos@teste.invalid');
  await createUser(db, C, 'Fora C (teste)', 'c.fotos@teste.invalid');
  // aparelho de A: tira a fotografia e envia
  await newDevice();
  setUserName('Técnico A (teste)');
  const p = await createProject('Fotos partilhadas (teste)');
  photoId = (await addPhoto({ projectId: p.id, bytes: jpeg(1), mime: 'image/jpeg', fileName: 'sinal.jpg', source: 'camara', reduce })).id;
  await updatePhotoInfo(photoId, { note: 'Sinal torto' });
  expect((await syncOnce(remote(A), A)).photosUploaded).toBe(1);
  remoteProject = (await measureDb.projects.get(p.id))!.remoteId!;
  await asUser(db, A);
  await db.query(`select rm.add_member($1, 'b.fotos@teste.invalid', 'leitor')`, [remoteProject]);
}, 120000);

describe('E7: receber as fotografias dos colegas', () => {
  it('o leitor recebe só a cópia reduzida e os dados; nada é reenviado', async () => {
    await newDevice();
    setUserName('Leitor B (teste)');
    const r = await syncOnce(remote(B), B);
    expect(r).toMatchObject({ photosReceived: 1, photosReceiveFailed: 0, photosUploaded: 0 });
    const ph = (await measureDb.photos.get(photoId))!;
    expect(ph).toMatchObject({ received: true, note: 'Sinal torto', fileName: 'sinal.jpg', createdBy: 'Técnico A (teste)' });
    expect(ph.projectId).toBe((await measureDb.projects.toArray()).find((x) => x.remoteId === remoteProject)!.id);
    expect((await measureDb.photoFiles.get(`${photoId}:reduzida`))!.bytes).toEqual(jpeg(1).slice(0, 8));
    expect(await measureDb.photoFiles.get(`${photoId}:original`)).toBeUndefined(); // o original nunca sai do aparelho de A
    expect((await syncOnce(remote(B), B)).photosReceived).toBe(0); // nada de novo
  });

  it('alterações de quem tirou a fotografia chegam (nota, eliminação)', async () => {
    // A altera os dados (simulado diretamente no servidor: novo .json com data mais recente)
    const meta = JSON.parse(new TextDecoder().decode(blobs.get(`fotografias/${remoteProject}/${photoId}.json`)!));
    await files(A).put('fotografias', `${remoteProject}/${photoId}.json`, new TextEncoder().encode(JSON.stringify({ ...meta, note: 'Sinal endireitado', deletedAt: '2026-12-16T12:00:00Z', updatedAt: '2026-12-16T12:00:00Z' })), 'application/json');
    expect((await syncOnce(remote(B), B)).photosReceived).toBe(1);
    expect(await measureDb.photos.get(photoId)).toMatchObject({ note: 'Sinal endireitado', deletedAt: '2026-12-16T12:00:00Z', received: true });
  });

  it('quem não é membro não vê nada', async () => {
    await newDevice();
    const r = await syncOnce(remote(C), C);
    expect(r.photosReceived).toBe(0);
    expect(await measureDb.photos.count()).toBe(0);
  });
});

describe('E7: validação dos dados recebidos', () => {
  const ok = { id: '11111111-1111-4111-8111-111111111111', sha256: 'ab'.repeat(32), takenAt: '2026-12-16T10:00:00', fileName: 'x.jpg', position: { lon: -8.4, lat: 40.2, accuracy: 5, source: 'gps', at: 'x' } };
  it('aceita só fotografias válidas e com o id do ficheiro', () => {
    expect(photoFromRemote(ok, ok.id, 'local', null)).toMatchObject({ id: ok.id, projectId: 'local', received: true });
    expect(photoFromRemote(ok, '22222222-2222-4222-8222-222222222222', 'local', null)).toBeNull();
    expect(photoFromRemote({ ...ok, sha256: 'x' }, ok.id, 'local', null)).toBeNull();
    expect(photoFromRemote('lixo', ok.id, 'local', null)).toBeNull();
    // posição impossível: fica sem posição (nunca inventada)
    expect(photoFromRemote({ ...ok, position: { lon: 500, lat: 0 } }, ok.id, 'local', null)!.position).toBeNull();
    expect(PHOTO_RECEIVE_LIMIT).toBeGreaterThan(0);
  });
});
