/**
 * Base PostgreSQL + PostGIS em memória para testes (PGlite: PostgreSQL compilado para WebAssembly).
 * Aplica o shim do Supabase e as migrações reais de db/migrations, por ordem.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { postgis } from '@electric-sql/pglite-postgis';

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = join(here, '..', 'migrations');

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
}

/**
 * Base com as migrações aplicadas por ordem. `until`: aplica só as migrações com número ≤ `until`
 * (ex.: '0005' para simular uma base central que ainda não recebeu as seguintes).
 */
export async function createDb(until?: string): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { postgis } });
  await db.exec(readFileSync(join(here, 'supabase-shim.sql'), 'utf8'));
  for (const f of migrationFiles().filter((x) => !until || x.slice(0, 4) <= until)) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    } catch (e) {
      throw new Error(`Migração ${f} falhou: ${(e as Error).message}`);
    }
  }
  return db;
}

/** Aplica uma migração (nome do ficheiro em db/migrations) como administrador. */
export async function applyMigration(db: PGlite, file: string) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  await db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
}

/** Sessão de administração (dono da base, como o "postgres" do Supabase). */
export async function asAdmin(db: PGlite) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
}

/** Sessão de um utilizador autenticado (como um pedido com JWT do Supabase). */
export async function asUser(db: PGlite, uid: string) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
}

export async function asAnon(db: PGlite) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon;`);
}

export async function createUser(db: PGlite, id: string, nome: string, email = `${id}@teste.invalid`) {
  await asAdmin(db);
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { nome }]);
}
