/** Cargos na aplicação, contra as migrações reais (PGlite): o que cada pessoa recebe e pode fazer no aparelho. Dados FICTÍCIOS. */
import './browser-env';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { seesPrices } from '../src/features/documentos/access';
import { docId, editLpu, saveLpu } from '../src/features/documentos/docsRepo';
import type { LpuItem } from '../src/features/documentos/lpuModel';
import { canManage, canShare, myCargo, saveMyCargo, type Cargo } from '../src/features/empresa/cargo';
import { measureDb } from '../src/features/measure/db';
import { createProject } from '../src/features/measure/projects';
import { setUserName } from '../src/features/pk/identity';
import { ensureCatalog, listCatalog } from '../src/features/producao/catalogRepo';
import { addLine, createDoc, updateLine } from '../src/features/producao/docRepo';
import { newLine } from '../src/features/producao/model';
import { firstBaseBelongs } from '../src/features/sync/accounts';
import { RemoteError, type Remote } from '../src/features/sync/remote';
import { syncOnce } from '../src/features/sync/syncEngine';

const [A, CHEFIA] = ['a1', 'c1'].map((x) => `00000000-0000-4000-8000-0000000025${x}`);
let db: PGlite;
let proj = '';

async function q<T>(uid: string, sql: string, p: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  try {
    return (await db.query<{ r: T }>(`select ${sql} r`, p)).rows[0].r;
  } catch (e) {
    const code = (e as { code?: string }).code;
    throw new RemoteError((e as Error).message, code === '42883' ? 404 : 400, code === '42883' ? 'PGRST202' : code);
  }
}
const remote = (uid: string): Remote => ({
  push: (ops) => q(uid, 'rm.sync_push($1::jsonb)', [JSON.stringify(ops)]),
  pull: (since, project = null) => q(uid, 'rm.sync_pull($1, $2)', [since, project]),
  myProjects: () => q(uid, 'rm.my_projects()'),
  company: { me: () => q(uid, 'rm.my_company()'), people: () => q(uid, 'rm.company_people()'), setCargo: (u, c) => q(uid, 'rm.company_set_cargo($1::uuid, $2)', [u, c]) },
  documents: {
    pull: (have) => q(uid, 'rm.project_docs_pull($1::jsonb)', [JSON.stringify(have)]),
    save: (d, base, op) => q(uid, 'rm.project_doc_save($1::jsonb, $2::int, $3::uuid)', [JSON.stringify(d), base, op]),
    filePut: (p, f) => q(uid, 'rm.project_file_put($1::uuid,$2::text,$3::text,$4::text,$5::text)', [p, f.hash, f.name, f.mime, f.data]),
    fileGet: (p, h) => q(uid, 'rm.project_file_get($1::uuid,$2::text)', [p, h]),
  },
});
const sync = () => syncOnce(remote(A), A);
const project = async () => (await measureDb.projects.get(proj))!;
const lpu = async () => (await measureDb.projDocs.get(docId(proj)))!;
const make = (u: string, c: Cargo) => q(CHEFIA, 'rm.company_set_cargo($1, $2)', [u, c]);
const art = (id: string, code: string, price: number): LpuItem => ({ id, kind: 'artigo', code, text: `Artigo ${code}`, unit: 'ml', qty: 5, price });
const price = (v: number) => editLpu(proj, 'preço', (d) => void (d.items[0].price = v));

beforeAll(async () => {
  db = await createDb('0022');
  await createUser(db, A, 'Ana (teste)');
  await createUser(db, CHEFIA, 'Chefia (teste)');
  setUserName('Ana (teste)');
  await measureDb.open();
  await ensureCatalog();
  proj = (await createProject('Empreitada fictícia')).id;
  await saveLpu(proj, { file: { name: 'lpu.csv', mime: 'text/csv', bytes: new TextEncoder().encode('x') }, items: [art('a1', '1.1', 0.45)], links: { a1: ['lbc-012|'] } });
}, 120000);

describe('cargos no aparelho', () => {
  it('sem a migração 0023, e depois dela sem administrador, tudo funciona como antes', async () => {
    await sync();
    expect(myCargo()).toBeNull();
    expect((await project()).role).toBe('dono');
    expect((await project()).manage).toBeUndefined();
    expect(canManage(await project())).toBe(true);
    await applyMigration(db, '0023_cargos.sql');
    await sync();
    expect(myCargo()).toBeNull();
    expect(await project()).toMatchObject({ role: 'dono', own: true, manage: true, prices: true });
    expect((await lpu()).data.items[0].price).toBe(0.45);
  });

  it('com administrador: quem tinha projetos é coordenador e continua a ver os preços', async () => {
    await asAdmin(db);
    await db.query('select rm.set_admin($1)', [`${CHEFIA}@teste.invalid`]);
    await sync();
    expect(myCargo()).toBe('coordenador');
    expect(canShare(await project())).toBe(true);
    expect((await sync()).documents).toMatchObject({ received: 0, sent: 0 });
  });

  it('o administrador tem papel de dono em tudo, mas os dados deste aparelho não são dele', async () => {
    expect((await remote(CHEFIA).myProjects())[0]).toMatchObject({ role: 'dono', mine: false });
    expect(await firstBaseBelongs(remote(CHEFIA))).toBe(false);
    expect(await firstBaseBelongs(remote(A))).toBe(true);
  });

  it('passar a utilizador: os preços e o original saem do aparelho; a lista fica, só para consultar', async () => {
    await price(0.5);
    await sync();
    await make(A, 'utilizador');
    await sync();
    const p = await project();
    expect(myCargo()).toBe('utilizador');
    expect(p).toMatchObject({ role: 'editor', own: true, manage: false, prices: false });
    expect([canManage(p), canShare(p), seesPrices(p, { mine: ['administrativo'] })]).toEqual([false, false, false]);
    expect(await lpu()).toMatchObject({ prices: false, data: { items: [{ code: '1.1', qty: 5, price: null }], links: { a1: ['lbc-012|'] } } });
    expect(await measureDb.projFiles.count()).toBe(0);
    expect(JSON.stringify(await measureDb.projDocs.toArray()) + JSON.stringify(await measureDb.projDocLog.toArray())).not.toMatch(/0\.45|0\.5\b/);
    expect((await sync()).documents).toMatchObject({ received: 0 });
    await expect(price(9)).rejects.toThrow(/preços/);
    await expect(createProject('Outra')).rejects.toThrow(/não permite criar projetos/);
  });

  it('o utilizador mede e corrige as medições do projeto', async () => {
    const folha = await createDoc(proj, 'folha');
    const l = newLine((await listCatalog()).find((c) => c.id === 'lbc-012')!, { qty: 10, by: 'Ana' });
    await addLine(folha.id, l);
    await updateLine(folha.id, l.id, { qty: 12.5 });
    expect((await measureDb.prodDocs.get(folha.id))!.data.lines[0].qty).toBe(12.5);
  });

  it('volta a coordenador: os preços regressam, com a mesma revisão da lista', async () => {
    const rev = (await lpu()).syncRev;
    await make(A, 'coordenador');
    await sync();
    expect(await lpu()).toMatchObject({ syncRev: rev, data: { items: [{ price: 0.5 }] } });
    expect((await lpu()).prices).toBeUndefined();
    await price(0.6);
    expect((await sync()).documents).toMatchObject({ sent: 1, refused: 0 });
  });

  it('o que estava por enviar não se perde nem apaga os preços na base central', async () => {
    await price(0.7);
    await make(A, 'utilizador');
    await sync();
    expect(await lpu()).toMatchObject({ syncError: expect.stringMatching(/administradores e coordenadores/), data: { items: [{ price: 0.7 }] } });
    expect((await q<{ docs: { data: { items: LpuItem[] } }[] }>(CHEFIA, "rm.project_docs_pull('{}'::jsonb)")).docs[0].data.items[0].price).toBe(0.6);
  });

  it('cargo desconhecido guardado no aparelho não vale', () => {
    localStorage.setItem('roadmeasure.cargo', 'chefe');
    expect(myCargo()).toBeNull();
    saveMyCargo(null);
  });
});
