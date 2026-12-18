/** Migração 0012 (notificações de partilha) contra as migrações reais em PGlite. Dados FICTÍCIOS. */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asAdmin, asAnon, asUser, createDb, createUser } from './pg';

const A = '00000000-0000-4000-8000-0000000012a0'; // dono
const B = '00000000-0000-4000-8000-0000000012b0';
const C = '00000000-0000-4000-8000-0000000012c0';
const FILE = '0012_notificacoes.sql';
let db: PGlite;

interface Notif { id: string; projectId: string | null; projectName: string | null; actorName: string | null; role: string | null; readAt: string | null }
async function call<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(sql, params)).rows[0]?.r as T;
}
async function fails(uid: string | null, sql: string, params: unknown[] = []): Promise<string> {
  await (uid ? asUser(db, uid) : asAnon(db));
  return db.query(sql, params).then(
    () => Promise.reject(new Error(`devia ter falhado: ${sql}`)),
    (e: Error) => e.message,
  );
}
async function admin<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  await asAdmin(db);
  return (await db.query<T>(sql, params)).rows;
}
const mine = (uid: string) => call<Notif[]>(uid, 'select rm.my_notifications() r');
async function project(name: string): Promise<string> {
  const id = randomUUID();
  const [r] = await call<{ status: string }[]>(A, 'select rm.sync_push($1::jsonb) r', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id, base_rev: null, data: { name, deviceId: 'd' } }])]);
  expect(r.status).toBe('aplicada');
  return id;
}
const add = (p: string, email: string, role = 'editor') => call(A, 'select rm.add_member($1, $2, $3) r', [p, email, role]);

beforeAll(async () => {
  db = await createDb('0011');
  await createUser(db, A, 'Dono A (teste)', 'dono.a@teste.invalid');
  await createUser(db, B, 'Colega B (teste)', 'colega.b@teste.invalid');
  await createUser(db, C, 'Colega C (teste)', 'colega.c@teste.invalid');
  await db.exec('create publication supabase_realtime'); // no Supabase já existe
}, 120000);

describe('0012: aplicação numa base em uso', () => {
  it('não altera partilhas existentes nem cria avisos antigos; pode repetir-se', async () => {
    const p = await project('Anterior à 0012');
    await add(p, 'colega.c@teste.invalid');
    const before = await admin('select * from rm.project_members order by 1, 2');
    await applyMigration(db, FILE);
    await applyMigration(db, FILE);
    expect(await admin('select * from rm.project_members order by 1, 2')).toEqual(before);
    expect(await mine(C)).toEqual([]);
    expect(await admin(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).toEqual([{ tablename: 'notifications' }]);
  });
});

describe('avisos de partilha', () => {
  it('quem é adicionado recebe o projeto e quem partilhou; quem partilha e terceiros não recebem nada', async () => {
    const p = await project('Levantamento EN 10');
    await add(p, 'colega.b@teste.invalid');
    expect(await mine(B)).toEqual([expect.objectContaining({ kind: 'projeto-partilhado', projectId: p, projectName: 'Levantamento EN 10', actorName: 'Dono A (teste)', role: 'editor', readAt: null })]);
    expect(await mine(A)).toEqual([]);
    expect(await mine(C)).toEqual([]);
  });

  it('sem duplicados: repetir ou mudar a permissão não cria outro aviso', async () => {
    const p = await project('Sem duplicados');
    const n = async () => (await mine(B)).filter((x) => x.projectId === p).length;
    await add(p, 'colega.b@teste.invalid');
    await add(p, 'colega.b@teste.invalid', 'leitor');
    await call(A, 'select rm.set_member_role($1, $2, $3) r', [p, B, 'editor']);
    expect(await n()).toBe(1);
    await call(A, 'select rm.remove_member($1, $2) r', [p, B]);
    await add(p, 'colega.b@teste.invalid');
    const list = (await mine(B)).filter((x) => x.projectId === p);
    expect(list.filter((x) => !x.readAt)).toHaveLength(1);
    expect(list).toHaveLength(2); // histórico: a primeira partilha e a segunda
  });

  it('marcar como lida: só as próprias', async () => {
    const p = await project('Leituras');
    await add(p, 'colega.b@teste.invalid');
    const id = (await mine(B)).find((x) => x.projectId === p)!.id;
    expect(await call<number>(C, 'select rm.mark_notifications_read($1) r', [id])).toBe(0);
    expect(await call<number>(B, 'select rm.mark_notifications_read($1) r', [id])).toBe(1);
    expect(await call<number>(B, 'select rm.mark_notifications_read($1) r', [id])).toBe(0);
    await call(B, 'select rm.mark_notifications_read() r');
    expect((await mine(B)).every((x) => x.readAt)).toBe(true);
  });

  it('retirado do projeto: o aviso deixa de revelar o nome e não dá acesso', async () => {
    const p = await project('Nome reservado');
    await add(p, 'colega.b@teste.invalid');
    const id = (await mine(B)).find((x) => x.projectId === p)!.id;
    await call(A, 'select rm.remove_member($1, $2) r', [p, B]);
    const n = (await mine(B)).find((x) => x.id === id)!;
    expect(n).toMatchObject({ projectId: null, projectName: null, actorName: null, role: null });
    expect(n.readAt).not.toBeNull();
    expect(JSON.stringify(await mine(B))).not.toContain('Nome reservado');
    expect(await call<{ id: string }[]>(B, 'select rm.my_projects() r')).not.toContainEqual(expect.objectContaining({ id: p }));
    expect((await db.query('select * from rm.notifications where id = $1', [id])).rows).toEqual([]); // é a leitura que o Realtime faz
  });

  it('a leitura direta (Realtime) só devolve as próprias; ninguém cria, altera ou apaga avisos', async () => {
    const p = await project('Direto');
    await add(p, 'colega.b@teste.invalid');
    await asUser(db, B);
    const rows = (await db.query<{ user_id: string }>('select user_id from rm.notifications')).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.user_id === B)).toBe(true);
    await asUser(db, C);
    expect((await db.query('select 1 from rm.notifications')).rows).toEqual([]);
    expect(await fails(C, `insert into rm.notifications (user_id, kind, project_id) values ($1, 'projeto-partilhado', $2)`, [C, p])).toMatch(/permission denied/);
    expect(await fails(B, 'update rm.notifications set read_at = now()')).toMatch(/permission denied/);
    expect(await fails(B, 'delete from rm.notifications')).toMatch(/permission denied/);
    expect(await fails(null, 'select * from rm.notifications')).toMatch(/permission denied/);
    expect(await fails(null, 'select rm.my_notifications()')).toMatch(/permission denied/);
  });

  it('um editor continua a não poder adicionar pessoas, e não é gerado aviso', async () => {
    const p = await project('Só o dono');
    await add(p, 'colega.b@teste.invalid');
    const before = (await mine(C)).length;
    await fails(B, 'select rm.add_member($1, $2, $3) r', [p, 'colega.c@teste.invalid', 'leitor']);
    expect((await mine(C)).length).toBe(before);
  });
});

describe('aparelhos e envio push', () => {
  const key = 'B'.repeat(87);
  const ep = (n: number | string) => `https://fcm.googleapis.com/fcm/send/${n}`;
  const reg = (uid: string, n: number | string) => call(uid, 'select rm.register_push($1, $2, $3) r', [ep(n), key, 'a'.repeat(22)]);
  const devices = (uid: string) => admin<{ endpoint: string }>('select endpoint from rm.push_subscriptions where user_id = $1', [uid]);

  it('sem serviço de envio configurado a partilha funciona na mesma', async () => {
    await reg(B, 'x');
    const p = await project('Sem push');
    await add(p, 'colega.b@teste.invalid');
    expect((await mine(B))[0].projectId).toBe(p);
    expect(await call(B, 'select rm.test_push() r')).toBe('sem-configuracao');
  });

  it('os endereços dos aparelhos não se leem pela API; um aparelho pertence a uma só conta; máximo 10', async () => {
    expect(await fails(B, 'select * from rm.push_subscriptions')).toMatch(/permission denied/);
    expect(await fails(B, 'select rm.push_send($1, $2::jsonb)', [A, '{}'])).toMatch(/permission denied/);
    expect(await fails(B, `select rm.configure_push('https://x.invalid', repeat('s', 40))`)).toMatch(/permission denied/);
    await reg(C, 'x'); // outra conta no mesmo aparelho
    expect(await devices(B)).toEqual([]);
    await call(B, 'select rm.unregister_push($1) r', [ep('x')]);
    expect(await devices(C)).toHaveLength(1);
    await call(C, 'select rm.unregister_push($1) r', [ep('x')]);
    expect(await devices(C)).toEqual([]);
    for (let i = 0; i < 12; i++) await reg(C, i);
    expect(await devices(C)).toHaveLength(10);
    expect(await fails(B, 'select rm.register_push($1, $2, $3)', ['http://inseguro.invalid', key, 'a'.repeat(22)])).toMatch(/check/);
  });

  it('configurado: envia só aos aparelhos do destinatário, e retira os que já não existem', async () => {
    // imitação mínima do Vault e do pg_net (no Supabase são extensões)
    await asAdmin(db);
    await db.exec(`
      create schema vault; create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text);
      create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
      create function vault.create_secret(s text, n text) returns uuid language sql as 'insert into vault.secrets (name, secret) values ($2, $1) returning id';
      create function vault.update_secret(i uuid, s text) returns void language sql as 'update vault.secrets set secret = $2 where id = $1';
      create schema net; create table net.q (id bigserial primary key, url text, body jsonb, headers jsonb);
      create table net._http_response (id bigint, status_code int, content text);
      create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 2000)
        returns bigint language sql as 'insert into net.q (url, body, headers) values ($1, $2, $4) returning id';`);
    await db.query(`select rm.configure_push('https://app.invalid/api/push', repeat('a', 40))`);
    await db.query(`select rm.configure_push('https://app.invalid/api/push', repeat('s', 40))`); // mudar o segredo
    await reg(B, 'b1');
    await reg(B, 'b2');
    const p = await project('Com push');
    await add(p, 'colega.b@teste.invalid');
    const q = await admin<{ id: number; url: string; headers: Record<string, string>; body: { subscriptions: { endpoint: string }[]; payload: Record<string, string> } }>('select * from net.q');
    expect(q).toHaveLength(1);
    expect(q[0].url).toBe('https://app.invalid/api/push');
    expect(q[0].headers.Authorization).toBe(`Bearer ${'s'.repeat(40)}`);
    expect(q[0].body.subscriptions.map((s) => s.endpoint).sort()).toEqual([ep('b1'), ep('b2')]);
    expect(q[0].body.payload).toMatchObject({ projectId: p, body: 'Dono A (teste) partilhou o projeto "Com push".' });
    await admin(`insert into net._http_response values ($1, 200, $2)`, [q[0].id, JSON.stringify({ sent: 1, failed: 0, expired: [ep('b1')] })]);
    await reg(B, 'b2');
    expect((await devices(B)).map((d) => d.endpoint)).toEqual([ep('b2')]);
    await admin('delete from rm.push_log');
    expect(await call(B, 'select rm.test_push() r')).toBe('enviado');
    expect(await call(B, 'select rm.test_push() r')).toBe('aguarde');
  });

  it('serviço de envio avariado: a partilha e o aviso na aplicação mantêm-se', async () => {
    await admin('drop table net.q cascade');
    const p = await project('Envio avariado');
    await add(p, 'colega.b@teste.invalid');
    expect((await mine(B))[0]).toMatchObject({ projectId: p, readAt: null });
  });
});
