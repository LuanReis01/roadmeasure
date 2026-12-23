/**
 * "Adicionar pessoa": a função do Supabase (supabase/functions/criar-conta) e a aplicação, de ponta a ponta,
 * contra as migrações reais (PGlite). Só a parte de contas do Supabase (Auth) é imitada. Dados FICTÍCIOS.
 */
import './browser-env';
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { inviteText, NOT_INSTALLED, passwordProblem } from '../src/features/empresa/account';
import { SupabaseRemote } from '../src/features/sync/remote';

const URL_ = 'http://base.teste';
const [CHEFIA, COORD, UTIL] = ['a1', 'b1', 'c1'].map((x) => `00000000-0000-4000-8000-0000000027${x}`);
const SECRET = 'segredo-do-servidor';
let db: PGlite;
let handler: (r: Request) => Promise<Response>;
interface Account { id: string; email: string; password: string; meta: Record<string, unknown>; last: string | null; confirmed: boolean }
const accounts = new Map<string, Account>();
const env: Record<string, string | undefined> = {};
let installed = true;
let offline = false;
let loseAnswer = false;
let failCargo = false;
const seen: { url: string; headers: Headers }[] = [];
const json = (s: number, b: unknown) => new Response(b === null ? null : JSON.stringify(b), { status: s });
const byId = (id: string) => [...accounts.values()].find((a) => a.id === id);
const pub = (a: Account) => ({ id: a.id, email: a.email, user_metadata: a.meta, last_sign_in_at: a.last });
const session = (a: Account) => ({ access_token: a.id, refresh_token: randomUUID(), expires_in: 3600, user: pub(a) });

async function supabase(input: string | Request, init: RequestInit = {}): Promise<Response> {
  const req = input instanceof Request ? input : new Request(input, init);
  const { pathname, search } = new URL(req.url);
  if (offline) throw new TypeError('Failed to fetch');
  seen.push({ url: pathname, headers: req.headers });
  const bearer = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
  if (pathname === '/functions/v1/criar-conta') {
    // sem função, a pré-verificação do navegador falha; um GET simples recebe 404
    if (!installed) {
      if (req.method === 'POST') throw new TypeError('Failed to fetch');
      return json(404, { code: 'NOT_FOUND' });
    }
    const res = await handler(req);
    if (loseAnswer) throw new TypeError('Failed to fetch');
    return res;
  }
  const data = req.method === 'GET' ? null : JSON.parse((await req.text()) || 'null');
  if (pathname.startsWith('/rest/v1/rpc/')) {
    if (!byId(bearer)) return json(401, { message: 'JWT expired' });
    const fn = pathname.slice(13);
    if (failCargo && fn === 'company_set_cargo') return json(500, {});
    const k = Object.keys(data);
    try {
      await asUser(db, bearer);
      return json(200, (await db.query<{ r: unknown }>(`select rm.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(', ')}) r`, k.map((x) => data[x]))).rows[0].r);
    } catch (e) {
      return json(400, { message: (e as Error).message, code: (e as { code?: string }).code });
    }
  }
  if (pathname.startsWith('/auth/v1/admin/users')) {
    if (bearer !== SECRET || req.headers.get('apikey') !== SECRET) return json(401, { msg: 'não autorizado' });
    const id = pathname.split('/')[5];
    if (req.method === 'GET') return byId(id) ? json(200, pub(byId(id)!)) : json(404, {});
    if (req.method === 'PUT') return Object.assign(byId(id)!, { password: data.password, meta: { ...byId(id)!.meta, ...data.user_metadata } }), json(200, pub(byId(id)!));
    if (accounts.has(data.email)) return json(422, { error_code: 'email_exists', msg: 'A user with this email address has already been registered' });
    const a: Account = { id: randomUUID(), email: data.email, password: data.password, meta: data.user_metadata, last: null, confirmed: data.email_confirm };
    await createUser(db, a.id, data.user_metadata.nome, a.email);
    accounts.set(a.email, a);
    return json(200, pub(a));
  }
  if (pathname === '/auth/v1/token' && search.includes('password')) {
    const a = accounts.get(data.email);
    if (!a || a.password !== data.password) return json(400, { error_code: 'invalid_credentials' });
    a.last = new Date().toISOString();
    return json(200, session(a));
  }
  if (pathname === '/auth/v1/user' && req.method === 'PUT') {
    const a = byId(bearer)!;
    if (a.password === data.password) return json(422, { error_code: 'same_password' });
    Object.assign(a, { password: data.password, meta: { ...a.meta, ...data.data } });
    return json(200, pub(a));
  }
  return json(404, {});
}

async function enter(email: string, password = 'inicial') {
  localStorage.clear();
  const r = new SupabaseRemote({ url: URL_, anonKey: 'publica' });
  await r.signIn(email, password);
  return r;
}
const person = (o: object = {}) => ({ name: 'Nova Pessoa', email: 'nova@teste.invalid', cargo: 'utilizador' as const, ...o });
const err = (p: Promise<unknown>) => p.then(() => Promise.reject(new Error('devia ter falhado')), (e: Error) => e.message);
const cargoOf = async (email: string) => (await (await enter('chefia@teste.invalid')).company.people()).find((p) => p.email === email)?.cargo;

beforeAll(async () => {
  db = await createDb();
  for (const [id, nome, email] of [[CHEFIA, 'Chefia', 'chefia@teste.invalid'], [COORD, 'Coordena', 'coord@teste.invalid'], [UTIL, 'Mede', 'util@teste.invalid']]) {
    await createUser(db, id, nome, email);
    accounts.set(email, { id, email, password: 'inicial', meta: {}, last: '2026-01-01', confirmed: true });
  }
  vi.stubGlobal('fetch', supabase);
  vi.stubGlobal('Deno', { env: { get: (n: string) => env[n] }, serve: (h: typeof handler) => (handler = h) });
  await import('../../../supabase/functions/criar-conta/index');
}, 120000);
beforeEach(() => {
  installed = true;
  offline = loseAnswer = failCargo = false;
  seen.length = 0;
  Object.assign(env, { SUPABASE_URL: URL_, SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET }), SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'publica' }), SUPABASE_SERVICE_ROLE_KEY: undefined, SUPABASE_ANON_KEY: undefined });
});

describe('criar a conta de uma pessoa', () => {
  it('sem administrador definido, ninguém cria contas', async () => {
    expect(await err((await enter('chefia@teste.invalid')).createPerson(person()))).toMatch(/Só um administrador/);
    await asAdmin(db);
    await db.query('select rm.set_admin($1)', ['chefia@teste.invalid']);
    await (await enter('chefia@teste.invalid')).company.setCargo(COORD, 'coordenador');
  });

  it('coordenador, utilizador e quem não entrou são recusados, e nenhuma conta é criada', async () => {
    const n = accounts.size;
    for (const e of ['coord@teste.invalid', 'util@teste.invalid']) expect(await err((await enter(e)).createPerson(person()))).toMatch(/Só um administrador/);
    for (const headers of [{}, { Authorization: 'Bearer inventado' }, { Authorization: 'Bearer publica' }] as Record<string, string>[]) {
      const res = await handler(new Request(`${URL_}/functions/v1/criar-conta`, { method: 'POST', headers, body: JSON.stringify(person()) }));
      expect(res.status).toBe(401);
    }
    expect(accounts.size).toBe(n);
    expect(seen.some((s) => s.url.startsWith('/auth/v1/admin'))).toBe(false);
  });

  it('o administrador cria a conta: perfil com o nome, cargo escolhido e palavra-passe provisória', async () => {
    const r = await (await enter('chefia@teste.invalid')).createPerson(person({ name: '  Nova   Pessoa ', email: ' Nova@Teste.invalid ', cargo: 'coordenador' }));
    expect(r).toMatchObject({ name: 'Nova Pessoa', email: 'nova@teste.invalid', cargo: 'coordenador', again: false });
    expect(r.password).toMatch(/^[A-Z][a-z]{3}-[2-9]{4}-[a-z]{4}$/);
    expect(accounts.get('nova@teste.invalid')).toMatchObject({ confirmed: true, meta: { nome: 'Nova Pessoa', provisoria: true } });
    const list = await (await enter('chefia@teste.invalid')).company.people();
    expect(list.find((p) => p.userId === r.userId)).toMatchObject({ name: 'Nova Pessoa', cargo: 'coordenador', projects: 0 });
    // fica registado quem adicionou
    await asAdmin(db);
    expect((await db.query('select from_cargo, to_cargo, by_user from rm.company_role_log where user_id = $1', [r.userId])).rows).toEqual([{ from_cargo: null, to_cargo: 'coordenador', by_user: CHEFIA }]);
  });

  it('a chave secreta só é usada dentro do servidor e a resposta não fica em memória', async () => {
    const chefia = await enter('chefia@teste.invalid');
    await chefia.createPerson(person({ email: 'segredo@teste.invalid' }));
    for (const s of seen) if (!s.url.startsWith('/auth/v1/admin')) expect([s.headers.get('apikey'), s.headers.get('Authorization')].join()).not.toContain(SECRET);
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/-[2-9]{4}-/);
    const res = await handler(new Request(`${URL_}/x`, { method: 'OPTIONS' }));
    expect([res.status, res.headers.get('Access-Control-Allow-Headers'), res.headers.get('Cache-Control')]).toEqual([200, 'authorization, apikey, content-type', 'no-store']);
  });

  it('também funciona com as chaves antigas do Supabase', async () => {
    Object.assign(env, { SUPABASE_SECRET_KEYS: undefined, SUPABASE_PUBLISHABLE_KEYS: undefined, SUPABASE_SERVICE_ROLE_KEY: SECRET, SUPABASE_ANON_KEY: 'publica' });
    expect((await (await enter('chefia@teste.invalid')).createPerson(person({ email: 'antiga@teste.invalid' }))).cargo).toBe('utilizador');
  });

  it('dados em falta ou errados são recusados com uma frase clara', async () => {
    const c = await enter('chefia@teste.invalid');
    expect(await err(c.createPerson(person({ email: 'sem-arroba' })))).toMatch(/e-mail não é válido/);
    expect(await err(c.createPerson(person({ name: ' ' })))).toMatch(/nome da pessoa/);
    expect(await err(c.createPerson(person({ cargo: 'dono' as never })))).toMatch(/Cargo desconhecido/);
  });

  it('uma conta já usada nunca é alterada', async () => {
    const before = { ...accounts.get('util@teste.invalid')! };
    expect(await err((await enter('chefia@teste.invalid')).createPerson(person({ email: 'util@teste.invalid', cargo: 'administrador' as never })))).toMatch(/Já existe uma conta/);
    expect(accounts.get('util@teste.invalid')).toEqual(before);
    expect(await cargoOf('util@teste.invalid')).toBe('utilizador');
  });

  it('se a resposta se perder pelo caminho, repetir dá outra palavra-passe, sem conta a dobrar', async () => {
    const c = await enter('chefia@teste.invalid');
    loseAnswer = true;
    expect(await err(c.createPerson(person({ email: 'rede@teste.invalid' })))).toMatch(/repita com o mesmo e-mail/);
    const n = accounts.size;
    loseAnswer = false;
    const r = await c.createPerson(person({ email: 'rede@teste.invalid' }));
    expect(r).toMatchObject({ again: true, cargo: 'utilizador' });
    expect(accounts.size).toBe(n);
    expect(accounts.get('rede@teste.invalid')!.password).toBe(r.password);
  });

  it('se só o cargo falhar, a conta e a palavra-passe não se perdem', async () => {
    failCargo = true;
    const r = await (await enter('chefia@teste.invalid')).createPerson(person({ email: 'cargo@teste.invalid', cargo: 'coordenador' as never }));
    expect(r.cargo).toBeNull();
    expect(r.password).toBeTruthy();
    failCargo = false;
    expect(await cargoOf('cargo@teste.invalid')).toBe('utilizador');
  });

  it('distingue a função por instalar da falta de rede', async () => {
    const c = await enter('chefia@teste.invalid');
    installed = false;
    expect(await err(c.createPerson(person()))).toBe(NOT_INSTALLED);
    offline = true;
    expect(await err(c.createPerson(person()))).toMatch(/Sem ligação/);
  });
});

describe('a pessoa nova escolhe a sua palavra-passe', () => {
  it('entra com a provisória, é avisada, muda-a e deixa de ser avisada', async () => {
    const r = await (await enter('chefia@teste.invalid')).createPerson(person({ email: 'escolhe@teste.invalid' }));
    const nova = await enter('escolhe@teste.invalid', r.password);
    expect(nova.user).toMatchObject({ provisional: true });
    expect(await err(nova.changePassword(r.password, null))).toMatch(/diferente da atual/);
    await nova.changePassword('a-minha-senha-9', null);
    expect(nova.user?.provisional).toBeUndefined();
    expect(JSON.parse(localStorage.getItem('roadmeasure.session')!).user.provisional).toBeUndefined();
    expect((await enter('escolhe@teste.invalid', 'a-minha-senha-9')).user?.provisional).toBeUndefined();
    expect(await err(enter('escolhe@teste.invalid', r.password))).toMatch(/incorretos/);
  });

  it('mais tarde, a mudança pede a palavra-passe atual', async () => {
    const c = await enter('coord@teste.invalid');
    expect(await err(c.changePassword('outra-senha-9', 'errada'))).toMatch(/atual não está certa/);
    expect(accounts.get('coord@teste.invalid')!.password).toBe('inicial');
    await c.changePassword('outra-senha-9', 'inicial');
    expect(accounts.get('coord@teste.invalid')!.password).toBe('outra-senha-9');
    expect(c.user?.id).toBe(COORD);
  });

  it('textos', () => {
    expect(passwordProblem('curta', 'curta')).toMatch(/8 caracteres/);
    expect(passwordProblem('comprida-9', 'comprida-8')).toMatch(/iguais/);
    expect(passwordProblem('comprida-9', 'comprida-9')).toBeNull();
    expect(inviteText({ email: 'a@b.pt', password: 'Kmfr-4827-wtpx' }, 'https://x/')).toContain('Palavra-passe provisória: Kmfr-4827-wtpx');
  });
});
