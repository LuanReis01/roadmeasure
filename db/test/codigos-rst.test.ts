/** Migração 0016 (códigos do RST) sobre a 0015 real, em PGlite. Dados FICTÍCIOS. */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../../apps/web/src/features/producao/catalogSeed';
import { newLine, type Bars, type CatalogItem } from '../../apps/web/src/features/producao/model';
import { applyMigration, asAdmin, asUser, createDb, createUser } from './pg';

const FILE = '0016_codigos_rst.sql';
const DONO = '00000000-0000-4000-8000-0000000016a0';
let db: PGlite;
let after: CatalogItem[] = [];
const proj = randomUUID();

async function call<T>(sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, DONO);
  return (await db.query<{ r: T }>(`select ${sql} r`, params)).rows[0]?.r as T;
}
const pull = async (since = 0) => (await call<{ items: CatalogItem[] }>('rm.paint_catalog_pull($1)', [since])).items;
const seed = (id: string) => CATALOG_SEED.find((c) => c.id === id)!;
const now = (id: string) => after.find((c) => c.id === id)!;
const saveLine = (c: CatalogItem, bars?: Bars) =>
  call<{ status: string }>('rm.prod_save($1::jsonb, $2, $3, $4)', [JSON.stringify({
    id: randomUUID(), projectId: proj, kind: 'folha', deletedAt: null,
    data: { number: '', date: '2026-12-19', cliente: '', local: '', centroCusto: '', chefe: 'X', responsavel: '', notes: '', lines: [newLine(c, { qty: 2, by: 'X', bars })], photos: [], folhas: [], equipa: [], meios: [], materiais: [], textos: {} },
  }), null, randomUUID(), '']);

beforeAll(async () => {
  db = await createDb('0015');
  await createUser(db, DONO, 'Dono');
  await call('rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id: proj, base_rev: null, data: { name: 'Empreitada fictícia' } }])]);
  await asAdmin(db);
  await db.query('select rm.set_catalog_manager($1)', [`${DONO}@teste.invalid`]);
  // quem gere o catálogo já mudou o código de um elemento e o fator de outro
  await call('rm.paint_catalog_save($1::jsonb, 1, $2)', [JSON.stringify({ ...seed('man-bus'), code: 'X1' }), '']);
  await call('rm.paint_catalog_save($1::jsonb, 1, $2)', [JSON.stringify({ ...seed('man-bandas'), factor: 1.5 }), 'ensaio']);
  await applyMigration(db, FILE);
  after = await pull();
}, 120000);

describe('0016: códigos do RST', () => {
  it('muda só os códigos: fatores, unidades, grupos e imagens ficam iguais', () => {
    expect(after).toHaveLength(CATALOG_SEED.length);
    const changed = after.filter((c) => c.code !== seed(c.id).code && c.id !== 'man-bus');
    expect(changed).toHaveLength(23);
    for (const c of after) {
      const s = seed(c.id);
      if (c.id !== 'man-bandas') expect(c.factor, c.id).toBe(s.factor);
      expect([c.unit, c.type, c.group, c.images, c.source, c.order]).toEqual([s.unit, s.type, s.group, s.images, s.source, s.order]);
      if (c.id !== 'man-guia-m18') expect(c.name).toBe(s.name);
    }
    expect(now('man-guia-m18')).toMatchObject({ code: 'M19', name: 'Linhas de guia (M19 — 0,10 a 0,15 m)', version: 2 });
    expect([now('guia-cont-010').code, now('guia-dent-025').code, now('man-yellow-box').code, now('man-stop-400').code, now('man-simbolos').code]).toEqual(['M19', 'M19', 'M17b', 'M8a', '']);
    expect(now('lbc-010').version).toBe(1);
  });

  it('cada código só fica em marcações do seu significado no RST', () => {
    const using = (code: string) => after.filter((c) => c.code.split(' / ').includes(code)).map((c) => c.id.replace(/-\d+$/, '')).filter((x, i, l) => l.indexOf(x) === i);
    expect(using('M4')).toEqual([]);
    expect(using('M5')).toEqual(['lbtd']);
    expect(using('M6')).toEqual(['lbta']);
    expect(using('M18')).toEqual([]);
    expect(using('M19').sort()).toEqual(['guia-cont', 'guia-dent', 'man-guia-m18']);
    expect(using('M20')).toEqual(['man-bandas']);
    expect(using('M21')).toEqual([]);
  });

  it('respeita o que já foi mudado por quem gere o catálogo', () => {
    expect(now('man-bus')).toMatchObject({ code: 'X1', version: 2 });
    expect(now('man-bandas')).toMatchObject({ code: 'M20', factor: 1.5, version: 3 });
  });

  it('fica no histórico com o motivo, e repetir não faz nada', async () => {
    const h = await call<{ version: number; reason: string }[]>('rm.paint_catalog_history($1)', ['lbtd']);
    expect(h.map((x) => [x.version, x.reason])).toEqual([[2, 'Código conforme o RST em vigor (migração 0016)'], [1, 'Catálogo inicial']]);
    await applyMigration(db, FILE);
    await applyMigration(db, '0015_producao.sql');
    expect(await pull()).toEqual(after);
  });

  it('aceita medições da versão antiga (aparelhos por sincronizar) e da nova', async () => {
    expect((await saveLine(seed('lbtd'))).status).toBeTruthy();
    expect((await saveLine(now('lbtd'))).status).toBeTruthy();
  });

  it('passadeira por quantidade × comprimento: a base central guarda a conta e os m²', async () => {
    const { status } = await saveLine(now('man-passadeiras'), { n: 6, length: 4, width: 0.5 });
    expect(status).toBeTruthy();
    await asAdmin(db);
    const q = await db.query<{ qty: string; bars: Bars }>(`select l.qty, x -> 'bars' as bars from rm.prod_lines l join rm.prod_docs d on d.id = l.doc_id, jsonb_array_elements(d.data -> 'lines') x where l.element_id = 'man-passadeiras'`);
    expect(q.rows.map((r) => [Number(r.qty), r.bars])).toEqual([[12, { n: 6, length: 4, width: 0.5 }]]);
  });

  it('sem a 0015, explica o que falta e não altera nada', async () => {
    const d = await createDb('0014');
    await expect(applyMigration(d, FILE)).rejects.toThrow(/0015/);
  }, 120000);
});
