/** Medir antes da primeira sincronização: os fatores são os atuais e o servidor aceita-os. Migrações reais (PGlite). Dados FICTÍCIOS. */
import './browser-env';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, expect, it } from 'vitest';
import { asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb } from '../src/features/measure/db';
import { createProject } from '../src/features/measure/projects';
import { setUserName } from '../src/features/pk/identity';
import { applyCatalog, CATALOG_CURSOR, ensureCatalog, listCatalog } from '../src/features/producao/catalogRepo';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { addLine, createDoc } from '../src/features/producao/docRepo';
import { lineArea, newLine } from '../src/features/producao/model';
import { RemoteError, type Remote } from '../src/features/sync/remote';
import { syncOnce } from '../src/features/sync/syncEngine';

const A = '00000000-0000-4000-8000-0000000046d1';
let db: PGlite;
async function q<T>(sql: string, p: unknown[] = []): Promise<T> {
  await asUser(db, A);
  try {
    return (await db.query<{ r: T }>(`select ${sql} r`, p)).rows[0].r;
  } catch (e) {
    throw new RemoteError((e as Error).message, 400, (e as { code?: string }).code);
  }
}
const remote = {
  push: (ops) => q('rm.sync_push($1::jsonb)', [JSON.stringify(ops)]),
  pull: (s, p = null) => q('rm.sync_pull($1, $2)', [s, p]),
  myProjects: () => q('rm.my_projects()'),
  production: {
    catalogPull: (s) => q('rm.paint_catalog_pull($1)', [s]),
    imageGet: (h) => q('rm.paint_image_get($1)', [h]),
    pull: (p, s) => q('rm.prod_pull($1, $2)', [p, s]),
    save: (d, b, o, r) => q('rm.prod_save($1::jsonb, $2, $3, $4)', [JSON.stringify(d), b, o, r]),
  },
} as Remote;
const item = async (id: string) => (await listCatalog()).find((c) => c.id === id)!;
/** Volta a ser um aparelho que nunca recebeu o catálogo. */
const fresh = async () => {
  localStorage.removeItem(CATALOG_CURSOR);
  await measureDb.paintCatalog.clear();
};

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Ana');
  setUserName('Ana');
  await measureDb.open();
}, 120000);

it('raias: 90 m² de área envolvente dão 20 m² pintados (÷ 4,5), também num aparelho que nunca sincronizou', async () => {
  await fresh();
  await ensureCatalog();
  expect(lineArea(newLine(await item('man-raias-030'), { qty: 90, by: 'Ana' }))).toBeCloseTo(20, 6);
  // os tipos que juntavam várias larguras já não se oferecem
  expect((await item('lbm')).active).toBe(false);
  expect(await item('lbm-010-2-5')).toMatchObject({ active: true });
});

it('aparelho com o catálogo da versão anterior: atualiza-se sem rede; depois de sincronizar, só manda a base central', async () => {
  await fresh();
  await measureDb.paintCatalog.bulkPut(CATALOG_SEED);
  await ensureCatalog();
  expect((await item('man-raias-030')).factor).toBeCloseTo(1 / 4.5, 6);

  const own = { ...(await item('man-raias-030')), version: 1, factor: 0.5 };
  await applyCatalog([own], true); // catálogo inteiro da base central, com outra decisão
  localStorage.setItem(CATALOG_CURSOR, '10');
  await ensureCatalog();
  expect(await item('man-raias-030')).toMatchObject({ version: 1, factor: 0.5 });
});

it('o que se mediu antes é aceite pelo servidor, mesmo que lá o elemento tenha outro número de versão', async () => {
  await fresh();
  await ensureCatalog();
  const p = await createProject('Empreitada fictícia');
  const doc = await createDoc(p.id, 'folha');
  await addLine(doc.id, newLine(await item('man-raias-030'), { qty: 90, by: 'Ana' }));
  await addLine(doc.id, newLine(await item('lbt-010-2-5'), { qty: 10, by: 'Ana' }));
  await asAdmin(db);
  await db.query("update rm.paint_catalog set version = 7 where id = 'lbt-010-2-5'");
  await db.query("insert into rm.paint_catalog_versions (id, version, data, reason) select id, 7, data, 'ensaio' from rm.paint_catalog where id = 'lbt-010-2-5'");
  await db.query("delete from rm.paint_catalog_versions where id = 'lbt-010-2-5' and version < 7").catch(() => undefined);
  expect((await syncOnce(remote, A)).production).toMatchObject({ sent: 1, refused: 0 });
  const saved = (await measureDb.prodDocs.get(doc.id))!;
  expect(saved.syncError).toBeNull();
  expect(saved.data.lines.map((l) => [l.elementId, l.catalogVersion, l.qty])).toEqual([['man-raias-030', 2, 90], ['lbt-010-2-5', 7, 10]]);
});
