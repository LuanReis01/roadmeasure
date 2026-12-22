/**
 * Contas neste aparelho. Cada conta tem os seus próprios dados (bases locais e chaves guardadas): o que
 * uma pessoa mede nunca aparece, nem é enviado, na conta de outra. Mapas e preferências do ecrã são comuns.
 *
 *  - Os dados que já existiam (ou criados antes de haver conta) ficam onde estão, sem cópia nem migração, e
 *    são da primeira conta: a "dona" (OWNER). As outras contas usam bases com o seu id no nome.
 *  - Sair não muda nada: sem sessão continua-se a ver e a medir com os dados da última conta.
 *  - A base escolhe-se ao abrir a página; quando entra outra conta a página recarrega.
 */
const CURRENT = 'roadmeasure.account';
const OWNER = 'roadmeasure.accountOwner';
/** Os dados que já cá estavam são de outra conta, que ainda não voltou a entrar nesta versão. */
const SOMEONE_ELSE = '?';

const read = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};

function sessionUser(): string | null {
  try {
    return (JSON.parse(read('roadmeasure.session') ?? 'null') as { user?: { id?: string } } | null)?.user?.id ?? null;
  } catch {
    return null;
  }
}

// versões anteriores: com sessão aberta, os dados deste aparelho são os da conta que a abriu
if (!read(CURRENT)) {
  const uid = sessionUser();
  if (uid) {
    localStorage.setItem(CURRENT, uid);
    if (!read(OWNER)) localStorage.setItem(OWNER, uid);
  }
}

function suffixFor(uid: string | null): string {
  const owner = read(OWNER);
  return uid && owner && uid !== owner ? `@${uid}` : '';
}
const SUFFIX = suffixFor(read(CURRENT));

/** Nome de uma base ou de uma chave guardada, próprio da conta em uso. */
export const scoped = (name: string) => name + SUFFIX;
/** A conta em uso tem uma base à parte (os dados mais antigos deste aparelho são de outra conta). */
export const hasOwnBase = SUFFIX !== '';
/** Os dados abertos nesta página são os desta conta? Sem isto nunca se sincroniza. */
export const isAccountOpen = (uid: string) => read(CURRENT) === uid && suffixFor(uid) === SUFFIX;
/** Entrou outra conta noutra janela: os dados abertos nesta página já não são os da conta em uso. */
export const accountChanged = () => suffixFor(read(CURRENT)) !== SUFFIX;
export const isAccountKey = (key: string | null) => key === CURRENT;

/**
 * Entrada de uma conta: decide de quem são os dados que já existiam e diz se é preciso recarregar a página.
 * `belongs`: esses dados são desta conta? null = ainda não estão ligados a nenhuma.
 * Nada fica alterado até se chamar `commit`.
 */
export async function planAccount(uid: string, belongs: () => Promise<boolean | null>): Promise<{ reload: boolean; commit(): void }> {
  let owner = read(OWNER);
  if (!owner || owner === SOMEONE_ELSE) owner = ((await belongs()) ?? !owner) ? uid : SOMEONE_ELSE;
  const suffix = uid !== owner ? `@${uid}` : '';
  const next = owner;
  return {
    reload: suffix !== SUFFIX,
    commit() {
      localStorage.setItem(OWNER, next);
      localStorage.setItem(CURRENT, uid);
    },
  };
}
