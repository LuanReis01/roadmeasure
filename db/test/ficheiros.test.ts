/**
 * Migração 0005 (ficheiros das posições GPS): políticas do contentor "gps-percursos" em
 * storage.objects, como a API de ficheiros do Supabase as aplica (com o papel do utilizador).
 * Utilizadores e projetos FICTÍCIOS.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, asAnon, asUser, createDb, createUser } from './pg';

const A = '00000000-0000-4000-8000-0000000005a0'; // dono
const B = '00000000-0000-4000-8000-0000000005b0'; // leitor
const C = '00000000-0000-4000-8000-0000000005c0'; // fora do projeto
const P = randomUUID();
let db: PGlite;

async function put(uid: string, name: string, bucket = 'gps-percursos') {
  await asUser(db, uid);
  await db.query(
    `insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)
     on conflict (bucket_id, name) do update set updated_at = now()`,
    [bucket, name, uid],
  );
}
async function visible(uid: string) {
  await asUser(db, uid);
  return (await db.query<{ name: string }>(`select name from storage.objects where bucket_id = 'gps-percursos' order by name`)).rows.map((r) => r.name);
}

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Dono A (teste)', 'a5@teste.invalid');
  await createUser(db, B, 'Leitor B (teste)', 'b5@teste.invalid');
  await createUser(db, C, 'Fora C (teste)', 'c5@teste.invalid');
  await asUser(db, A);
  await db.query('select rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id: P, base_rev: null, data: { name: 'Projeto ficheiros (teste)', deviceId: 'd' } }])]);
  await db.query('select rm.add_member($1, $2, $3)', [P, 'b5@teste.invalid', 'leitor']);
}, 120000);

describe('ficheiros das posições GPS (0005)', () => {
  it('o contentor é privado, limitado a 10 MB e a JSON comprimido', async () => {
    await asAdmin(db);
    const r = await db.query<{ public: boolean; file_size_limit: string; allowed_mime_types: string[] }>(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'gps-percursos'`);
    expect(r.rows[0]).toMatchObject({ public: false, allowed_mime_types: ['application/gzip'] });
    expect(Number(r.rows[0].file_size_limit)).toBe(10 * 1024 * 1024);
  });

  it('o dono grava e substitui; membros leem; quem está fora não vê nada', async () => {
    const name = `${P}/${randomUUID()}.json.gz`;
    await put(A, name);
    await put(A, name); // substituir (upsert)
    expect(await visible(A)).toEqual([name]);
    expect(await visible(B)).toEqual([name]);
    expect(await visible(C)).toEqual([]);
    await asAnon(db);
    await expect(db.query(`select * from storage.objects`)).rejects.toThrow();
  });

  it('leitor e quem está fora não gravam; caminhos inválidos e outros contentores recusados', async () => {
    await expect(put(B, `${P}/${randomUUID()}.json.gz`)).rejects.toThrow(/row-level security/);
    await expect(put(C, `${P}/${randomUUID()}.json.gz`)).rejects.toThrow(/row-level security/);
    await expect(put(A, `${P}/foto.jpg`)).rejects.toThrow(/row-level security/);
    await expect(put(A, `nao-e-projeto/${randomUUID()}.json.gz`)).rejects.toThrow(/row-level security/);
    await expect(put(A, `${P}/${randomUUID()}.json.gz`, 'outro')).rejects.toThrow();
  });

  it('ninguém apaga ficheiros pela API', async () => {
    await asUser(db, A);
    const r = await db.query(`delete from storage.objects where bucket_id = 'gps-percursos'`);
    expect(r.affectedRows).toBe(0);
    expect((await visible(A)).length).toBe(1);
  });
});
