/** Migração 0022 (lista de preços e auto de medições): quem recebe os preços e o que nunca se perde. Dados FICTÍCIOS. */
import { createHash, randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ServerFile, ServerProjDoc } from '../../apps/web/src/features/documentos/types';
import { applyMigration, asAdmin, asAnon, asUser, createDb, createUser } from './pg';

const id = (n: string) => `00000000-0000-4000-8000-0000000022${n}`;
const [DONO, ADMIN, CHEFE, LEITOR_ADMIN, FORA] = ['a0', 'b0', 'c0', 'd0', 'f9'].map(id);
let db: PGlite;
let proj = '';

async function call<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(`select ${sql} r`, params)).rows[0]?.r as T;
}
const err = (p: Promise<unknown>) => p.then(() => Promise.reject(new Error('devia ter falhado')), (e: Error) => e.message);
const lpu = (price: number) => ({ v: 1, file: { hash: '', name: 'lpu.xlsx', mime: '', size: 1 }, items: [{ id: 'a1', kind: 'artigo', code: '1.1', text: 'Linha', unit: 'ml', qty: 10, price }], links: {}, ignored: [], entries: [] });
type Saved = { status: string; duplicada?: boolean; doc: ServerProjDoc };
const save = (uid: string, data: object, base: number | null, o: { op?: string; deletedAt?: string; project?: string; kind?: string } = {}) =>
  call<Saved>(uid, 'rm.project_doc_save($1::jsonb, $2, $3)', [JSON.stringify({ projectId: o.project ?? proj, key: 'lpu', kind: o.kind ?? 'lpu', data, deletedAt: o.deletedAt ?? null }), base, o.op ?? randomUUID()]);
const pull = (uid: string, have: object = {}) => call<{ projects: string[]; docs: ServerProjDoc[] }>(uid, 'rm.project_docs_pull($1::jsonb)', [JSON.stringify(have)]);
const bytes = Buffer.from('ficheiro fictício');
const hash = createHash('sha256').update(bytes).digest('hex');

beforeAll(async () => {
  db = await createDb('0021');
  for (const [u, n] of [[DONO, 'Dono'], [ADMIN, 'Administrativa'], [CHEFE, 'Chefe'], [LEITOR_ADMIN, 'Consulta'], [FORA, 'De fora']]) await createUser(db, u, n);
  proj = randomUUID();
  await call(DONO, 'rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id: proj, base_rev: null, data: { name: 'Empreitada fictícia' } }])]);
  for (const [u, role] of [[ADMIN, 'editor'], [CHEFE, 'editor'], [LEITOR_ADMIN, 'leitor']]) await call(DONO, 'rm.add_member($1, $2, $3)', [proj, `${u}@teste.invalid`, role]);
  for (const [u, f] of [[ADMIN, 'administrativo'], [CHEFE, 'chefe_equipa'], [LEITOR_ADMIN, 'administrativo']]) await call(DONO, 'rm.prod_set_functions($1, $2, $3)', [proj, u, [f]]);
  await applyMigration(db, '0022_documentos.sql');
  await applyMigration(db, '0022_documentos.sql'); // pode repetir-se
}, 120000);

describe('0022: preços só para o dono e a gestão', () => {
  it('o dono guarda; a gestão recebe; os outros membros nem sabem que existe', async () => {
    const r = await save(DONO, lpu(0.45), null);
    expect(r).toMatchObject({ status: 'aplicada', doc: { rev: 1, key: 'lpu', createdBy: 'Dono' } });
    for (const u of [DONO, ADMIN, LEITOR_ADMIN]) expect(await pull(u)).toMatchObject({ projects: [proj], docs: [{ rev: 1, data: { items: [{ price: 0.45 }] } }] });
    for (const u of [CHEFE, FORA]) expect(await pull(u)).toEqual({ projects: [], docs: [] });
    // quem já tem esta revisão não a volta a receber
    expect((await pull(ADMIN, { [`${proj}|lpu`]: 1 })).docs).toEqual([]);
  });

  it('quem não vê os preços também não os grava, e quem só consulta não altera', async () => {
    expect(await err(save(CHEFE, lpu(1), 1))).toMatch(/dono e pela gestão/);
    expect(await err(save(FORA, lpu(1), 1))).toMatch(/dono e pela gestão/);
    expect(await err(save(LEITOR_ADMIN, lpu(1), 1))).toMatch(/leitura/);
    // o motivo da recusa não revela nada do documento
    expect(await err(save(CHEFE, lpu(1), null))).not.toMatch(/0\.45|Linha/);
  });

  it('as tabelas e as funções internas estão fechadas', async () => {
    for (const u of [DONO, CHEFE]) {
      await asUser(db, u);
      for (const t of ['project_docs', 'project_doc_revisions', 'project_files']) await expect(db.query(`select * from rm.${t}`), t).rejects.toThrow(/permission denied/);
      await expect(db.query('select rm.sees_prices($1, $2)', [proj, u])).rejects.toThrow(/permission denied/);
      await expect(db.query('select rm.project_doc_json(null)')).rejects.toThrow(/permission denied/);
    }
    await asAnon(db);
    await expect(db.query(`select rm.project_docs_pull('{}')`)).rejects.toThrow(/permission denied/);
  });

  it('tirar a função tira logo os preços', async () => {
    await call(DONO, 'rm.prod_set_functions($1, $2, $3)', [proj, ADMIN, ['encarregado']]);
    expect(await pull(ADMIN)).toEqual({ projects: [], docs: [] });
    expect(await err(call(ADMIN, 'rm.project_file_get($1, $2)', [proj, hash]))).toMatch(/dono e pela gestão/);
    await call(DONO, 'rm.prod_set_functions($1, $2, $3)', [proj, ADMIN, ['administrativo']]);
    expect((await pull(ADMIN)).docs).toHaveLength(1);
  });

  it('o histórico geral do projeto, que todos os membros leem, não leva preços', async () => {
    const r = await call<{ changes: unknown[] }>(CHEFE, 'rm.sync_pull($1, $2)', ['0', proj]);
    expect(JSON.stringify(r)).not.toMatch(/0\.45|lpu/);
  });
});

describe('0022: nada se sobrepõe nem se perde', () => {
  it('duas pessoas ao mesmo tempo: a segunda recebe a versão da primeira', async () => {
    const op = randomUUID();
    expect(await save(ADMIN, lpu(0.5), 1, { op })).toMatchObject({ status: 'aplicada', doc: { rev: 2, op, updatedBy: 'Administrativa' } });
    expect(await save(DONO, lpu(0.6), 1)).toMatchObject({ status: 'conflito', doc: { rev: 2, data: { items: [{ price: 0.5 }] } } });
    // repetir o envio sem resposta não cria outra revisão
    expect(await save(ADMIN, lpu(0.5), 1, { op })).toMatchObject({ status: 'aplicada', duplicada: true, doc: { rev: 2 } });
    // criar outra vez (outro aparelho, sem rede) também é conflito, nunca uma segunda lista
    expect((await save(DONO, lpu(0.7), null)).status).toBe('conflito');
  });

  it('retirar e repor são revisões; o histórico não se altera', async () => {
    expect(await save(DONO, lpu(0.5), 2, { deletedAt: '2026-12-20T10:00:00Z' })).toMatchObject({ doc: { rev: 3 } });
    expect((await pull(ADMIN)).docs[0].deletedAt).toBeTruthy();
    expect((await save(DONO, lpu(0.5), 3)).doc.deletedAt).toBeNull();
    await asAdmin(db);
    expect((await db.query<{ rev: number }>('select rev from rm.project_doc_revisions where project_id = $1 order by rev', [proj])).rows.map((r) => r.rev)).toEqual([1, 2, 3, 4]);
    await expect(db.query('delete from rm.project_doc_revisions')).rejects.toThrow(/não se altera/);
  });

  it('recusa listas inválidas e documentos que não existem', async () => {
    expect(await err(save(DONO, { items: [] }, 4))).toMatch(/não é válida/);
    expect(await err(save(DONO, lpu(1), 4, { kind: 'outro' }))).toMatch(/outro tipo/);
    const other = randomUUID();
    await call(DONO, 'rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id: other, base_rev: null, data: { name: 'Outra' } }])]);
    expect(await err(save(DONO, lpu(1), 3, { project: other }))).toMatch(/não existe/);
  });

  it('o ficheiro original chega inteiro e só à gestão', async () => {
    const put = (uid: string, h = hash) => call(uid, 'rm.project_file_put($1,$2,$3,$4,$5)', [proj, h, 'lpu.xlsx', 'x', bytes.toString('base64')]);
    expect(await put(ADMIN)).toBe(hash);
    expect(await put(DONO)).toBe(hash); // repetir não duplica
    expect(await err(put(DONO, '0'.repeat(64)))).toMatch(/incompleto/);
    expect(await err(put(CHEFE))).toMatch(/dono e pela gestão/);
    const f = await call<ServerFile>(LEITOR_ADMIN, 'rm.project_file_get($1, $2)', [proj, hash]);
    expect(Buffer.from(f.data, 'base64').equals(bytes)).toBe(true);
    expect(f).toMatchObject({ name: 'lpu.xlsx', size: bytes.length });
    expect(await err(call(CHEFE, 'rm.project_file_get($1, $2)', [proj, hash]))).toMatch(/dono e pela gestão/);
  });
});
