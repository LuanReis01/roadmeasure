/**
 * Acesso à aplicação: endereço a partilhar (link e QR), mudança de endereço e instalação.
 *
 * O endereço preferido pode ser fixado na compilação com `VITE_APP_URL` (por exemplo, quando a
 * aplicação passa a ter um endereço próprio). Sem ele, usa-se o endereço onde a aplicação está aberta.
 * Os dados ficam no aparelho POR ENDEREÇO: ao mudar, quem usa a aplicação tem de sincronizar antes.
 */
import qrcode from 'qrcode-generator';

/** Endereço normalizado: com protocolo, sem parâmetros nem "#", sempre terminado em "/". */
export function normalizeUrl(u: string): string | null {
  const s = u.trim().replace(/^["']|["']$/g, '');
  if (!s) return null;
  try {
    const url = new URL(s);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.search = '';
    url.hash = '';
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url.toString();
  } catch {
    return null;
  }
}

/** Endereço onde a aplicação está aberta agora (origem + pasta de publicação). */
export function currentAppUrl(): string {
  return normalizeUrl(location.origin + import.meta.env.BASE_URL) ?? location.origin + '/';
}

/** Endereço preferido definido na compilação (VITE_APP_URL), ou null. */
export function configuredAppUrl(): string | null {
  return normalizeUrl((import.meta.env.VITE_APP_URL as string | undefined) ?? '');
}

/** Endereço a partilhar: o preferido, se existir; senão, o atual. */
export function shareUrl(): string {
  return configuredAppUrl() ?? currentAppUrl();
}

/**
 * Endereço novo, se a aplicação estiver aberta noutro (antigo). Em localhost nunca (desenvolvimento
 * e testes não devem mandar ninguém para o site publicado).
 */
export function movedTo(current = currentAppUrl(), preferred = configuredAppUrl()): string | null {
  if (!preferred || preferred === current) return null;
  try {
    const h = new URL(current).hostname;
    if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return null;
  } catch {
    return null;
  }
  return preferred;
}

/** Matriz do QR (true = módulo escuro), correção de erros M (lê-se bem impresso ou num ecrã). */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** QR em SVG (quadrados pretos sobre branco, com a margem de 4 módulos pedida pela norma). */
export function qrSvg(text: string, size = 256): string {
  const m = qrMatrix(text);
  const n = m.length + 8;
  let d = '';
  m.forEach((row, r) => row.forEach((dark, c) => dark && (d += `M${c + 4} ${r + 4}h1v1h-1z`)));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

/** iPhone/iPad no Safari (sem pedido de instalação automático: só "Adicionar ao ecrã principal"). */
export function isIosSafari(ua = navigator.userAgent, maxTouch = navigator.maxTouchPoints ?? 0): boolean {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouch > 1);
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
}

const DISMISS_KEY = 'rm-instalar-dispensado';
/** Depois de "Agora não", a sugestão de instalar volta passados 30 dias. */
export const INSTALL_SNOOZE_MS = 30 * 24 * 3600 * 1000;

export function installSnoozed(now = Date.now()): boolean {
  const v = localStorage.getItem(DISMISS_KEY);
  if (v === null) return false;
  const t = Number(v);
  return Number.isFinite(t) && now - t < INSTALL_SNOOZE_MS;
}
export function snoozeInstall(now = Date.now()) {
  localStorage.setItem(DISMISS_KEY, String(now));
}

/** Aparelho e navegador, para mostrar os passos certos de instalação. */
export type InstallPlatform = 'ios-safari' | 'ios-outro' | 'android-samsung' | 'android-firefox' | 'android' | 'computador';

export function installPlatform(ua = navigator.userAgent, maxTouch = navigator.maxTouchPoints ?? 0): InstallPlatform {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouch > 1);
  if (ios) return isIosSafari(ua, maxTouch) ? 'ios-safari' : 'ios-outro';
  if (/Android/.test(ua)) {
    if (/SamsungBrowser/.test(ua)) return 'android-samsung';
    if (/Firefox/.test(ua)) return 'android-firefox';
    return 'android';
  }
  return 'computador';
}
