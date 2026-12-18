/**
 * Acrescenta à migração 0015 o catálogo inicial de apps/web/src/features/producao/catalogSeed.ts.
 * Só serve para preparar a migração ANTES de aplicada; alterações posteriores fazem-se na aplicação.
 *   node scripts/catalogo-para-sql.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { CATALOG_SEED } from '../apps/web/src/features/producao/catalogSeed.ts';

const file = new URL('../db/migrations/0015_producao.sql', import.meta.url);
const MARK = '-- Só cria o que ainda não existe: repetir a migração não desfaz alterações feitas ao catálogo.\n';
const sql = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const head = sql.slice(0, sql.indexOf(MARK) + MARK.length);
const rows = CATALOG_SEED.map(({ id, version: _v, ...d }) => `  ('${id}', '${JSON.stringify(d).replace(/'/g, "''")}')`).join(',\n');
writeFileSync(
  file,
  `${head}insert into rm.paint_catalog (id, version, seq, data)\n  select s.id, 1, nextval('rm.prod_seq'), s.data::jsonb from (values\n${rows}\n  ) s(id, data)\n  where not exists (select 1 from rm.paint_catalog c where c.id = s.id);\ninsert into rm.paint_catalog_versions (id, version, data, reason)\n  select c.id, 1, c.data, 'Catálogo inicial' from rm.paint_catalog c where c.version = 1 on conflict (id, version) do nothing;\n`,
);
console.log(`${CATALOG_SEED.length} elementos`);
