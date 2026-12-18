/** Migração 0014 (partilha de conjuntos de PK por projeto) contra as migrações reais em PGlite. Dados FICTÍCIOS. */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asAdmin, asAnon, asUser, createDb, createUser } from './pg';

const id = (c: string) => `00000000-0000-4000-8000-0000000015${c}`;
const [OWNER, EDITOR, READER, OUT] = [id('a0'), id('b0'), id('c0'), id('d0')];
const FILE = '0014_partilha_conjuntos.sql';
let db: PGlite;
let P = '';

async function call<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(sql, params)).rows[0]?.r as T;
}
const fails = async (uid: string | null, sql: string, params: unknown[] = []) => {
  await (uid ? asUser(db, uid) : asAnon(db));
  return db.query(sql, params).then(() => Promise.reject(new Error(`devia ter falhado: ${sql}`)), (e: Error) => e.message);
};
const path = (d: string, p = P) => `${p}/${d}.json.gz`;
const PUT = "insert into storage.objects (bucket_id, name, owner) values ('conjuntos-pk', $1, auth.uid())";
const SHARE = 'select rm.share_dataset($1, $2, $3::jsonb) r';
const meta = JSON.stringify({ name: 'Ensaio' });
const list = (uid: string) => call<{ datasetId: string; mine: boolean; canRemove: boolean; sharedBy: string }[]>(uid, 'select rm.my_shared_datasets() r');
async function count(uid: string, verb: 'select' | 'update' | 'delete', name: string) {
  await asUser(db, uid);
  const w = "bucket_id = 'conjuntos-pk' and name = $1";
  const q = { select: `select 1 from storage.objects where ${w}`, update: `update storage.objects set updated_at = now() where ${w} returning 1`, delete: `delete from storage.objects where ${w} returning 1` }[verb];
  return (await db.query(q, [name])).rows.length;
}
async function shared(by = EDITOR) {
  const d = randomUUID();
  await call(by, PUT, [path(d)]);
  await call(by, SHARE, [P, d, meta]);
  return d;
}

beforeAll(async () => {
  db = await createDb('0011'); // sem a 0012 nem a 0013
  await applyMigration(db, FILE);
  await applyMigration(db, FILE); // pode repetir-se
  for (const [u, n] of [[OWNER, 'dono'], [EDITOR, 'editor'], [READER, 'leitor'], [OUT, 'fora']]) await createUser(db, u, `${n} (teste)`, `${n}@teste.invalid`);
  P = randomUUID();
  await call(OWNER, 'select rm.sync_push($1::jsonb) r', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id: P, base_rev: null, data: { name: 'P', deviceId: 'd' } }])]);
  await call(OWNER, 'select rm.add_member($1, $2, $3) r', [P, 'editor@teste.invalid', 'editor']);
  await call(OWNER, 'select rm.add_member($1, $2, $3) r', [P, 'leitor@teste.invalid', 'leitor']);
}, 120000);

describe('0014: partilha de conjuntos', () => {
  it('os membros veem e leem; quem está de fora não vê nada', async () => {
    const d = await shared();
    for (const u of [OWNER, EDITOR, READER]) {
      expect((await list(u)).some((x) => x.datasetId === d)).toBe(true);
      expect(await count(u, 'select', path(d))).toBe(1);
    }
    expect((await list(READER)).find((x) => x.datasetId === d)).toMatchObject({ mine: false, canRemove: false, sharedBy: 'editor (teste)' });
    expect(await list(OUT)).toEqual([]);
    expect(await count(OUT, 'select', path(d))).toBe(0);
  });

  it('leitor e pessoa de fora não partilham nem enviam ficheiros', async () => {
    for (const u of [READER, OUT]) {
      const d = randomUUID();
      expect(await fails(u, PUT, [path(d)])).toMatch(/row-level security/);
      expect(await fails(u, SHARE, [P, d, meta])).toMatch(/dono ou um editor/);
    }
    expect(await fails(EDITOR, PUT, ['qualquer/coisa.json.gz'])).toMatch(/row-level security/);
  });

  it('partilhado, o ficheiro não se substitui nem se apaga, nem pelo autor', async () => {
    const d = await shared();
    for (const u of [OWNER, EDITOR, READER]) for (const v of ['update', 'delete'] as const) expect(await count(u, v, path(d))).toBe(0);
  });

  it('antes de partilhar, os leitores não veem o ficheiro enviado', async () => {
    const d = randomUUID();
    await call(EDITOR, PUT, [path(d)]);
    expect(await count(READER, 'select', path(d))).toBe(0);
    expect(await count(EDITOR, 'update', path(d))).toBe(1); // repetir um envio interrompido
  });

  it('deixar de partilhar: o autor ou o dono; o acesso acaba logo e o ficheiro pode ser apagado', async () => {
    const d = await shared();
    expect(await fails(READER, 'select rm.unshare_dataset($1, $2)', [P, d])).toMatch(/Só quem partilhou/);
    await call(EDITOR, 'select rm.unshare_dataset($1, $2) r', [P, d]);
    expect((await list(READER)).some((x) => x.datasetId === d)).toBe(false);
    expect(await count(READER, 'select', path(d))).toBe(0);
    expect(await count(READER, 'delete', path(d))).toBe(0);
    expect(await count(EDITOR, 'delete', path(d))).toBe(1);
    // voltar a partilhar
    await call(EDITOR, PUT, [path(d)]);
    await call(EDITOR, SHARE, [P, d, meta]);
    expect(await count(READER, 'select', path(d))).toBe(1);
    await call(OWNER, 'select rm.unshare_dataset($1, $2) r', [P, d]);
    expect(await count(OWNER, 'delete', path(d))).toBe(1);
  });

  it('não se toma conta da partilha de outra pessoa', async () => {
    const d = await shared(OWNER);
    expect(await fails(EDITOR, SHARE, [P, d, meta])).toMatch(/outra pessoa/);
    expect(await fails(EDITOR, 'select rm.unshare_dataset($1, $2)', [P, d])).toMatch(/Só quem partilhou/);
  });

  it('quem sai do projeto perde o acesso; sem sessão não há nada; a tabela não se lê diretamente', async () => {
    const d = await shared();
    await call(OWNER, 'select rm.remove_member($1, $2) r', [P, READER]);
    expect(await list(READER)).toEqual([]);
    expect(await count(READER, 'select', path(d))).toBe(0);
    expect(await fails(READER, 'select * from rm.shared_datasets')).toMatch(/permission denied/);
    expect(await fails(null, 'select rm.my_shared_datasets()')).toMatch(/permission denied/);
    await asAdmin(db);
  });
});
