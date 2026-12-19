/** Migrações 0017 e 0018 (fatores da folha de medições da empresa) sobre a 0015 e a 0016 reais, em PGlite. Dados FICTÍCIOS. */
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../../apps/web/src/features/producao/catalogSeed';
import { factorValue } from '../../apps/web/src/features/producao/folhaModelo';
import { ADDED_ROWS, MODEL_ROWS } from '../../apps/web/src/features/producao/folhaModelo/linhas';
import { lineArea, newLine, type CatalogItem } from '../../apps/web/src/features/producao/model';
import { applyMigration, asAdmin, asUser, createDb, createUser } from './pg';

const FILE = '0017_fatores_folha.sql';
const DONO = '00000000-0000-4000-8000-0000000017a0';
let db: PGlite;
let before: CatalogItem[] = [];
let after: CatalogItem[] = [];
async function call<T>(sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, DONO);
  return (await db.query<{ r: T }>(`select ${sql} as r`, params)).rows[0].r;
}
const pull = async () => (await call<{ items: CatalogItem[] }>('rm.paint_catalog_pull(0)')).items;
const now = (id: string) => after.find((c) => c.id === id)!;

beforeAll(async () => {
  db = await createDb('0016');
  await createUser(db, DONO, 'Dono');
  await asAdmin(db);
  await db.query('select rm.set_catalog_manager($1)', [`${DONO}@teste.invalid`]);
  const c = (await pull()).find((x) => x.id === 'lbt-010-2-5')!;
  await call('rm.paint_catalog_save($1::jsonb, 1, $2)', [JSON.stringify({ ...c, factor: 0.03 }), 'ensaio']);
  before = await pull();
  await applyMigration(db, FILE);
  after = await pull();
}, 120000);

describe('0017: fatores da folha de medições', () => {
  it('o catálogo calcula o mesmo que a folha, linha a linha', () => {
    for (const r of [...MODEL_ROWS, ...ADDED_ROWS].filter((x) => x.id && x.id !== 'lbt-010-2-5' && x.id !== 'man-bandas')) {
      const f = factorValue(r.f)!;
      expect(now(r.id).factor, r.id).toBeCloseTo(r.div ? 1 / f : f, 9);
    }
    expect(lineArea(newLine(now('man-raias-030'), { qty: 90, by: 'X' }))).toBe(20);
    expect(lineArea(newLine(now('lbt-010-2.5-1'), { qty: 1000, by: 'X' }))).toBeCloseTo(71.428571, 6);
    expect(now('man-triangulo-322').name).toBe('Triângulo de cedência — H = 6,00 m');
  });

  it('só muda o fator e a designação; o que o gestor já mudou fica', () => {
    const changed = after.filter((c) => c.version !== before.find((b) => b.id === c.id)!.version);
    expect(changed).toHaveLength(30);
    for (const c of changed) {
      const b = before.find((x) => x.id === c.id)!;
      expect({ ...c, version: 0, factor: 0, name: '', updatedAt: '', updatedBy: '' }).toEqual({ ...b, version: 0, factor: 0, name: '', updatedAt: '', updatedBy: '' });
    }
    expect(now('lbt-010-2-5')).toMatchObject({ factor: 0.03, version: 2 });
    expect(after).toHaveLength(CATALOG_SEED.length);
  });

  it('fica no histórico, e repetir não faz nada', async () => {
    const h = await call<{ version: number; factor: number }[]>('rm.paint_catalog_history($1)', ['man-raias-050']);
    expect(h.at(-1)!.factor).toBe(2.67);
    await applyMigration(db, FILE);
    expect((await pull()).map((c) => [c.id, c.version])).toEqual(after.map((c) => [c.id, c.version]));
  });
});

describe('0018: bandas cromáticas a dobrar', () => {
  it('muda só as bandas, uma vez, e guarda o histórico', async () => {
    await applyMigration(db, '0018_bandas_a_dobrar.sql');
    await applyMigration(db, '0018_bandas_a_dobrar.sql');
    const last = await pull();
    const b = last.find((c) => c.id === 'man-bandas')!;
    expect(b).toMatchObject({ factor: 2, version: now('man-bandas').version + 1, name: 'Bandas cromáticas (contam a dobrar)', code: 'M20', unit: 'm²' });
    expect(lineArea(newLine(b, { qty: 10, by: 'X' }))).toBe(20);
    expect(last.filter((c) => c.version !== now(c.id).version)).toHaveLength(1);
  });
});
