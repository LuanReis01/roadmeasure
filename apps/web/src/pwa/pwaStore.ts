/**
 * Aplicação instalável e sem rede: registo do service worker (só na versão compilada), versões
 * novas (o utilizador decide quando atualizar), instalação, armazenamento persistente e mapa guardado.
 */
import { create } from 'zustand';

/**
 * Cópia de valores de swLogic.ts: a aplicação não importa swLogic, para que o service worker
 * compilado fique num só ficheiro, sem partes partilhadas (test/pwa.test.ts confirma que são iguais).
 */
export const TILE_CACHES = { mapa: 'roadmeasure-tiles-mapa', imagem: 'roadmeasure-tiles-imagem' } as const;
export const TILE_MAX_ENTRIES = 2500;

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PwaState {
  supported: boolean;
  /** a aplicação abre sem rede (service worker ativo) */
  offlineReady: boolean;
  updateReady: boolean;
  online: boolean;
  installable: boolean;
  installed: boolean;
  /** o navegador não apaga os dados sem perguntar */
  persisted: boolean | null;
  usage: { used: number; quota: number } | null;
  tiles: { mapa: number; imagem: number } | null;
  applyUpdate(): void;
  install(): Promise<void>;
  requestPersist(): Promise<void>;
  refreshStorage(): Promise<void>;
  clearTiles(): Promise<void>;
}

let reg: ServiceWorkerRegistration | null = null;
let installEvent: InstallPromptEvent | null = null;

const standalone = () => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

export const usePwaStore = create<PwaState>((set, get) => ({
  supported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  offlineReady: false,
  updateReady: false,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  installable: false,
  installed: standalone(),
  persisted: null,
  usage: null,
  tiles: null,

  applyUpdate() {
    const w = reg?.waiting;
    if (!w) return;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return;
      reloaded = true;
      location.reload();
    });
    w.postMessage({ type: 'SKIP_WAITING' });
  },

  async install() {
    if (!installEvent) return;
    await installEvent.prompt();
    const { outcome } = await installEvent.userChoice;
    installEvent = null;
    set({ installable: false, installed: outcome === 'accepted' || get().installed });
  },

  async requestPersist() {
    const granted = (await navigator.storage?.persist?.()) ?? false;
    set({ persisted: granted });
    await get().refreshStorage();
  },

  async refreshStorage() {
    const st = navigator.storage;
    const [persisted, est] = await Promise.all([st?.persisted?.() ?? Promise.resolve(null), st?.estimate?.() ?? Promise.resolve(null)]);
    let tiles: PwaState['tiles'] = null;
    if (typeof caches !== 'undefined') {
      const count = async (n: string) => ((await caches.has(n)) ? (await (await caches.open(n)).keys()).length : 0);
      tiles = { mapa: await count(TILE_CACHES.mapa), imagem: await count(TILE_CACHES.imagem) };
    }
    set({ persisted, usage: est ? { used: est.usage ?? 0, quota: est.quota ?? 0 } : null, tiles });
  },

  async clearTiles() {
    await Promise.all([caches.delete(TILE_CACHES.mapa), caches.delete(TILE_CACHES.imagem)]);
    await get().refreshStorage();
  },
}));

let started = false;
export function startPwa() {
  if (started || typeof window === 'undefined') return;
  started = true;
  const set = usePwaStore.setState;
  window.addEventListener('online', () => set({ online: true }));
  window.addEventListener('offline', () => set({ online: false }));
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // o botão "Instalar" fica no painel (sem janelas automáticas)
    installEvent = e as InstallPromptEvent;
    set({ installable: true });
  });
  window.addEventListener('appinstalled', () => set({ installable: false, installed: true }));

  // dados de medições e percursos: pedir ao navegador que não os apague por falta de espaço
  void navigator.storage?.persisted?.().then((p) => (p ? set({ persisted: true }) : usePwaStore.getState().requestPersist()));

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const base = import.meta.env.BASE_URL; // "/" ou "/roadmeasure/" (GitHub Pages)
  void navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).then((r) => {
    reg = r;
    const check = () => set({ updateReady: !!r.waiting && !!navigator.serviceWorker.controller });
    check();
    r.addEventListener('updatefound', () => {
      r.installing?.addEventListener('statechange', () => {
        check();
        if (r.active) set({ offlineReady: true });
      });
    });
    void navigator.serviceWorker.ready.then(() => set({ offlineReady: true }));
    // procura versões novas de hora a hora (só com rede)
    setInterval(() => navigator.onLine && void r.update().catch(() => undefined), 3_600_000);
  });
}
