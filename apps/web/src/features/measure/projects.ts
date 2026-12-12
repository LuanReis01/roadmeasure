/**
 * Projetos locais e projeto ativo (as medições e os percursos novos entram no projeto ativo).
 * Um projeto só de leitura (papel "leitor") ou de que o utilizador foi removido não aceita
 * alterações neste dispositivo: o servidor recusá-las-ia e ficariam presas na fila.
 */
import { LOCAL_PROJECT_ID, measureDb, type LocalProject } from './db';

const ACTIVE_KEY = 'roadmeasure.activeProject';

export function activeProjectId(): string {
  try {
    return localStorage.getItem(ACTIVE_KEY) || LOCAL_PROJECT_ID;
  } catch {
    return LOCAL_PROJECT_ID;
  }
}

export function setActiveProjectId(id: string) {
  localStorage.setItem(ACTIVE_KEY, id);
}

export const ROLE_LABEL: Record<NonNullable<LocalProject['role']>, string> = { dono: 'Dono', editor: 'Editor', leitor: 'Só leitura' };

export function readOnlyReason(p: LocalProject | undefined): string | null {
  if (!p) return null;
  if (p.deletedAt) return `O projeto "${p.name}" foi eliminado: reponha-o (Projetos → Projetos eliminados) para voltar a alterá-lo.`;
  if (p.revoked) return `Deixou de ter acesso ao projeto "${p.name}": os dados ficam neste dispositivo, mas não podem ser alterados.`;
  if (p.role === 'leitor') return `O projeto "${p.name}" é só de leitura para si.`;
  return null;
}

/** Lança um erro se o projeto não aceitar alterações (usar dentro de uma transação com `projects`). */
export async function assertWritable(projectId: string) {
  const reason = readOnlyReason(await measureDb.projects.get(projectId));
  if (reason) throw new Error(reason);
}

export async function listProjects(): Promise<LocalProject[]> {
  const all = await measureDb.projects.toArray();
  return all.sort((a, b) => (a.id === LOCAL_PROJECT_ID ? -1 : b.id === LOCAL_PROJECT_ID ? 1 : a.name.localeCompare(b.name, 'pt')));
}

/**
 * Quem pode eliminar (ou repor) um projeto: o dono, ou qualquer pessoa se o projeto só existe
 * neste dispositivo. O "Projeto local" (projeto por omissão) nunca é eliminado.
 */
export function canManageDeletion(p: LocalProject | undefined): boolean {
  if (!p || p.id === LOCAL_PROJECT_ID) return false;
  if (!p.remoteId) return true;
  return p.role === 'dono' && !p.revoked;
}

/** Novo projeto (criado na base central na próxima sincronização, com o utilizador como dono). */
export async function createProject(name: string): Promise<LocalProject> {
  const n = name.trim();
  if (!n) throw new Error('Indique o nome do projeto.');
  const p: LocalProject = { id: crypto.randomUUID(), name: n, createdAt: new Date().toISOString(), remoteId: null, remoteRev: null, role: 'dono' };
  await measureDb.projects.add(p);
  return p;
}
