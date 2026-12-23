/**
 * Cargo da pessoa na empresa (migração 0023). Vem da base central e fica guardado para valer também sem
 * rede. null = os cargos não estão em uso: contam só os papéis de cada projeto. O servidor volta sempre a
 * verificar; aqui serve para não mostrar o que ele recusaria.
 */
import { scoped } from '../../store/account';
import type { LocalProject } from '../measure/db';

export const CARGOS = ['administrador', 'coordenador', 'utilizador'] as const;
export type Cargo = (typeof CARGOS)[number];
export const CARGO_LABEL: Record<Cargo, string> = { administrador: 'Administrador', coordenador: 'Coordenador', utilizador: 'Utilizador' };
export const CARGO_TEXT: Record<Cargo, string> = {
  administrador: 'Vê e gere todos os projetos, com preços, e define os cargos.',
  coordenador: 'Cria projetos. Nos projetos dele, junta e retira pessoas, gere a lista de preços e o auto, e valida os registos.',
  utilizador: 'Nos projetos a que foi adicionado, vê o mapa, mede e corrige medições, e consulta a memória de cálculo e o auto, sem preços.',
};

export interface CompanyPerson {
  userId: string;
  name: string;
  email: string;
  cargo: Cargo;
  /** projetos a que pertence (sem o "Projeto local") */
  projects: number;
}
export interface CompanyApi {
  me(): Promise<{ cargo: Cargo | null }>;
  people(): Promise<CompanyPerson[]>;
  setCargo(userId: string, cargo: Cargo): Promise<CompanyPerson[]>;
}

const KEY = scoped('roadmeasure.cargo');
export function myCargo(): Cargo | null {
  try {
    const c = localStorage.getItem(KEY) as Cargo | null;
    return c && CARGOS.includes(c) ? c : null;
  } catch {
    return null;
  }
}
export function saveMyCargo(c: Cargo | null) {
  if (c) localStorage.setItem(KEY, c);
  else localStorage.removeItem(KEY);
}

export const canCreateProjects = () => myCargo() !== 'utilizador';
export const NO_CREATE = 'O seu cargo (Utilizador) não permite criar projetos. Peça a um administrador ou coordenador que o crie e o junte a ele.';

type Rights = Pick<LocalProject, 'role' | 'own' | 'manage' | 'remoteId' | 'revoked' | 'deletedAt'>;
/** Criado por esta conta (o administrador tem o papel de dono em todos, sem os ter criado). */
export const isOwn = (p: Pick<Rights, 'role' | 'own'>) => p.own ?? p.role === 'dono';
/** Gere as pessoas e as definições do projeto. */
export const canManage = (p: Rights | undefined): boolean => !!p && !p.revoked && !p.deletedAt && (!p.remoteId || (p.manage ?? p.role === 'dono'));
/** Junta e retira pessoas: um utilizador não partilha nem o seu "Projeto local". */
export const canShare = (p: Rights | undefined): boolean => canManage(p) && canCreateProjects();
