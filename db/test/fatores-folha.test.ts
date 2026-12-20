/** Migrações 0017 a 0020 (fatores da folha de medições da empresa) sobre a 0015 e a 0016 reais, em PGlite. Dados FICTÍCIOS. */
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
    for (const r of [...MODEL_ROWS, ...ADDED_ROWS].filter((x) => x.id && !['lbt-010-2-5', 'man-bandas', 'man-inscricao-160', 'man-stop-400'].includes(x.id) && before.some((b) => b.id === x.id))) {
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

describe('0019: tipos que a folha não tem', () => {
  const OLD = ['bus', 'lbm', 'lbta', 'lbtd', 'man-guia-m18'];
  let prev: CatalogItem[] = [];
  let last: CatalogItem[] = [];
  const at = (id: string) => last.find((c) => c.id === id)!;
  beforeAll(async () => {
    prev = await pull();
    await applyMigration(db, '0019_fatores_por_tipo.sql');
    last = await pull();
  });

  it('todo o catálogo calcula o mesmo que a folha', () => {
    const rows = [...MODEL_ROWS, ...ADDED_ROWS].filter((r) => r.id && r.id !== 'man-passadeiras-barra');
    expect(last.map((c) => c.id).sort()).toEqual(rows.map((r) => r.id).sort());
    for (const r of rows.filter((x) => x.id !== 'lbt-010-2-5')) {
      const f = factorValue(r.f)!;
      expect(at(r.id).factor, r.id).toBeCloseTo(r.div ? 1 / f : f, 9);
      expect(at(r.id).unit, r.id).toBe(r.unit);
    }
  });

  it('cada fator novo é largura × traço ÷ (traço + espaço), mais a linha contínua na mista e a dobrar na dupla', () => {
    const novos = last.filter((c) => !prev.some((p) => p.id === c.id));
    expect(novos).toHaveLength(28);
    for (const c of novos) {
      const [t, e] = c.ratio ? c.ratio.replace(' cm', '').split('/').map((v) => Number(v.replace(',', '.'))) : [1, 0];
      const dash = (c.width! * t) / (t + e);
      expect(c.factor, c.id).toBeCloseTo(c.group === 'LBM' ? c.width! + dash : c.group === 'LBTd' ? 2 * dash : dash, 9);
      expect(c, c.id).toMatchObject({ active: true, version: 1, unit: 'ml' });
      expect(c.name).toContain(c.width!.toFixed(2).replace('.', ','));
    }
  });

  it('inscrições por letra, STOP de 4,00 m e os elementos antigos inativos', () => {
    expect(lineArea(newLine(at('man-inscricao-160'), { qty: 4, by: 'X' }))).toBeCloseTo(at('man-stop-160').factor!, 9);
    expect(lineArea(newLine(at('man-inscricao-160'), { qty: 3, by: 'X' }))).toBeCloseTo(at('man-bus').factor!, 9);
    expect(at('man-stop-400').factor).toBe(3.67);
    expect(last.filter((c) => !c.active).map((c) => c.id).sort()).toEqual(OLD);
    const changed = last.filter((c) => prev.some((p) => p.id === c.id && p.version !== c.version)).map((c) => c.id).sort();
    expect(changed).toEqual([...OLD, 'man-inscricao-160', 'man-stop-400'].sort());
  });

  it('repetir não faz nada', async () => {
    await applyMigration(db, '0019_fatores_por_tipo.sql');
    expect((await pull()).map((c) => [c.id, c.version])).toEqual(last.map((c) => [c.id, c.version]));
  });
});

describe('0020: passadeira contada por barras', () => {
  it('acrescenta a nova, esclarece a outra e não mexe em mais nada; repetir não faz nada', async () => {
    const prev = await pull();
    await applyMigration(db, '0020_passadeira_barras.sql');
    const last = await pull();
    const barra = last.find((c) => c.id === 'man-passadeiras-barra')!;
    expect(barra).toMatchObject({ version: 1, factor: 1.5, unit: 'un', type: 'manual', group: 'Passadeiras', code: 'M11', active: true });
    expect(lineArea(newLine(barra, { qty: 7, by: 'X' }))).toBe(10.5);
    const row = MODEL_ROWS.find((r) => r.id === barra.id)!;
    expect([row.div, row.unit, factorValue(row.f)]).toEqual([undefined, 'un', barra.factor]);
    const real = last.find((c) => c.id === 'man-passadeiras')!;
    const old = prev.find((c) => c.id === 'man-passadeiras')!;
    expect(real).toMatchObject({ factor: 1, version: old.version + 1, name: 'Passadeiras (passagem para peões) — Área realmente pintada' });
    expect(last.filter((c) => c.version !== prev.find((p) => p.id === c.id)?.version).map((c) => c.id).sort()).toEqual(['man-passadeiras', 'man-passadeiras-barra']);
    await applyMigration(db, '0020_passadeira_barras.sql');
    expect((await pull()).map((c) => [c.id, c.version])).toEqual(last.map((c) => [c.id, c.version]));
  });
});
