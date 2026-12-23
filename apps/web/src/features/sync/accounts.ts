/** Dados deste aparelho e contas (ver store/account.ts): a quem pertencem os que já existiam. */
import type { Table } from 'dexie';
import { hasOwnBase, scoped } from '../../store/account';
import { exportBackup, importBackup } from '../backup/backup';
import { isOwn } from '../empresa/cargo';
import { FIRST_BASE, LOCAL_PROJECT_ID, MeasureDb, measureDb, type LocalProject } from '../measure/db';
import type { Remote } from './remote';

/** Usa a base com os dados que já existiam neste aparelho (pode ser a que está aberta). */
export async function withFirstBase<T>(fn: (db: MeasureDb) => Promise<T>): Promise<T> {
  if (!hasOwnBase) return fn(measureDb);
  const db = new MeasureDb(FIRST_BASE);
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}

/** Esses dados são desta conta? null = nenhum projeto deles está ainda na base central. */
export async function firstBaseBelongs(remote: Remote): Promise<boolean | null> {
  const linked = await withFirstBase(async (db) => (await db.projects.toArray()).filter((p) => p.remoteId));
  if (!linked.length) return null;
  // ser membro não chega (um projeto pode ser partilhado entre duas contas do mesmo aparelho): conta ser o dono
  const own = linked.filter(isOwn);
  const mine = new Set((await remote.myProjects()).filter((p) => !own.length || isOwn({ role: p.role, own: p.mine })).map((p) => p.id));
  return (own.length ? own : linked).some((p) => mine.has(p.remoteId!));
}

const RESCUED = scoped('roadmeasure.accountRescued');
/**
 * Aparelhos usados por duas contas antes da v0.46.0: as alterações desta conta que não chegaram a ser
 * enviadas ficaram nos dados da outra. Traz de lá, uma vez, os projetos de que esta conta é dona (copia;
 * lá nada muda). Chama-se depois de sincronizar, para se saber o que a base central já tem.
 */
export async function rescueUnsent(): Promise<boolean> {
  if (!hasOwnBase || localStorage.getItem(RESCUED)) return false;
  const own = new Set((await measureDb.projects.toArray()).filter((p) => isOwn(p) && !p.revoked && p.remoteId).map((p) => p.remoteId!));
  const found = await withFirstBase(async (db) => {
    // dono e sem acesso ao mesmo tempo: era de outra conta que não a que ficou com esses dados
    const lost = new Set((await db.projects.toArray()).filter((p) => p.revoked && isOwn(p) && p.remoteId && own.has(p.remoteId)).map((p) => p.id));
    if (!lost.size) return false;
    await importBackup(await exportBackup({ db, only: (p) => lost.has(p.id) }), async (f) => (await db.photoFiles.get(f.id))?.bytes ?? null, { keepUnsent: true, docBytes: async (f) => (await db.projFiles.get(f.id))?.bytes ?? null });
    return true;
  });
  localStorage.setItem(RESCUED, '1');
  return found;
}

/**
 * Aparelhos usados por duas contas antes da v0.46.0: o "Projeto local" ficou ligado à outra conta e nesta
 * não se conseguia guardar medições avulsas. O que lá estava passa, intacto, para um projeto à parte (sem
 * acesso, como já estava) e esta conta fica com um "Projeto local" só seu.
 */
export async function detachForeignLocal(local: LocalProject): Promise<void> {
  const id = local.remoteId!;
  const db = measureDb;
  await db.transaction('rw', [db.projects, db.measurements, db.tracks, db.photos, db.elements, db.prodDocs, db.prodSettings], async () => {
    for (const t of [db.measurements, db.tracks, db.photos, db.elements, db.prodDocs] as unknown as Table<{ projectId: string }>[])
      await t.filter((r) => r.projectId === LOCAL_PROJECT_ID).modify({ projectId: id });
    const set = await db.prodSettings.get(LOCAL_PROJECT_ID);
    if (set) {
      await db.prodSettings.put({ ...set, projectId: id });
      await db.prodSettings.delete(LOCAL_PROJECT_ID);
    }
    await db.projects.put({ ...local, id, revoked: true });
    await db.projects.put({ id: LOCAL_PROJECT_ID, name: 'Projeto local', createdAt: new Date().toISOString() });
  });
}
