/**
 * Projetos locais e projeto ativo (as medições e os percursos novos entram no projeto ativo).
 * Um projeto só de leitura (papel "leitor") ou de que o utilizador foi removido não aceita
 * alterações neste dispositivo: o servidor recusá-las-ia e ficariam presas na fila.
 */
import { scoped } from '../../store/account';
import { canCreateProjects, NO_CREATE } from '../empresa/cargo';
import { LOCAL_PROJECT_ID, measureDb, type LocalProject, type SurveyMeta, type SurveyState } from './db';

const ACTIVE_KEY = scoped('roadmeasure.activeProject');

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
  if (!canCreateProjects()) throw new Error(NO_CREATE);
  const p: LocalProject = { id: crypto.randomUUID(), name: n, createdAt: new Date().toISOString(), remoteId: null, remoteRev: null, role: 'dono' };
  await measureDb.projects.add(p);
  return p;
}

// —— levantamentos (E8) ——

export const SURVEY_STATE_LABEL: Record<SurveyState, string> = { planeado: 'Planeado', 'em-curso': 'Em curso', concluido: 'Concluído', arquivado: 'Arquivado' };

/** Tipos sugeridos (genéricos — decisão D4); o campo aceita qualquer texto. */
export const SURVEY_TYPES = ['Inventário de sinalização', 'Medição de marcas rodoviárias', 'Verificação de PK', 'Inspeção', 'Outro'] as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/**
 * Valida e limpa os dados do levantamento: textos aparados (máx. 120 caracteres; zona 200), datas
 * AAAA-MM-DD reais com fim ≥ início, equipa sem nomes repetidos (máx. 30), estado conhecido.
 * Campos vazios são retirados. Lança um erro com a explicação quando algo é inválido.
 */
export function normalizeSurvey(s: SurveyMeta): SurveyMeta {
  const out: SurveyMeta = {};
  const text = (v: string | undefined, max: number, label: string) => {
    const t = (v ?? '').trim();
    if (t.length > max) throw new Error(`${label}: máximo ${max} caracteres.`);
    return t || undefined;
  };
  const set = <K extends keyof SurveyMeta>(k: K, v: SurveyMeta[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set('tipo', text(s.tipo, 120, 'Tipo'));
  set('estrada', text(s.estrada, 120, 'Estrada'));
  set('zona', text(s.zona, 200, 'Zona'));
  set('responsavel', text(s.responsavel, 120, 'Responsável'));
  for (const k of ['inicio', 'fim'] as const) {
    const v = (s[k] ?? '').trim();
    if (v && !validDate(v)) throw new Error(`Data de ${k === 'inicio' ? 'início' : 'fim'} inválida (use AAAA-MM-DD).`);
    set(k, v || undefined);
  }
  if (out.inicio && out.fim && out.fim < out.inicio) throw new Error('A data de fim é anterior à de início.');
  const team = [...new Set((s.equipa ?? []).map((x) => x.trim()).filter(Boolean))];
  if (team.length > 30) throw new Error('Equipa: máximo 30 pessoas.');
  if (team.some((x) => x.length > 120)) throw new Error('Equipa: cada nome com máximo 120 caracteres.');
  if (team.length) out.equipa = team;
  if (s.estado !== undefined) {
    if (!(s.estado in SURVEY_STATE_LABEL)) throw new Error('Estado do levantamento desconhecido.');
    out.estado = s.estado;
  }
  return out;
}

/** Resumo de uma linha (lista de projetos, relatórios). */
export function surveySummary(p: Pick<LocalProject, 'survey'>): string {
  const s = p.survey ?? {};
  const dates = s.inicio || s.fim ? `${s.inicio ?? '…'} a ${s.fim ?? '…'}` : '';
  return [s.estado ? SURVEY_STATE_LABEL[s.estado] : '', s.tipo, s.estrada, s.zona, dates].filter(Boolean).join(' · ');
}
