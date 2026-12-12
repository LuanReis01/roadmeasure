/**
 * Migração 0004 (partilha de projetos) contra as migrações reais em PGlite.
 * Utilizadores e projetos FICTÍCIOS.
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { asAnon, asUser, createDb, createUser } from './pg';

const A = '00000000-0000-4000-8000-0000000004a0'; // dono
const B = '00000000-0000-4000-8000-0000000004b0';
const C = '00000000-0000-4000-8000-0000000004c0';
const P = randomUUID();
let db: PGlite;

async function call<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  const r = await db.query<{ r: T }>(sql, params);
  return r.rows[0]?.r as T;
}
async function fails(uid: string, sql: string, params: unknown[] = []): Promise<{ code?: string; message: string }> {
  await asUser(db, uid);
  try {
    await db.query(sql, params);
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error('devia ter falhado');
}
const push = (uid: string, ops: unknown[]) => call<{ status: string; code?: string }[]>(uid, 'select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)]);

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Dono A (teste)', 'dono.a@teste.invalid');
  await createUser(db, B, 'Colega B (teste)', 'Colega.B@teste.invalid');
  await createUser(db, C, 'Colega C (teste)', 'colega.c@teste.invalid');
  const [r] = await push(A, [{ op_id: randomUUID(), entity: 'project', id: P, base_rev: null, data: { name: 'Projeto partilhado (teste)', deviceId: 'd' } }]);
  expect(r.status).toBe('aplicada');
}, 120000);

describe('partilha de projetos (0004)', () => {
  it('o dono adiciona uma conta existente pelo email (sem distinguir maiúsculas)', async () => {
    const r = await call<{ role: string; changed: boolean }>(A, 'select rm.add_member($1, $2, $3) r', [P, '  colega.b@TESTE.invalid ', 'editor']);
    expect(r).toMatchObject({ role: 'editor', changed: true });
    const mine = await call<{ id: string; role: string; name: string }[]>(B, 'select rm.my_projects() r');
    expect(mine).toEqual([expect.objectContaining({ id: P, role: 'editor', name: 'Projeto partilhado (teste)' })]);
    const members = await call<{ name: string; role: string; email: string }[]>(B, 'select rm.project_members_list($1) r', [P]);
    expect(members.map((m) => [m.name, m.role])).toEqual([['Dono A (teste)', 'dono'], ['Colega B (teste)', 'editor']]);
  });

  it('email sem conta: erro claro, nenhuma conta é criada', async () => {
    const e = await fails(A, 'select rm.add_member($1, $2, $3)', [P, 'ninguem@teste.invalid', 'leitor']);
    expect(e.message).toMatch(/Não existe nenhuma conta/);
    expect(e.code).toBe('RM404');
  });

  it('só o dono gere membros; não é possível dar o papel de dono', async () => {
    expect((await fails(B, 'select rm.add_member($1, $2, $3)', [P, 'colega.c@teste.invalid', 'editor'])).code).toBe('42501');
    expect((await fails(C, 'select rm.project_members_list($1)', [P])).code).toBe('42501');
    expect((await fails(A, 'select rm.add_member($1, $2, $3)', [P, 'colega.c@teste.invalid', 'dono'])).code).toBe('RM400');
    expect((await fails(A, 'select rm.remove_member($1, $2)', [P, A])).code).toBe('RM400');
    await asAnon(db);
    await expect(db.query('select rm.my_projects()')).rejects.toThrow();
  });

  it('leitor lê mas não escreve; o novo membro recebe todo o projeto', async () => {
    const M = randomUUID();
    const [m] = await push(A, [{ op_id: randomUUID(), entity: 'measurement', id: M, base_rev: null, data: { projectId: P, kind: 'distancia', name: 'D1', origin: 'desenho', coords: [[-8.6, 41.15], [-8.59, 41.15]], calc: { length_m: 840, quantity: 840, unit: 'm' }, deviceId: 'd' } }]);
    expect(m.status).toBe('aplicada');
    await call(A, 'select rm.add_member($1, $2, $3) r', [P, 'colega.c@teste.invalid', 'leitor']);
    const full = await call<{ changes: { entity: string; id: string }[] }>(C, `select rm.sync_pull('0', $1) r`, [P]);
    expect(full.changes.map((c) => c.id)).toEqual(expect.arrayContaining([P, M]));
    const [w] = await push(C, [{ op_id: randomUUID(), entity: 'measurement', id: M, base_rev: 1, data: { projectId: P, kind: 'distancia', name: 'D1 (C)', origin: 'desenho', coords: [[-8.6, 41.15], [-8.59, 41.15]], calc: {}, deviceId: 'c' } }]);
    expect(w).toMatchObject({ status: 'recusada', code: '42501' });
  });

  it('mudar o papel e remover ficam no histórico; os dados do membro removido ficam', async () => {
    expect(await call(A, 'select rm.set_member_role($1, $2, $3) r', [P, C, 'editor'])).toMatchObject({ previous: 'leitor', changed: true });
    const M2 = randomUUID();
    const [m] = await push(C, [{ op_id: randomUUID(), entity: 'measurement', id: M2, base_rev: null, data: { projectId: P, kind: 'distancia', name: 'D2 (C)', origin: 'desenho', coords: [[-8.6, 41.15], [-8.59, 41.15]], calc: {}, deviceId: 'c' } }]);
    expect(m.status).toBe('aplicada');
    await call(A, 'select rm.remove_member($1, $2) r', [P, C]);
    expect(await call<unknown[]>(C, 'select rm.my_projects() r')).toEqual([]);
    const still = await call<number>(A, 'select count(*)::int r from rm.measurements where id = $1', [M2]);
    expect(still).toBe(1);
    const h = await call<{ action: string }[]>(A, `select jsonb_agg(jsonb_build_object('action', action) order by id) r from rm.history where entity = 'project' and entity_id = $1`, [P]);
    expect(h.map((x) => x.action)).toEqual(['criada', 'membro-adicionado', 'membro-adicionado', 'membro-alterado', 'membro-removido']);
  });
});
