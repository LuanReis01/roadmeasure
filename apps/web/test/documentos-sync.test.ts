/** Documentos do projeto: aparelho, sincronização contra as migrações reais (PGlite) e cópia de segurança. Dados FICTÍCIOS. */
import './browser-env';
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { createBackupFile, restoreBackupFile } from '../src/features/backup/backupFile';
import { seesPrices } from '../src/features/documentos/access';
import { docId, editLpu, getLpu, keepMyDoc, saveLpu, setLpuRemoved, useServerDoc } from '../src/features/documentos/docsRepo';
import { docsCounts, isDocsUnavailable, originalFile } from '../src/features/documentos/docsSync';
import type { LpuItem } from '../src/features/documentos/lpuModel';
import type { DocumentsApi } from '../src/features/documentos/types';
import { LOCAL_PROJECT_ID, measureDb } from '../src/features/measure/db';
import { createProject } from '../src/features/measure/projects';
import { setUserName } from '../src/features/pk/identity';
import { RemoteError, type Remote } from '../src/features/sync/remote';
import { syncOnce } from '../src/features/sync/syncEngine';

const [A, B, C] = ['a1', 'b1', 'c1'].map((x) => `00000000-0000-4000-8000-0000000023${x}`);
let db: PGlite;
let proj = '';
let remoteProj = '';

async function q<T>(uid: string, sql: string, p: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  try {
    return (await db.query<{ r: T }>(`select ${sql} r`, p)).rows[0].r;
  } catch (e) {
    const code = (e as { code?: string }).code;
    // o PostgREST responde 404 a uma função que não existe
    throw new RemoteError((e as Error).message, code === '42883' ? 404 : 400, code === '42883' ? 'PGRST202' : code);
  }
}
const api = (uid: string): DocumentsApi => ({
  pull: (have) => q(uid, 'rm.project_docs_pull($1::jsonb)', [JSON.stringify(have)]),
  save: (d, base, op) => q(uid, 'rm.project_doc_save($1::jsonb, $2::int, $3::uuid)', [JSON.stringify(d), base, op]),
  filePut: (p, f) => q(uid, 'rm.project_file_put($1::uuid,$2::text,$3::text,$4::text,$5::text)', [p, f.hash, f.name, f.mime, f.data]),
  fileGet: (p, h) => q(uid, 'rm.project_file_get($1::uuid,$2::text)', [p, h]),
});
const remote = (uid: string, documents: Partial<DocumentsApi> = {}): Remote => ({
  push: (ops) => q(uid, 'rm.sync_push($1::jsonb)', [JSON.stringify(ops)]),
  pull: (since, project = null) => q(uid, 'rm.sync_pull($1, $2)', [since, project]),
  myProjects: () => q(uid, 'rm.my_projects()'),
  documents: { ...api(uid), ...documents },
});
const sync = (uid = A, d?: Partial<DocumentsApi>) => syncOnce(remote(uid, d), uid).then((r) => r.documents);
const art = (id: string, code: string, price: number): LpuItem => ({ id, kind: 'artigo', code, text: `Artigo ${code}`, unit: 'ml', qty: null, price });
const file = (s: string) => ({ name: 'lpu.csv', mime: 'text/csv', bytes: new TextEncoder().encode(s) });
const get = async () => (await measureDb.projDocs.get(docId(proj)))!;
const colleague = async (price: number) => {
  const cur = (await api(B).pull({})).docs[0];
  return api(B).save({ projectId: remoteProj, key: 'lpu', kind: 'lpu', deletedAt: null, data: { ...cur.data, items: [art('a1', '1.1', price)] } }, cur.rev, randomUUID());
};

beforeAll(async () => {
  db = await createDb('0021');
  for (const [u, n] of [[A, 'Ana'], [B, 'Bruno'], [C, 'Carla']]) await createUser(db, u, `${n} (teste)`);
  setUserName('Ana (teste)');
  await measureDb.open();
  proj = (await createProject('Empreitada fictícia')).id;
}, 120000);

describe('lista de preços no aparelho e na base central', () => {
  it('só dentro de um projeto criado', async () => {
    const n = { file: file('x'), items: [art('a1', '1.1', 1)], links: {} };
    await expect(saveLpu(LOCAL_PROJECT_ID, n)).rejects.toThrow(/Crie primeiro um projeto/);
    await expect(saveLpu('nao-existe', n)).rejects.toThrow(/Crie primeiro um projeto/);
    await expect(saveLpu(proj, { ...n, items: [] })).rejects.toThrow(/nenhum artigo/);
    expect(await measureDb.projDocs.count()).toBe(0);
  });

  it('sem rede fica guardada, por enviar; sem a migração 0022 nada falha', async () => {
    await saveLpu(proj, { file: file('v1'), items: [art('a1', '1.1', 0.45), art('a2', '1.2', 2)], links: { a1: ['lbc-012|'] } });
    expect(await getLpu(proj)).toMatchObject({ syncRev: null, data: { file: { name: 'lpu.csv', size: 2 }, links: { a1: ['lbc-012|'] } } });
    expect((await docsCounts()).pending).toBe(1);
    expect(await sync()).toMatchObject({ sent: 0, unavailable: true });
    expect(isDocsUnavailable()).toBe(true);
    expect((await get()).opId).toBeTruthy();
    await applyMigration(db, '0022_documentos.sql');
    expect(await sync()).toMatchObject({ sent: 1, unavailable: false });
    expect(isDocsUnavailable()).toBe(false);
    expect(await get()).toMatchObject({ syncRev: 1, opId: null, sent: [] });
    remoteProj = (await measureDb.projects.get(proj))!.remoteId!;
    expect(await sync()).toMatchObject({ sent: 0, received: 0, conflicts: 0 });
  });

  it('a gestão recebe a lista e o original; quem não vê preços não recebe nada', async () => {
    await q(A, 'rm.add_member($1, $2, $3)', [remoteProj, `${B}@teste.invalid`, 'editor']);
    await q(A, 'rm.add_member($1, $2, $3)', [remoteProj, `${C}@teste.invalid`, 'editor']);
    await q(A, 'rm.prod_set_functions($1, $2, $3)', [remoteProj, B, ['responsavel_obra']]);
    const r = await api(B).pull({});
    expect(r.docs[0].data.items[0].price).toBe(0.45);
    expect((await api(B).fileGet(remoteProj, r.docs[0].data.file.hash))!.name).toBe('lpu.csv');
    expect(await api(C).pull({})).toEqual({ projects: [], docs: [] });
  });

  it('resposta perdida: repetir o envio não duplica nem inventa um conflito', async () => {
    await editLpu(proj, 'preço', (d) => void (d.items[0].price = 0.5));
    await sync(A, { save: async (...a) => (await api(A).save(...a), Promise.reject(new TypeError('sem rede'))) }).catch(() => {});
    expect((await get()).opId).toBeTruthy();
    expect(await sync()).toMatchObject({ conflicts: 0 });
    expect(await get()).toMatchObject({ syncRev: 2, opId: null, conflict: null });
  });

  it('duas pessoas ao mesmo tempo: nada se sobrepõe e a versão posta de lado fica guardada', async () => {
    await colleague(0.6);
    await editLpu(proj, 'associação', (d) => void (d.links.a2 = ['man-bus|']));
    expect(await sync()).toMatchObject({ conflicts: 1 });
    expect((await get()).conflict).toMatchObject({ updatedBy: 'Bruno (teste)', rev: 3 });
    await expect(editLpu(proj, 'x', (d) => void (d.items[0].price = 9))).rejects.toThrow(/duas versões/);
    await keepMyDoc(docId(proj));
    expect(await sync()).toMatchObject({ sent: 1, conflicts: 0 });
    expect((await api(B).pull({})).docs[0]).toMatchObject({ rev: 4, data: { links: { a2: ['man-bus|'] } } });
    // e ao contrário: fica a do colega
    await colleague(0.7);
    await editLpu(proj, 'preço', (d) => void (d.items[0].price = 0.8));
    await sync();
    await useServerDoc(docId(proj));
    expect(await get()).toMatchObject({ syncRev: 5, opId: null, data: { items: [{ price: 0.7 }] } });
    const kept = (await measureDb.projDocLog.toArray()).filter((l) => l.discarded).map((l) => l.discarded!.items[0].price);
    expect(kept.sort()).toEqual([0.6, 0.8]);
  });

  it('lista nova: os artigos iguais mantêm as marcações; retirar e repor', async () => {
    await saveLpu(proj, { file: file('v2'), items: [art('a1', '9', 5), art('a2', '1.1', 0.9)], links: { a1: ['man-stop-160|'] } });
    const d = await get();
    expect(d.data.items.map((i) => [i.id, i.code])).toEqual([['a2', '9'], ['a1', '1.1']]);
    expect(d.data.links).toMatchObject({ a2: ['man-stop-160|'] });
    await setLpuRemoved(proj, true);
    expect(await getLpu(proj)).toBeUndefined();
    await setLpuRemoved(proj, false);
    await sync();
    expect((await api(B).pull({})).docs[0].data.items).toHaveLength(2);
  });

  it('o original vem da base central quando não está no aparelho', async () => {
    const d = await get();
    await measureDb.projFiles.clear();
    await expect(originalFile(d, undefined)).rejects.toThrow(/não está neste aparelho/);
    expect(new TextDecoder().decode((await originalFile(d, api(A))).bytes)).toBe('v2');
    expect(await measureDb.projFiles.count()).toBe(1);
  });

  it('a cópia de segurança leva a lista, o histórico e o original', async () => {
    const f = await createBackupFile({ photos: true });
    const before = await get();
    for (const t of [measureDb.projDocs, measureDb.projFiles, measureDb.projDocLog]) await t.clear();
    const r = await restoreBackupFile(f.blob);
    expect(r.docsAdded).toBe(1);
    expect(await get()).toEqual(before);
    expect(new TextDecoder().decode((await measureDb.projFiles.toArray())[0].bytes)).toBe('v2');
    expect(await measureDb.projDocLog.count()).toBeGreaterThan(3);
    expect((await restoreBackupFile(f.blob)).docsAdded).toBe(0);
  });

  it('quem deixa de ver os preços deixa de os ter no aparelho', async () => {
    const p = (await measureDb.projects.get(proj))!;
    expect(seesPrices(p, undefined)).toBe(true);
    expect(seesPrices({ ...p, role: 'editor' }, { mine: ['encarregado'] })).toBe(false);
    expect(seesPrices({ ...p, role: 'editor' }, { mine: ['administrativo'] })).toBe(true);
    await sync(); // nada por enviar
    await asAdmin(db);
    await db.query('update rm.project_members set role = $1 where user_id = $2', ['editor', A]).catch(() => {});
    const real = await api(A).pull({});
    const r = await sync(A, { pull: async () => ({ ...real, projects: [], docs: [] }) });
    expect(r.refused).toBe(0);
    expect(await measureDb.projDocs.count()).toBe(0);
    expect(await measureDb.projFiles.count()).toBe(0);
    expect(await measureDb.projDocLog.count()).toBe(0);
  });
});
