/** Migração 0013 (histórico das calibrações de PK) contra as migrações reais em PGlite. Dados FICTÍCIOS. */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asAdmin, asAnon, asUser, createDb, createUser } from './pg';

const A = '00000000-0000-4000-8000-0000000013a0';
const B = '00000000-0000-4000-8000-0000000013b0';
const FILE = '0013_calibracoes_pk.sql';
let db: PGlite;
let refId = '';

async function call<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(sql, params)).rows[0]?.r as T;
}
const fails = (sql: string, params: unknown[] = []) => db.query(sql, params).then(() => Promise.reject(new Error('devia ter falhado')), (e: Error) => e.message);
const rec = (o: Record<string, unknown> = {}) => ({ id: randomUUID(), refId, road: 'A9', kind: 'confirmacao', result: 'aplicada', pkConfirmed: 10500, pkBefore: 10450, at: '2026-12-18T10:00:00Z', lon: -8.5, lat: 40, syncedAt: null, ...o });
const push = (uid: string, items: object[]) => call<{ id: string; status: string; error?: string }[]>(uid, 'select rm.pk_calib_push($1::jsonb) r', [JSON.stringify(items)]);
const pull = (uid: string, since = 0, limit = 500) => call<{ cursor: number; items: Record<string, unknown>[] }>(uid, 'select rm.pk_calib_pull($1, $2) r', [since, limit]);

beforeAll(async () => {
  db = await createDb('0011'); // sem a 0012: a 0013 não depende dela
  await createUser(db, A, 'Técnico A (teste)');
  await createUser(db, B, 'Técnico B (teste)');
  refId = randomUUID();
  const now = '2026-12-18T10:00:00Z';
  const [r] = await call<{ status: string }[]>(A, 'select rm.sync_push($1::jsonb) r', [
    JSON.stringify([{ op_id: randomUUID(), entity: 'pk_ref', id: refId, base_rev: null, data: { road: 'A9', pk: 10500, lon: -8.5, lat: 40, coordSource: 'gps', observedIn: 'marco', classification: 'observado', user: 'A', notes: '', status: 'por-validar', observedAt: now, createdAt: now, updatedAt: now, deviceId: 'd' } }]),
  ]);
  expect(r.status).toBe('aplicada');
  await applyMigration(db, FILE);
  await applyMigration(db, FILE); // pode repetir-se
}, 120000);

describe('0013: histórico das calibrações', () => {
  it('acrescenta, não duplica ao repetir, e chega aos colegas por ordem', async () => {
    const [x, y] = [rec(), rec({ kind: 'reversao', result: 'revertida' })];
    expect((await push(A, [x, y])).map((r) => r.status)).toEqual(['aplicada', 'aplicada']);
    expect((await push(A, [x])).map((r) => r.status)).toEqual(['aplicada']);
    const p = await pull(B);
    expect(p.items.map((i) => i.id)).toEqual([x.id, y.id]);
    expect(p.items[0]).not.toHaveProperty('syncedAt');
    expect(p.items[0]).toMatchObject({ pkBefore: 10450, pkConfirmed: 10500 });
    expect(await pull(B, p.cursor)).toEqual({ cursor: p.cursor, items: [] });
    expect((await pull(B, 0, 1)).items).toHaveLength(1);
  });

  it('registo inválido é recusado com motivo, sem impedir os outros', async () => {
    const ok = rec();
    const r = await push(A, [rec({ kind: 'inventado' }), rec({ refId: randomUUID() }), rec({ pkConfirmed: 'abc' }), ok]);
    expect(r.map((x) => x.status)).toEqual(['recusada', 'recusada', 'recusada', 'aplicada']);
    expect(r[0].error).toBeTruthy();
  });

  it('um colega não ocupa nem altera o registo de outra pessoa', async () => {
    const x = rec();
    await push(A, [x]);
    expect((await push(B, [{ ...x, pkConfirmed: 99999 }]))[0].status).toBe('recusada');
    expect((await pull(A)).items.find((i) => i.id === x.id)).toMatchObject({ pkConfirmed: 10500 });
  });

  it('não se altera nem apaga, nem pela tabela; sem sessão não há acesso', async () => {
    await asUser(db, A);
    for (const q of ['select * from rm.pk_calibrations', 'delete from rm.pk_calibrations', "update rm.pk_calibrations set road_code = 'X'"]) expect(await fails(q)).toMatch(/permission denied/);
    await asAdmin(db);
    expect(await fails('delete from rm.pk_calibrations')).toMatch(/não se altera nem se apaga/);
    await asAnon(db);
    expect(await fails('select rm.pk_calib_pull(0)')).toMatch(/permission denied/);
    expect(await fails("select rm.pk_calib_push('[]')")).toMatch(/permission denied/);
  });
});
