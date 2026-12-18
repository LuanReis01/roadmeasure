/** Executa o service worker verdadeiro (src/pwa/sw.ts) com caches em memória, para testes. */
import { vi } from 'vitest';

class MemCache {
  entries: { url: string; res: Response }[] = [];
  private u = (k: string | Request) => (typeof k === 'string' ? k : k.url);
  async match(k: string | Request) {
    return this.entries.find((e) => e.url === this.u(k))?.res.clone();
  }
  async put(k: string | Request, res: Response) {
    await this.delete(k);
    this.entries.push({ url: this.u(k), res });
  }
  async delete(k: string | Request) {
    const n = this.entries.length;
    this.entries = this.entries.filter((e) => e.url !== this.u(k));
    return this.entries.length < n;
  }
  async keys() {
    return this.entries.map((e) => new Request(e.url));
  }
}

export async function loadSw(extra: Record<string, unknown> = {}) {
  vi.resetModules();
  const stores = new Map<string, MemCache>();
  const open = async (n: string) => stores.get(n) ?? (stores.set(n, new MemCache()), stores.get(n)!);
  const listeners: Record<string, (e: never) => void> = {};
  vi.stubGlobal('self', { addEventListener: (t: string, f: (e: never) => void) => (listeners[t] = f), location: { origin: 'https://app.example' }, ...extra });
  vi.stubGlobal('caches', { open, keys: async () => [...stores.keys()], match: async () => undefined });
  for (const [k, v] of Object.entries({ __PRECACHE__: [], __APP_VERSION__: 'a', __DATA_FILES__: [], __DATA_VERSION__: 'd', __BASE__: '/' })) vi.stubGlobal(k, v);
  await import('../src/pwa/sw');
  /** Dispara um evento e espera por respondWith/waitUntil. */
  async function fire(type: string, props: Record<string, unknown>) {
    const waits: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    listeners[type]({ ...props, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => (response = p) } as never);
    const res = response && (await response);
    await Promise.all(waits);
    return res;
  }
  return { open, fire, get: (url: string) => fire('fetch', { request: new Request(url) }) };
}
