/**
 * Ensaio de cópia de segurança: os dados de ensaio (db/backup/ensaio-dados.sql, usados no CI para
 * testar pg_dump → restauro numa base vazia) aplicam-se às migrações reais e geram dados em todas
 * as tabelas que a cópia tem de preservar.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDb, MIGRATIONS_DIR } from './pg';

describe('cópias de segurança — dados de ensaio', () => {
  it('aplicam-se às migrações reais e geram projeto, membros, medição, perfis e histórico', async () => {
    const db = await createDb();
    await db.exec(readFileSync(join(MIGRATIONS_DIR, '..', 'backup', 'ensaio-dados.sql'), 'utf8'));
    const n = async (t: string) => Number((await db.query<{ n: string }>(`select count(*) n from ${t}`)).rows[0].n);
    expect(await n('rm.projects')).toBe(1);
    expect(await n('rm.project_members')).toBe(2);
    expect(await n('rm.measurements')).toBe(1);
    expect(await n('rm.profiles')).toBe(2);
    expect(await n('rm.history')).toBeGreaterThan(0);
    await db.close();
  }, 60_000);

  it('reposição: tira o que as migrações preenchem, para a cópia entrar; recusa uma base com projetos', async () => {
    const read = (f: string) => readFileSync(join(MIGRATIONS_DIR, '..', 'backup', f), 'utf8');
    const db = await createDb();
    const n = async (t: string) => Number((await db.query<{ n: string }>(`select count(*) n from ${t}`)).rows[0].n);
    expect(await n('rm.paint_catalog_versions')).toBeGreaterThan(0);
    await db.exec(read('esvaziar.sql'));
    const tables = (await db.query<{ t: string }>("select tablename t from pg_tables where schemaname = 'rm'")).rows;
    for (const { t } of tables) expect(await n(`rm.${t}`), t).toBe(0);

    await db.exec(read('ensaio-dados.sql'));
    await expect(db.exec(read('esvaziar.sql'))).rejects.toThrow(/já tem projetos/);
    expect([await n('rm.projects'), await n('rm.measurements')]).toEqual([1, 1]);
    await db.close();
  }, 120_000);
});
