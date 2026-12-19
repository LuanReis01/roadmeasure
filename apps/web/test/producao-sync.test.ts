/** Produção: registos no aparelho e sincronização real contra as migrações reais (PGlite). Dados FICTÍCIOS. */
import './browser-env';
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb } from '../src/features/measure/db';
import { setUserName } from '../src/features/pk/identity';
import { ensureCatalog, listCatalog } from '../src/features/producao/catalogRepo';
import { addLine, addToSheet, cancelSubmit, createDoc, deleteDoc, docLines, docNumber, keepMine, removeLine, requestSubmit, restoreDoc, saveData, updateLine, useServerVersion } from '../src/features/producao/docRepo';
import { newLine, totals } from '../src/features/producao/model';
import { placeholderPng } from '../src/features/producao/placeholderPng';
import { prodCounts } from '../src/features/producao/prodSync';
import { createProject } from '../src/features/measure/projects';
import { RemoteError, type Remote } from '../src/features/sync/remote';
import { syncOnce } from '../src/features/sync/syncEngine';

const A = '00000000-0000-4000-8000-0000000016a1';
const B = '00000000-0000-4000-8000-0000000016b1';
let db: PGlite;
let proj = '';
let remoteProj = '';

async function q<T>(uid: string, sql: string, p: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  try {
    return (await db.query<{ r: T }>(`select ${sql} r`, p)).rows[0].r;
  } catch (e) {
    throw new RemoteError((e as Error).message, 400, (e as { code?: string }).code);
  }
}
type Api = NonNullable<Remote['production']>;
const api = (uid: string): Api => ({
  catalogPull: (s) => q(uid, 'rm.paint_catalog_pull($1)', [s]),
  catalogHistory: (i) => q(uid, 'rm.paint_catalog_history($1)', [i]),
  catalogSave: (i, b, r) => q(uid, 'rm.paint_catalog_save($1::jsonb, $2, $3)', [JSON.stringify(i), b, r]),
  imageGet: (h) => q(uid, 'rm.paint_image_get($1)', [h]),
  imagePut: (i) => q(uid, 'rm.paint_image_put($1,$2,$3,$4,$5,$6,$7,$8)', [i.hash, i.mime, i.data, i.png, i.width, i.height, i.origin, i.source]),
  pull: (p, s) => q(uid, 'rm.prod_pull($1, $2)', [p, s]),
  save: (d, b, o, r) => q(uid, 'rm.prod_save($1::jsonb, $2, $3, $4)', [JSON.stringify(d), b, o, r]),
  transition: (d, a, v, n, r) => q(uid, 'rm.prod_transition($1,$2,$3,$4,$5)', [d, a, v, n, r]),
  history: (d) => q(uid, 'rm.prod_history($1)', [d]),
  saveSettings: (p, d) => q(uid, 'rm.prod_settings_save($1, $2::jsonb)', [p, JSON.stringify(d)]),
  setFunctions: (p, u, f) => q(uid, 'rm.prod_set_functions($1, $2, $3)', [p, u, f]),
});
const remote = (uid: string, production: Partial<Api> = {}): Remote => ({
  push: (ops) => q(uid, 'rm.sync_push($1::jsonb)', [JSON.stringify(ops)]),
  pull: (since, project = null) => q(uid, 'rm.sync_pull($1, $2)', [since, project]),
  myProjects: () => q(uid, 'rm.my_projects()'),
  production: { ...api(uid), ...production },
});
const sync = (uid = A, p?: Partial<Api>) => syncOnce(remote(uid, p), uid).then((r) => r.production);
const line = async (id: string, qty: number) => newLine((await listCatalog()).find((c) => c.id === id)!, { qty, by: 'Ana' });
const get = async (id: string) => (await measureDb.prodDocs.get(id))!;
/** Alteração feita por um colega, diretamente no servidor. */
async function colleague(id: string, patch: object) {
  const d = await get(id);
  const cur = (await q<{ docs: { id: string; rev: number; data: object }[] }>(B, 'rm.prod_pull($1, 0, 200)', [remoteProj])).docs.find((x) => x.id === id)!;
  return api(B).save({ id, projectId: remoteProj, kind: d.kind, deletedAt: null, data: { ...cur.data, ...patch } }, cur.rev, randomUUID(), '');
}

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Ana (teste)');
  await createUser(db, B, 'Bruno (teste)');
  setUserName('Ana (teste)');
  await measureDb.open();
  await ensureCatalog();
  proj = (await createProject('Empreitada fictícia')).id;
}, 120000);

describe('produção no aparelho e na base central', () => {
  let folha = '';

  it('sem rede: cria, mede e pede a submissão; nada é dado como submetido', async () => {
    const d = await createDoc(proj, 'folha', { date: '2026-12-18' });
    folha = d.id;
    await expect(requestSubmit(folha)).rejects.toThrow(/ainda não tem medições/);
    await addLine(folha, await line('lbc-010', 100));
    const l = await line('man-seta6-simples', 2);
    await addLine(folha, l);
    await updateLine(folha, l.id, { qty: 3, zone: 'km 2' });
    expect(totals((await get(folha)).data.lines).total).toBe(14.2);
    await requestSubmit(folha, 'pronto');
    const cur = await get(folha);
    expect(cur.status).toBe('rascunho');
    expect(docNumber(cur)).toBe('n.º por atribuir');
    await expect(saveData(folha, (x) => ({ ...x, local: 'z' }))).rejects.toThrow(/anule a submissão/);
    expect((await prodCounts()).pending).toBe(1);
  });

  it('sem a migração 0015: o resto sincroniza e tudo fica guardado por enviar', async () => {
    const missing = () => Promise.reject(new RemoteError('Could not find the function', 404, 'PGRST202'));
    expect(await sync(A, { catalogPull: missing })).toMatchObject({ unavailable: true, sent: 0 });
    expect((await get(folha)).opId).toBeTruthy();
  });

  it('resposta perdida: ao repetir não duplica; a submissão segue depois do conteúdo', async () => {
    const lost: Partial<Api> = { save: async (...a) => (await api(A).save(...a), Promise.reject(new TypeError('Failed to fetch'))) };
    await expect(sync(A, lost)).rejects.toThrow(/fetch/);
    expect((await get(folha)).status).toBe('rascunho');
    expect(await sync()).toMatchObject({ sent: 1, submitted: 1, conflicts: 0 });
    const d = await get(folha);
    expect(d).toMatchObject({ status: 'submetido', opId: null, pendingSubmit: null, no: 1 });
    expect(docNumber(d)).toBe('FM-0001');
    await asAdmin(db);
    expect((await db.query<{ n: number }>('select count(*)::int n from rm.prod_docs')).rows[0].n).toBe(1);
    expect(await sync()).toMatchObject({ sent: 0, submitted: 0, conflicts: 0 });
    await expect(addLine(folha, await line('lbc-010', 1))).rejects.toThrow(/não pode ser alterado/);
  });

  it('resposta perdida e alterado entretanto: continua a partir da sua própria gravação', async () => {
    const d = await createDoc(proj, 'folha');
    const lost: Partial<Api> = { save: async (...a) => (await api(A).save(...a), Promise.reject(new TypeError('Failed to fetch'))) };
    await expect(sync(A, lost)).rejects.toThrow();
    await saveData(d.id, (x) => ({ ...x, local: 'EN1' }));
    expect(await sync()).toMatchObject({ sent: 1, conflicts: 0 });
    expect(await get(d.id)).toMatchObject({ syncRev: 2, opId: null, conflict: null });
  });

  it('conflito com um colega: nada se sobrepõe; pode ficar qualquer das versões e a outra não se perde', async () => {
    remoteProj = (await measureDb.projects.get(proj))!.remoteId!;
    await q(A, 'rm.add_member($1, $2, $3)', [remoteProj, `${B}@teste.invalid`, 'editor']);
    const d = await createDoc(proj, 'folha');
    await sync();
    await colleague(d.id, { local: 'do colega' });
    await saveData(d.id, (x) => ({ ...x, local: 'meu' }));
    expect(await sync()).toMatchObject({ conflicts: 1 });
    expect((await get(d.id)).data.local).toBe('meu');
    expect((await get(d.id)).conflict?.data.local).toBe('do colega');
    expect((await prodCounts()).conflicts).toBe(1);
    await keepMine(d.id);
    await sync();
    const h = await api(A).history(d.id);
    expect(h.revisions.map((r) => r.data.local).slice(0, 2)).toEqual(['meu', 'do colega']);

    await colleague(d.id, { local: 'outra vez' });
    await saveData(d.id, (x) => ({ ...x, local: 'segunda minha' }));
    await sync();
    await useServerVersion(d.id);
    expect(await get(d.id)).toMatchObject({ conflict: null, opId: null, data: { local: 'outra vez' } });
    const log = await measureDb.prodLog.where('docId').equals(d.id).toArray();
    expect(log.find((x) => x.discarded)?.discarded?.local).toBe('segunda minha');
    await sync();
  });

  it('diário com folha associada: a produção conta uma vez', async () => {
    const f = await createDoc(proj, 'folha');
    await addLine(f.id, await line('lbc-010', 100));
    const g = await createDoc(proj, 'diario');
    await addLine(g.id, await line('lbc-012', 100));
    await saveData(g.id, (x) => ({ ...x, folhas: [f.id] }));
    expect(await sync()).toMatchObject({ sent: 2, refused: 0 }); // a folha vai primeiro
    const all = await measureDb.prodDocs.toArray();
    const t = docLines(await get(g.id), [...all, ...all]);
    expect(totals(t.every).total).toBe(22);
    expect(totals(t.own).total).toBe(12);
    await asAdmin(db);
    expect((await db.query<{ a: string }>('select sum(area_m2)::text a from rm.prod_lines where doc_id = any($1)', [[f.id, g.id]])).rows[0].a).toBe('22.00');
  });

  it('eliminar e repor; anular o pedido; linha retirada fica no histórico', async () => {
    const d = await createDoc(proj, 'folha');
    const l = await line('lbc-010', 5);
    await addLine(d.id, l);
    await requestSubmit(d.id);
    await expect(deleteDoc(d.id)).rejects.toThrow(/cancele-o/);
    await cancelSubmit(d.id);
    await removeLine(d.id, l.id);
    expect((await measureDb.prodLog.where('docId').equals(d.id).toArray()).flatMap((x) => x.changes).join()).toMatch(/Medição retirada/);
    await deleteDoc(d.id);
    await sync();
    expect((await get(d.id)).deletedAt).toBeTruthy();
    await restoreDoc(d.id);
    await sync();
    expect((await get(d.id)).deletedAt).toBeNull();
    await expect(deleteDoc(folha)).rejects.toThrow(/cancele-o/);
  });

  it('a imagem do catálogo chega aos aparelhos; a medição antiga mantém a referência antiga', async () => {
    const b64 = Buffer.from(placeholderPng()).toString('base64');
    const raw = Buffer.from(placeholderPng());
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', raw)).toString('hex');
    await asAdmin(db);
    await db.query('select rm.set_catalog_manager($1)', [`${A}@teste.invalid`]);
    const c = (await listCatalog()).find((x) => x.id === 'man-seta6-simples')!;
    await api(A).imagePut({ hash, mime: 'image/png', data: b64, png: b64, width: 160, height: 120, origin: 'empresa', source: 'Ensaio' });
    await api(A).catalogSave({ ...c, images: [{ label: '', hash }], factor: 1.5 }, 1, 'ensaio');
    expect(await sync()).toMatchObject({ catalog: 1, images: 1 });
    expect(Buffer.from((await measureDb.paintImages.get(hash))!.png).equals(raw)).toBe(true);
    expect((await line('man-seta6-simples', 1)).factor).toBe(1.5);
    const old = (await get(folha)).data.lines.find((l) => l.elementId === 'man-seta6-simples')!;
    expect([old.factor, old.imageHash, old.catalogVersion]).toEqual([1.4, null, 1]);
  });

  it('outro aparelho recebe tudo, com estados e funções; recusa do servidor fica visível', async () => {
    await measureDb.prodDocs.clear();
    await measureDb.prodSettings.clear();
    const r = await sync(B);
    expect(r.received).toBeGreaterThanOrEqual(5);
    expect((await get(folha)).events.map((e) => e.action)).toEqual(['criar', 'submeter']);
    expect((await measureDb.prodSettings.get(proj))?.people).toHaveLength(2);
    const d = await createDoc(proj, 'folha');
    await addLine(d.id, { ...(await line('lbc-010', 1)), factor: 9 });
    expect(await sync(B)).toMatchObject({ refused: 1 });
    expect((await get(d.id)).syncError).toMatch(/não corresponde/);
    expect((await get(d.id)).opId).toBeTruthy();
  });
});

describe('Pinturas: medições feitas no mapa', () => {
  it('a ligação à medida, a configuração e os campos novos do diário chegam à base central e voltam iguais', async () => {
    // a folha que o teste anterior deixou recusada não faz parte deste
    await measureDb.prodDocs.filter((x) => !!x.syncError).delete();
    const measurementId = randomUUID();
    const { docId } = await addToSheet(proj, { ...(await line('lbc-010', 100)), measurementId, position: 'eixo', partOf: 250 });
    const d = await createDoc(proj, 'diario');
    await saveData(d.id, (x) => ({ ...x, tipoPintura: 'spray', equipa: [{ id: 'e', nome: 'Rui', funcao: '', entrada: '', saida: '', pausaMin: 0, obs: 'nota' }], meios: [{ id: 'm', tipo: 'ferramenta', nome: 'Rolo', horas: 1, avaria: '', obs: '' }] }));
    const before = [await get(docId), await get(d.id)].map((x) => x.data);
    expect(before[1].folhas).toContain(docId);
    await sync();
    expect([(await get(docId)).syncError, (await get(d.id)).syncError]).toEqual([null, null]);
    const srv = await q<{ docs: { id: string; data: object }[] }>(B, 'rm.prod_pull($1, 0, 200)', [remoteProj]);
    expect([docId, d.id].map((id) => srv.docs.find((x) => x.id === id)!.data)).toEqual(before);
    // repetir a sincronização não duplica nem altera
    await sync();
    expect([await get(docId), await get(d.id)].map((x) => x.data)).toEqual(before);
    expect((await get(docId)).opId).toBeNull();
  });
});
