/**
 * Serviço de envio das notificações push (Cloudflare Workers, plano gratuito). Só trata de /api/*;
 * a aplicação continua a ser servida como ficheiros estáticos (wrangler.jsonc).
 *
 *   GET  /api/push/key  chave pública VAPID, para o navegador pedir a subscrição
 *   POST /api/push      envio pedido pela base central (gatilho da migração 0012), com segredo partilhado
 *
 * Não guarda nada e não tem acesso à base central: recebe só os aparelhos de destino e o texto, que
 * segue cifrado até ao aparelho. Segredos (Settings → Variables and Secrets): VAPID_JWK e PUSH_SECRET.
 * Ver docs/NOTIFICACOES.md.
 */
import { encrypt, vapidHeader, vapidPublicKey, type PushSubscriptionKeys } from './webpush';

export interface Env {
  VAPID_JWK?: string;
  PUSH_SECRET?: string;
  /** ficheiros da aplicação */
  ASSETS?: { fetch(r: Request): Promise<Response> };
}

/** Só os serviços de push dos navegadores: o Worker nunca faz pedidos a outros endereços. */
const PUSH_HOSTS = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com)$/;
export function allowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && u.port === '' && !u.username && PUSH_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
}

/** Limite do plano gratuito: 50 pedidos por execução. A base guarda no máximo 10 aparelhos por pessoa. */
const MAX_DEVICES = 40;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function vapid(env: Env): JsonWebKey | null {
  try {
    const k = JSON.parse(env.VAPID_JWK ?? '') as JsonWebKey;
    return k.x && k.y && k.d ? k : null;
  } catch {
    return null;
  }
}

async function sameSecret(a: string, b: string): Promise<boolean> {
  const h = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
}

async function send(request: Request, env: Env, key: JsonWebKey): Promise<Response> {
  const { subscriptions, payload } = (await request.json()) as { subscriptions?: PushSubscriptionKeys[]; payload?: { projectId?: string } };
  if (!Array.isArray(subscriptions) || !payload || JSON.stringify(payload).length > 3000) return json({ error: 'pedido inválido' }, 400);
  const subject = new URL(request.url).origin;
  const text = JSON.stringify(payload);
  const auth = new Map<string, Promise<string>>();
  const out = { sent: 0, failed: 0, expired: [] as string[] };
  await Promise.all(
    subscriptions.slice(0, MAX_DEVICES).map(async (s) => {
      if (!allowedEndpoint(s.endpoint)) return void out.expired.push(s.endpoint);
      try {
        const aud = new URL(s.endpoint).origin;
        if (!auth.has(aud)) auth.set(aud, vapidHeader(key, aud, subject));
        const res = await fetch(s.endpoint, {
          method: 'POST',
          headers: {
            Authorization: await auth.get(aud)!,
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: String(3 * 86400),
            Urgency: 'high',
            // com o aparelho desligado, fica só o último aviso de cada projeto
            ...(payload.projectId ? { Topic: payload.projectId.replace(/-/g, '').slice(0, 32) } : {}),
          },
          body: await encrypt(s, text),
        });
        if (res.status === 404 || res.status === 410) out.expired.push(s.endpoint);
        else if (res.ok) out.sent++;
        else {
          out.failed++;
          console.warn(`push recusado por ${new URL(s.endpoint).hostname}: ${res.status}`);
        }
      } catch (e) {
        out.failed++;
        console.warn('push falhou:', (e as Error).message);
      }
    }),
  );
  return json(out);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/') && env.ASSETS) return env.ASSETS.fetch(request);
    const key = vapid(env);
    if (pathname === '/api/push/key' && request.method === 'GET') return key ? json({ key: vapidPublicKey(key) }) : json({ error: 'push não configurado' }, 404);
    if (pathname === '/api/push' && request.method === 'POST') {
      if (!key || !env.PUSH_SECRET) return json({ error: 'push não configurado' }, 503);
      const given = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
      if (!(await sameSecret(given, env.PUSH_SECRET))) return json({ error: 'não autorizado' }, 401);
      return send(request, env, key).catch(() => json({ error: 'pedido inválido' }, 400));
    }
    return json({ error: 'não encontrado' }, 404);
  },
};
