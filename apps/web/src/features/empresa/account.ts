/**
 * Contas das pessoas: criar uma nova (função "criar-conta" no Supabase, só para administradores) e as
 * mensagens da palavra-passe. A palavra-passe provisória só existe no ecrã de quem criou a conta: nunca
 * é guardada no aparelho.
 */
import type { Cargo } from './cargo';

export const ACCOUNT_FN = 'criar-conta';
export const NOT_INSTALLED = `Falta instalar a função "${ACCOUNT_FN}" no Supabase (guia de testes, secção 0.23). Até lá, crie a conta no Supabase, como antes.`;
export const MIN_PASSWORD = 8;

export interface NewPerson {
  name: string;
  email: string;
  cargo: Cargo;
}
export interface CreatedPerson {
  userId: string;
  name: string;
  email: string;
  /** provisória, mostrada uma única vez */
  password: string;
  /** a conta já existia, mas nunca foi usada: recebeu outra palavra-passe */
  again: boolean;
  /** null: a conta foi criada, mas o cargo ficou por definir (é Utilizador) */
  cargo: Cargo | null;
}

/** Mensagem para enviar à pessoa nova. */
export const inviteText = (p: Pick<CreatedPerson, 'email' | 'password'>, url: string) =>
  `RoadMeasure\n1. Abra ${url}\n2. Toque em "Entrar"\nE-mail: ${p.email}\nPalavra-passe provisória: ${p.password}\n3. Escolha a sua palavra-passe.`;

/** Porque é que a palavra-passe escolhida não serve (null = serve). O servidor volta a verificar. */
export function passwordProblem(next: string, repeat: string): string | null {
  if (next.length < MIN_PASSWORD) return `Use pelo menos ${MIN_PASSWORD} caracteres.`;
  if (next !== repeat) return 'As duas palavras-passe não são iguais.';
  return null;
}

/** Recusas do Supabase ao mudar a palavra-passe, em palavras simples. */
export function passwordMessage(code: string | undefined, status: number): string {
  if (code === 'same_password') return 'Escolha uma palavra-passe diferente da atual.';
  if (code === 'weak_password') return 'Palavra-passe fraca. Junte letras maiúsculas e minúsculas, números e um símbolo.';
  if (code === 'reauthentication_needed' || code === 'reauthentication_not_valid') return 'Por segurança, escreva também a palavra-passe atual.';
  if (status === 429) return 'Demasiadas tentativas. Aguarde um pouco.';
  return `A palavra-passe não foi mudada (${status}). Tente de novo.`;
}
