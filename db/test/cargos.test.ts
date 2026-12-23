/** Migração 0023 (administrador, coordenador, utilizador): o que cada cargo pode, sempre verificado no servidor. Dados FICTÍCIOS. */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asAdmin, asAnon, asUser, createDb, createUser } from './pg';

const id = (n: string) => `00000000-0000-4000-8000-0000000024${n}`;
const [CHEFIA, DONA, COORD, UTIL, LEITOR, FORA] = ['a0', 'b0', 'c0', 'd0', 'e0', 'f9'].map(id);
const mail = (u: string) => `${u}@teste.invalid`;
let db: PGlite;
const [proj, local] = [randomUUID(), randomUUID()];

async function call<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(`select ${sql} r`, params)).rows[0]?.r as T;
}
const err = (p: Promise<unknown>) => p.then(() => Promise.reject(new Error('devia ter falhado')), (e: Error) => e.message);
interface Mine { id: string; name: string; role: string; mine: boolean; manage: boolean; prices: boolean; rev: number }
const mine = (uid: string) => call<Mine[]>(uid, 'rm.my_projects()');
const project = async (uid: string, pid: string) => (await mine(uid)).find((p) => p.id === pid);
const push = async (uid: string, op: object) => (await call<{ status: string; error?: string }[]>(uid, 'rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), base_rev: null, ...op }])]))[0];
const newProject = (uid: string, name: string, pid: string = randomUUID()) => push(uid, { entity: 'project', id: pid, data: { name } });
const measure = (uid: string, pid: string, o: { id?: string; base_rev?: number; name?: string } = {}) =>
  push(uid, { entity: 'measurement', id: o.id ?? randomUUID(), ...(o.base_rev ? { base_rev: o.base_rev } : {}), data: { projectId: pid, name: o.name ?? 'Linha', kind: 'linha', coords: [[-9.1, 38.7], [-9.1, 38.701]], origin: 'desenho', calc: { length_m: 111, quantity: 111, unit: 'm' } } });
const cargo = async (uid: string) => (await call<{ cargo: string | null }>(uid, 'rm.my_company()')).cargo;
const lpu = (price: number) => ({ v: 1, file: { hash: 'x', name: 'lpu.xlsx', mime: '', size: 1 }, importedAt: '', importedBy: '', total: 999, items: [{ id: 'a1', kind: 'artigo', code: '1.1', text: 'Linha', unit: 'ml', qty: 10, price, extra: price }], links: { a1: ['lbc|'] }, ignored: [], entries: [] });
const saveLpu = (uid: string, price: number, base: number | null) => call<{ status: string }>(uid, 'rm.project_doc_save($1::jsonb, $2, $3)', [JSON.stringify({ projectId: proj, key: 'lpu', kind: 'lpu', data: lpu(price), deletedAt: null }), base, randomUUID()]);
interface Pull { projects: string[]; readers: string[]; docs: { rev: number; prices?: boolean; data: ReturnType<typeof lpu> }[] }
const pull = (uid: string, have: object = {}) => call<Pull>(uid, 'rm.project_docs_pull($1::jsonb)', [JSON.stringify(have)]);

beforeAll(async () => {
  db = await createDb('0022');
  for (const [u, n] of [[CHEFIA, 'Chefia'], [DONA, 'Dona'], [COORD, 'Coordena'], [UTIL, 'Mede'], [LEITOR, 'Consulta'], [FORA, 'De fora']]) await createUser(db, u, n);
  await newProject(DONA, 'Empreitada fictícia', proj);
  await newProject(UTIL, 'Projeto local', local);
  for (const [u, r] of [[UTIL, 'editor'], [LEITOR, 'leitor']]) await call(DONA, 'rm.add_member($1, $2, $3)', [proj, mail(u), r]);
  await saveLpu(DONA, 0.45, null);
  await applyMigration(db, '0023_cargos.sql');
  await applyMigration(db, '0023_cargos.sql'); // pode repetir-se
}, 120000);

describe('0023 sem administrador: tudo como antes', () => {
  it('os papéis do projeto continuam a mandar e ninguém tem cargo', async () => {
    expect(await cargo(DONA)).toBeNull();
    expect(await project(DONA, proj)).toMatchObject({ role: 'dono', mine: true, manage: true, prices: true });
    expect(await project(UTIL, proj)).toMatchObject({ role: 'editor', mine: false, manage: false, prices: false });
    expect(await project(CHEFIA, proj)).toBeUndefined();
    expect((await newProject(UTIL, 'Obra do editor')).status).toBe('aplicada');
    expect(await err(call(UTIL, 'rm.company_people()'))).toMatch(/administrador ou coordenador/);
    expect(await err(call(UTIL, 'rm.company_set_cargo($1, $2)', [UTIL, 'administrador']))).toMatch(/Só um administrador/);
  });

  it('os membros já recebem a lista do projeto, mas sem preços', async () => {
    const r = await pull(UTIL);
    expect(r).toMatchObject({ projects: expect.not.arrayContaining([proj]), readers: expect.arrayContaining([proj]), docs: [{ rev: 1, prices: false, data: { items: [{ code: '1.1', qty: 10, price: null }], links: { a1: ['lbc|'] } } }] });
    expect(JSON.stringify(r)).not.toMatch(/0\.45|999|extra/);
    expect((await pull(DONA)).docs[0].data.items[0].price).toBe(0.45);
    expect((await pull(FORA))).toMatchObject({ projects: [], readers: [], docs: [] });
  });

  it('o primeiro administrador só se define no SQL Editor; quem tinha projetos fica coordenador', async () => {
    expect(await err(call(DONA, 'rm.set_admin($1)', [mail(DONA)]))).toMatch(/permission denied/);
    await asAdmin(db);
    await expect(db.query('select rm.set_admin($1)', ['nao@existe.invalid'])).rejects.toThrow(/Não existe nenhuma conta/);
    const r = (await db.query<{ r: string }>('select rm.set_admin($1) r', [mail(CHEFIA).toUpperCase()])).rows[0].r;
    expect(r).toMatch(/Administrador definido.*coordenadoras: 2/);
    expect(await cargo(CHEFIA)).toBe('administrador');
    expect(await cargo(DONA)).toBe('coordenador');
    // o editor que tinha criado uma obra também; volta a utilizador para os testes seguintes
    expect(await cargo(UTIL)).toBe('coordenador');
    await call(CHEFIA, 'rm.company_set_cargo($1, $2)', [UTIL, 'utilizador']);
    expect(await cargo(FORA)).toBe('utilizador');
  });
});

describe('administrador', () => {
  it('vê e gere todos os projetos, sem ter sido adicionado; o "Projeto local" de cada um continua privado', async () => {
    expect(await project(CHEFIA, proj)).toMatchObject({ role: 'dono', mine: false, manage: true, prices: true });
    expect(await project(CHEFIA, local)).toBeUndefined();
    await asUser(db, CHEFIA);
    expect((await db.query('select id from rm.projects where id = $1', [local])).rows).toEqual([]);
    const m = randomUUID();
    expect((await measure(UTIL, proj, { id: m })).status).toBe('aplicada');
    expect((await measure(UTIL, local)).status).toBe('aplicada');
    const got = await call<{ changes: { id: string; data: { projectId?: string } }[] }>(CHEFIA, "rm.sync_pull('0')");
    expect(got.changes.some((c) => c.id === m)).toBe(true);
    expect(got.changes.some((c) => c.data.projectId === local || c.id === local)).toBe(false);
    expect((await measure(CHEFIA, local)).status).toBe('recusada');
    // muda o nome de um projeto que não criou
    const rev = (await project(CHEFIA, proj))!.rev;
    expect((await push(CHEFIA, { entity: 'project', id: proj, base_rev: rev, data: { name: 'Empreitada fictícia 2' } })).status).toBe('aplicada');
  });

  it('define os cargos, com registo; nunca fica a empresa sem administrador', async () => {
    const people = await call<{ userId: string; email: string; cargo: string; projects: number }[]>(CHEFIA, 'rm.company_set_cargo($1, $2)', [COORD, 'coordenador']);
    expect(people).toHaveLength(6);
    expect(people.find((p) => p.userId === COORD)).toMatchObject({ email: mail(COORD), cargo: 'coordenador', projects: 0 });
    expect(people.find((p) => p.userId === UTIL)).toMatchObject({ cargo: 'utilizador', projects: 2 }); // não conta o "Projeto local"
    expect(await err(call(CHEFIA, 'rm.company_set_cargo($1, $2)', [CHEFIA, 'utilizador']))).toMatch(/pelo menos um administrador/);
    expect(await err(call(CHEFIA, 'rm.company_set_cargo($1, $2)', [UTIL, 'chefe']))).toMatch(/desconhecido/);
    for (const u of [DONA, UTIL]) expect(await err(call(u, 'rm.company_set_cargo($1, $2)', [u, 'administrador']))).toMatch(/Só um administrador/);
    await asAdmin(db);
    expect((await db.query('select from_cargo, to_cargo, by_user from rm.company_role_log where user_id = $1', [COORD])).rows).toEqual([{ from_cargo: null, to_cargo: 'coordenador', by_user: CHEFIA }]);
    await expect(db.query('delete from rm.company_role_log')).rejects.toThrow();
  });
});

describe('coordenador', () => {
  it('só vê os projetos a que foi adicionado; neles gere pessoas, preços e validação, mas não elimina nem muda o nome', async () => {
    expect(await project(COORD, proj)).toBeUndefined();
    expect(await err(call(COORD, 'rm.add_member($1, $2, $3)', [proj, mail(FORA), 'editor']))).toMatch(/administrador ou um coordenador deste projeto/);
    await call(CHEFIA, 'rm.add_member($1, $2, $3)', [proj, mail(COORD), 'editor']);
    expect(await project(COORD, proj)).toMatchObject({ role: 'editor', manage: true, prices: true });
    expect((await pull(COORD)).docs[0].data.items[0].price).toBe(0.45);
    expect((await saveLpu(COORD, 0.5, 1)).status).toBe('aplicada');
    await call(COORD, 'rm.add_member($1, $2, $3)', [proj, mail(FORA), 'editor']);
    expect(await project(FORA, proj)).toMatchObject({ role: 'editor', manage: false });
    await call(COORD, 'rm.remove_member($1, $2)', [proj, FORA]);
    expect(await project(FORA, proj)).toBeUndefined();
    const rev = (await project(COORD, proj))!.rev;
    expect((await push(COORD, { entity: 'project', id: proj, base_rev: rev, data: { name: 'Outro nome' } })).status).toBe('recusada');
    expect((await push(COORD, { entity: 'project', id: proj, base_rev: rev, data: { name: 'Empreitada fictícia 2', deletedAt: new Date().toISOString() } })).status).toBe('recusada');
  });

  it('cria projetos e fica dono deles', async () => {
    const p = randomUUID();
    expect((await newProject(COORD, 'Obra nova', p)).status).toBe('aplicada');
    expect(await project(COORD, p)).toMatchObject({ role: 'dono', mine: true, manage: true, prices: true });
    expect(await project(DONA, p)).toBeUndefined();
  });
});

describe('utilizador', () => {
  it('mede e altera medições, também as dos colegas; não cria projetos nem junta pessoas', async () => {
    const m = randomUUID();
    expect((await measure(COORD, proj, { id: m })).status).toBe('aplicada');
    expect((await measure(UTIL, proj, { id: m, base_rev: 1, name: 'Corrigida' })).status).toBe('aplicada');
    expect(await newProject(UTIL, 'Obra proibida')).toMatchObject({ status: 'recusada', error: expect.stringMatching(/não permite criar projetos/) });
    await asUser(db, UTIL);
    await expect(db.query('insert into rm.projects (id, nome, owner_id) values ($1, $2, $3)', [randomUUID(), 'Por fora', UTIL])).rejects.toThrow(/não permite criar projetos/);
    // o "Projeto local" (medições avulsas) continua a poder existir em cada aparelho
    expect((await newProject(UTIL, 'Projeto local')).status).toBe('aplicada');
    for (const p of [proj, local]) expect(await err(call(UTIL, 'rm.add_member($1, $2, $3)', [p, mail(FORA), 'editor']))).toMatch(/administrador ou um coordenador|não permite juntar/);
    await asUser(db, UTIL);
    await expect(db.query("insert into rm.project_members (project_id, user_id, role) values ($1, $2, 'editor')", [local, FORA])).rejects.toThrow(/não permite juntar/);
  });

  it('deixou de ser coordenador: continua a medir nos projetos que criou, mas não os gere', async () => {
    const own = (await mine(UTIL)).find((p) => p.name === 'Obra do editor')!;
    expect(own).toMatchObject({ role: 'editor', mine: true, manage: false, prices: false });
    expect(await project(UTIL, local)).toMatchObject({ role: 'dono', manage: true, prices: false });
  });

  it('vê a lista sem preços; não a altera nem descarrega o ficheiro original', async () => {
    const r = await pull(UTIL);
    expect(r.docs).toMatchObject([{ rev: 2, prices: false, data: { items: [{ price: null }] } }]);
    expect(JSON.stringify(r)).not.toMatch(/0\.5\b|0\.45|999/);
    // já a tem: não volta a vir. Ao passar a coordenador, vem outra vez, com preços; e o contrário
    expect((await pull(UTIL, { [`${proj}|lpu`]: -2 })).docs).toEqual([]);
    expect((await pull(COORD, { [`${proj}|lpu`]: 2 })).docs).toEqual([]);
    expect((await pull(COORD, { [`${proj}|lpu`]: -2 })).docs[0].data.items[0].price).toBe(0.5);
    expect((await pull(UTIL, { [`${proj}|lpu`]: 2 })).docs[0].data.items[0].price).toBeNull();
    expect(await err(saveLpu(UTIL, 1, 2))).toMatch(/administradores e coordenadores/);
    expect(await err(call(UTIL, 'rm.project_file_get($1, $2)', [proj, 'x']))).toMatch(/administradores e coordenadores/);
    // uma função de escritório não dá preços a um utilizador: conta o cargo
    await call(COORD, 'rm.prod_set_functions($1, $2, $3)', [proj, UTIL, ['administrativo']]);
    expect(await project(UTIL, proj)).toMatchObject({ prices: false });
    await call(COORD, 'rm.prod_set_functions($1, $2, $3)', [proj, UTIL, []]);
  });

  it('"só leitura" num projeto continua a ser só leitura', async () => {
    expect(await project(LEITOR, proj)).toMatchObject({ role: 'leitor', manage: false, prices: false });
    expect((await measure(LEITOR, proj)).status).toBe('recusada');
    expect((await pull(LEITOR)).docs).toHaveLength(1);
  });
});

describe('validação de registos', () => {
  interface Settings { mine: string[]; manage: boolean; people: { userId: string; cargo: string; funcs: string[] }[] }
  const settings = (u: string) => call<Settings>(u, 'rm.prod_settings_get($1)', [proj]);
  const day = async (uid: string) => {
    const d = randomUUID();
    const data = { date: '2026-12-23', chefe: 'Chefe', number: '', lines: [], folhas: [] };
    const r = await call<{ doc: { rev: number } }>(uid, 'rm.prod_save($1::jsonb, null, $2, $3)', [JSON.stringify({ id: d, projectId: proj, kind: 'diario', data }), randomUUID(), '']);
    return { d, rev: r.doc.rev };
  };
  const act = (uid: string, d: string, action: string, rev: number) => call<{ doc: { rev: number; status: string } }>(uid, 'rm.prod_transition($1, $2, $3)', [d, action, rev]);
  const warned = async (d: string) => {
    await asAdmin(db);
    return (await db.query<{ user_id: string }>('select user_id from rm.notifications where doc_id = $1 and read_at is null order by user_id', [d])).rows.map((x) => x.user_id);
  };

  it('o utilizador submete; o coordenador e o administrador validam os passos sem lhes serem dadas funções', async () => {
    expect((await settings(UTIL))).toMatchObject({ mine: [], manage: false });
    for (const u of [COORD, CHEFIA]) expect(await settings(u)).toMatchObject({ manage: true, mine: ['responsavel_obra', 'direcao_producao', 'administrativo', 'encarregado', 'fiscalizacao'] });
    const { d, rev } = await day(UTIL);
    let r = await act(UTIL, d, 'submeter', rev);
    // avisa quem pode decidir no projeto: a dona e o coordenador, não a empresa toda
    expect(await warned(d)).toEqual([DONA, COORD].sort());
    expect(await err(act(UTIL, d, 'validar', r.doc.rev))).toMatch(/função respetiva/);
    r = await act(COORD, d, 'validar', r.doc.rev);
    r = await act(CHEFIA, d, 'validar', r.doc.rev);
    r = await act(DONA, d, 'validar', r.doc.rev);
    expect(r.doc.status).toBe('aprovado');
  });

  it('o utilizador corrige também a folha de um colega, enquanto não foi aprovada', async () => {
    const { d, rev } = await day(COORD);
    const doc = (chefe: string) => JSON.stringify({ id: d, projectId: proj, kind: 'diario', data: { date: '2026-12-23', chefe, number: '', lines: [], folhas: [] } });
    const r = await call<{ status: string }>(UTIL, 'rm.prod_save($1::jsonb, $2, $3, $4)', [doc('Corrigido'), rev, randomUUID(), '']);
    expect(r.status).toBe('aplicada');
    expect(await err(call(LEITOR, 'rm.prod_save($1::jsonb, $2, $3, $4)', [doc('Não pode'), rev + 1, randomUUID(), '']))).toBeTruthy();
  });

  it('com alguém na fiscalização, esse passo é só dessa pessoa', async () => {
    await call(COORD, 'rm.prod_set_functions($1, $2, $3)', [proj, LEITOR, ['fiscalizacao']]);
    expect((await settings(COORD)).mine).not.toContain('fiscalizacao');
    expect((await settings(LEITOR)).mine).toEqual(['fiscalizacao']);
  });

  it('sem coordenadores no projeto, é avisado o administrador', async () => {
    const p = randomUUID();
    await newProject(CHEFIA, 'Obra da chefia', p);
    await call(CHEFIA, 'rm.company_set_cargo($1, $2)', [DONA, 'utilizador']);
    await call(COORD, 'rm.remove_member($1, $2)', [proj, COORD]);
    const { d, rev } = await day(UTIL);
    await act(UTIL, d, 'submeter', rev);
    expect(await warned(d)).toEqual([CHEFIA]);
    await call(CHEFIA, 'rm.company_set_cargo($1, $2)', [DONA, 'coordenador']);
  });
});

describe('segurança', () => {
  it('as tabelas e as funções internas estão fechadas; sem sessão não há nada', async () => {
    for (const u of [CHEFIA, UTIL]) {
      await asUser(db, u);
      for (const t of ['company_roles', 'company_role_log', 'personal_projects']) await expect(db.query(`select * from rm.${t}`), t).rejects.toThrow(/permission denied/);
      for (const f of [`rm.put_cargo('${u}', 'administrador')`, `rm.cargo_of('${u}')`, `rm.role_of('${proj}', '${u}')`]) await expect(db.query(`select ${f}`), f).rejects.toThrow(/permission denied/);
    }
    await asAnon(db);
    for (const f of ['rm.my_company()', 'rm.company_people()', 'rm.my_projects()']) await expect(db.query(`select ${f}`), f).rejects.toThrow(/permission denied/);
  });
});
