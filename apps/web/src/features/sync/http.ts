/**
 * Pedidos à base central com limite de tempo. O limite conta a INATIVIDADE, não a duração total: uma
 * rede lenta que continua a receber não é cortada; uma ligação que deixou de responder é. No envio não
 * há progresso visível, por isso o limite cresce com o tamanho (mínimo aceite: 4 KB por segundo).
 */
export const IDLE_MS = 30_000;
const MIN_UPLOAD_BYTES_PER_S = 4_000;

export class RemoteError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Código de um pedido abandonado por falta de resposta. */
export const TIMEOUT = 'SEM_RESPOSTA';
/** Falha da ligação (sem rede ou sem resposta), por oposição a uma resposta do servidor. */
export const isConnectionError = (e: unknown) => e instanceof TypeError || (e instanceof RemoteError && e.code === TIMEOUT);

export interface HttpResponse {
  ok: boolean;
  status: number;
  bytes: Uint8Array;
}

const sizeOf = (b: unknown) => (typeof b === 'string' ? b.length : b instanceof Uint8Array ? b.byteLength : 0);

export async function request(url: string, init: RequestInit, idleMs = IDLE_MS): Promise<HttpResponse> {
  const ctl = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, ms);
  };
  try {
    wait(idleMs + (sizeOf(init.body) / MIN_UPLOAD_BYTES_PER_S) * 1000);
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const parts: Uint8Array[] = [];
    const reader = res.body?.getReader();
    for (;;) {
      wait(idleMs);
      const got = await reader?.read();
      if (!got || got.done) break;
      parts.push(got.value);
    }
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    return { ok: res.ok, status: res.status, bytes };
  } catch (e) {
    if (timedOut) throw new RemoteError('A base central não respondeu a tempo (rede fraca). Tente de novo.', 0, TIMEOUT);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Corpo de uma resposta em JSON (ou o texto, se não for JSON). */
export function body(res: HttpResponse) {
  const text = new TextDecoder().decode(res.bytes);
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}
