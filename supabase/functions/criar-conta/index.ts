/**
 * RoadMeasure — "Adicionar pessoa": cria a conta de uma pessoa nova. Corre no Supabase (Edge Functions).
 * Instalar: docs/GUIA_TESTES.md, secção 0.23. O nome da função tem de ser: criar-conta
 *
 *  - Só um administrador a pode usar: o cargo é perguntado à base com a sessão de quem pede.
 *  - A chave secreta já existe dentro do Supabase; não se copia nem se escreve em lado nenhum.
 *  - A palavra-passe provisória é devolvida uma única vez, a quem criou a conta. Não fica registada.
 *  - Uma conta que já foi usada nunca é alterada aqui.
 */
declare const Deno: { env: { get(name: string): string | undefined }; serve(handler: (req: Request) => Promise<Response>): unknown };

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
};
const CARGOS = ['administrador', 'coordenador', 'utilizador'];

class Refused extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Chaves que o Supabase põe à disposição da função: as novas (JSON) ou, na falta delas, as antigas. */
function key(current: string, old: string): string {
  try {
    const all = JSON.parse(Deno.env.get(current) ?? '{}') as Record<string, string>;
    const k = all.default ?? Object.values(all)[0];
    if (k) return k;
  } catch {
    // formato inesperado: usa a antiga
  }
  return Deno.env.get(old) ?? '';
}

async function call(method: string, path: string, headers: Record<string, string>, data?: unknown) {
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // resposta que não é JSON: conta só o estado
  }
  return { ok: res.ok, status: res.status, body };
}

/** Palavra-passe fácil de ditar, sem letras que se confundam: "Kmfr-4827-wtpx". */
function newPassword(): string {
  const pick = (chars: string) => {
    const max = 256 - (256 % chars.length);
    for (;;) {
      const n = crypto.getRandomValues(new Uint8Array(1))[0];
      if (n < max) return chars[n % chars.length];
    }
  };
  const some = (chars: string, n: number) => Array.from({ length: n }, () => pick(chars)).join('');
  const low = 'abcdefghjkmnpqrstuvwxyz';
  return `${pick('ABCDEFGHJKLMNPQRSTUVWXYZ')}${some(low, 3)}-${some('23456789', 4)}-${some(low, 4)}`;
}

async function create(req: Request) {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
  if (!token) throw new Refused(401, 'sem-sessao', 'Entre na sua conta para adicionar pessoas.');

  // com a sessão de quem pede: é a base que diz quem é e que cargo tem
  const asCaller = { apikey: key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), Authorization: `Bearer ${token}`, 'Content-Profile': 'rm', 'Accept-Profile': 'rm' };
  const rpc = (fn: string, args: object) => call('POST', `/rest/v1/rpc/${fn}`, asCaller, args);
  const me = await rpc('my_company', {});
  if (me.status === 401) throw new Refused(401, 'sem-sessao', 'A sessão expirou. Entre de novo.');
  if (!me.ok) throw new Refused(502, 'base', 'A base central não confirmou o seu cargo. Tente de novo.');
  if (me.body?.cargo !== 'administrador') throw new Refused(403, 'cargo', 'Só um administrador pode adicionar pessoas.');

  const input = await req.json().catch(() => null);
  const email = String(input?.email ?? '').trim().toLowerCase();
  const name = String(input?.name ?? '').replace(/\s+/g, ' ').trim();
  const cargo = String(input?.cargo ?? 'utilizador');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Refused(400, 'email', 'O e-mail não é válido.');
  if (name.length < 2 || name.length > 80) throw new Refused(400, 'nome', 'Escreva o nome da pessoa (2 a 80 letras).');
  if (!CARGOS.includes(cargo)) throw new Refused(400, 'cargo', 'Cargo desconhecido.');

  const secret = key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
  const admin = (method: string, path: string, data?: unknown) => call(method, `/auth/v1/admin/users${path}`, { apikey: secret, Authorization: `Bearer ${secret}` }, data);
  const password = newPassword();
  let again = false;
  const made = await admin('POST', '', { email, password, email_confirm: true, user_metadata: { nome: name, provisoria: true } });
  let userId: string | undefined = made.ok ? made.body?.id : undefined;
  if (!made.ok) {
    const code = made.body?.error_code ?? made.body?.code;
    if (code !== 'email_exists' && code !== 'user_already_exists') throw new Refused(502, 'conta', `O Supabase não criou a conta: ${made.body?.msg ?? made.body?.message ?? made.status}.`);
    // já existe. Se nunca foi usada (ex.: a resposta anterior perdeu-se por falta de rede), recebe outra palavra-passe
    const people = await rpc('company_people', {});
    userId = Array.isArray(people.body) ? people.body.find((p: { email?: string }) => p.email?.toLowerCase() === email)?.userId : undefined;
    const cur = userId ? await admin('GET', `/${userId}`) : null;
    if (!cur?.ok || cur.body?.last_sign_in_at) throw new Refused(409, 'existe', 'Já existe uma conta com este e-mail. Procure-a na lista.');
    const upd = await admin('PUT', `/${userId}`, { password, email_confirm: true, user_metadata: { provisoria: true } });
    if (!upd.ok) throw new Refused(502, 'conta', 'O Supabase não aceitou a palavra-passe nova. Tente de novo.');
    again = true;
  }
  if (!userId) throw new Refused(502, 'conta', 'O Supabase não confirmou a conta. Tente de novo com o mesmo e-mail.');

  // também para "utilizador": fica registado quem adicionou a pessoa
  const set = await rpc('company_set_cargo', { p_user: userId, p_cargo: cargo });
  return { userId, email, name, password, again, cargo: set.ok ? cargo : null };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: HEADERS });
  const send = (status: number, data: object) => new Response(JSON.stringify(data), { status, headers: HEADERS });
  if (req.method !== 'POST') return send(405, { code: 'metodo', message: 'Use a aplicação RoadMeasure.' });
  try {
    return send(200, await create(req));
  } catch (e) {
    if (e instanceof Refused) return send(e.status, { code: e.code, message: e.message });
    console.error('criar-conta', (e as Error).name); // nunca os dados da pessoa nem a palavra-passe
    return send(500, { code: 'erro', message: 'Algo falhou no servidor. Tente de novo.' });
  }
});
