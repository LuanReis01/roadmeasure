/**
 * Notificações push neste aparelho (Web Push API). Pedidas só com um toque da pessoa; a aplicação
 * funciona igual sem elas. O envio é feito por apps/push (Cloudflare) a pedido da base central.
 */
export type PushState =
  /** navegador sem Web Push, ou aplicação aberta sem service worker */
  | 'sem-suporte'
  /** iPhone/iPad: só com a aplicação instalada no ecrã principal */
  | 'instalar'
  /** este endereço não tem o serviço de envio configurado */
  | 'sem-servico'
  | 'bloqueado'
  | 'desligado'
  | 'ligado';

const PREF = 'roadmeasure.push';
export const pushWanted = () => localStorage.getItem(PREF) === '1';

export interface PushServer {
  registerPush(s: { endpoint: string; p256dh: string; auth: string }): Promise<void>;
  unregisterPush(endpoint: string): Promise<void>;
}

/** iPhone ou iPad (o iPad apresenta-se como Mac com ecrã tátil). */
const isIos = (ua: string, touch: number) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);

interface Env {
  PushManager?: unknown;
  Notification?: unknown;
  navigator: { userAgent: string; maxTouchPoints: number; standalone?: boolean; serviceWorker?: unknown };
}
export function pushSupport(w: Env): 'ok' | 'instalar' | 'sem-suporte' {
  if (isIos(w.navigator.userAgent, w.navigator.maxTouchPoints) && !w.navigator.standalone) return 'instalar';
  return w.PushManager && w.Notification && w.navigator.serviceWorker ? 'ok' : 'sem-suporte';
}
const support = () => pushSupport(window as unknown as Env);

async function registration(): Promise<ServiceWorkerRegistration | null> {
  // "ready" nunca termina sem service worker (modo de desenvolvimento): pergunta-se antes
  return (await navigator.serviceWorker.getRegistration()) ? navigator.serviceWorker.ready : null;
}

/** Chave pública do serviço de envio deste endereço; null se não houver (ou sem rede). */
async function serverKey(): Promise<string | null> {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}api/push/key`, { cache: 'no-store' });
    return r.ok ? (((await r.json()) as { key?: string }).key ?? null) : null;
  } catch {
    return null;
  }
}

function bytes(b64url: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]);

async function subscribe(reg: ServiceWorkerRegistration, key: string, server: PushServer) {
  const k = bytes(key);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, k)) {
    await sub.unsubscribe(); // as chaves do serviço mudaram
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
  const j = sub.toJSON();
  await server.registerPush({ endpoint: sub.endpoint, p256dh: j.keys!.p256dh, auth: j.keys!.auth });
}

/** Estado atual. Se estiver ligado, renova o registo no servidor (o navegador pode ter mudado o endereço). */
export async function checkPush(server: PushServer): Promise<PushState> {
  const s = support();
  if (s !== 'ok') return s;
  const reg = await registration();
  if (!reg) return 'sem-suporte';
  if (Notification.permission === 'denied') return 'bloqueado';
  const key = await serverKey();
  if (!key) return 'sem-servico';
  if (!pushWanted() || Notification.permission !== 'granted') return 'desligado';
  await subscribe(reg, key, server);
  return 'ligado';
}

/** Chamar só a partir de um toque: os navegadores ignoram pedidos automáticos de permissão. */
export async function enablePush(server: PushServer): Promise<PushState> {
  // primeiro a permissão, antes de qualquer outra espera (exigência do Safari)
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'bloqueado' : 'desligado';
  const reg = await registration();
  if (!reg) return 'sem-suporte';
  const key = await serverKey();
  if (!key) return 'sem-servico';
  await subscribe(reg, key, server);
  localStorage.setItem(PREF, '1');
  return 'ligado';
}

/** Desliga neste aparelho. Ao sair da conta (`keepWish`), volta a ligar quando a pessoa entrar. */
export async function disablePush(server: PushServer, keepWish = false): Promise<void> {
  if (!keepWish) localStorage.removeItem(PREF);
  if (support() !== 'ok') return;
  const sub = await (await registration())?.pushManager.getSubscription();
  if (!sub) return;
  // primeiro no navegador: mesmo sem rede, este aparelho deixa já de mostrar avisos da conta
  await sub.unsubscribe();
  await server.unregisterPush(sub.endpoint).catch(() => undefined);
}
