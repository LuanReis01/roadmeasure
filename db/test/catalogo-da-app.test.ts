/**
 * O catálogo que vem na aplicação (usado antes da primeira sincronização) tem de ser o que as migrações
 * deixam na base central, com as mesmas versões: o servidor recusa medições que não lhes correspondam.
 * A 0020 fica de fora (não é precisa; ver docs). Depois de uma migração que mude o catálogo, regenerar com
 *   ATUALIZAR_CATALOGO=1 npx vitest run db/test/catalogo-da-app.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { CatalogItem } from '../../apps/web/src/features/producao/model';
import { applyMigration, asUser, createDb, createUser, migrationFiles } from './pg';

const FILE = new URL('../../apps/web/src/features/producao/catalogo-atual.json', import.meta.url);
const U = '00000000-0000-4000-8000-0000000046c0';

it('é igual ao da base central depois das migrações', async () => {
  const db = await createDb('0019');
  for (const f of migrationFiles().filter((x) => x.slice(0, 4) > '0020')) await applyMigration(db, f);
  await createUser(db, U, 'Ensaio');
  await asUser(db, U);
  const { items } = (await db.query<{ r: { items: (CatalogItem & { updatedAt?: string; updatedBy?: string })[] } }>('select rm.paint_catalog_pull(0) r')).rows[0].r;
  const now = items.map(({ updatedAt: _a, updatedBy: _b, ...c }) => c).sort((a, b) => a.order! - b.order! || a.id.localeCompare(b.id));
  if (process.env.ATUALIZAR_CATALOGO === '1') writeFileSync(FILE, `[\n${now.map((c) => JSON.stringify(c)).join(',\n')}\n]\n`);
  expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(now);
  // decisão da empresa: a área envolvente DIVIDE-se por 4,5 ou 2,67
  const f = (id: string) => now.find((c) => c.id === id)!.factor!;
  expect(1 / f('man-raias-030')).toBeCloseTo(4.5, 6);
  expect(1 / f('man-raias-050')).toBeCloseTo(2.67, 6);
  expect(1 / f('man-yellow-box')).toBeCloseTo(2.67, 6);
}, 60000);
