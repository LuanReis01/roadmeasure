/**
 * Central de notificações. A lista oficial está na base central (rm.notifications, migração 0012);
 * aqui fica uma cópia por conta, para consulta sem rede, e as leituras por enviar.
 *
 * Três caminhos para o mesmo aviso, sem duplicados (o id é o mesmo): lista pedida ao servidor (ao abrir,
 * ao voltar e a cada sincronização), Supabase Realtime com a aplicação aberta, e push com ela fechada.
 *
 * Tipos: 'projeto-partilhado' (0012) abre o projeto; 'registo-para-validar' (0021) abre o registo em Pinturas.
 */
import { create } from 'zustand';
import { measureDb } from '../measure/db';
import { useProdUi } from '../producao/prodUi';
import { RemoteError, type Role } from '../sync/remote';
import { beforeSignOut, centralRemote, useSyncStore } from '../sync/syncStore';
import { checkPush, disablePush, enablePush, type PushState } from './push';
import { connectRealtime } from './realtime';

export interface AppNotification {
  id: string;
  kind: string;
  /** null: já não tem acesso ao projeto */
  projectId: string | null;
  projectName: string | null;
  actorName: string | null;
  role: Role | null;
  /** registo à espera de validação (migração 0021); sem acesso ao projeto, null */
  docId?: string | null;
  /** "Registo diário DP-0007" */
  docLabel?: string | null;
  createdAt: string;
  readAt: string | null;
}

interface Saved {
  items: AppNotification[];
  /** lidas aqui e ainda não confirmadas pelo servidor */
  pendingRead: string[];
}

const key = (uid: string) => `roadmeasure.avisos.v1.${uid}`;
export function loadSaved(uid: string): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(key(uid)) ?? 'null') as Saved | null;
    if (s && Array.isArray(s.items) && Array.isArray(s.pendingRead)) return s;
  } catch {
    /* cópia ilegível: pede-se tudo de novo */
  }
  return { items: [], pendingRead: [] };
}

/** Lista do servidor com as leituras locais ainda por confirmar. */
export function merge(server: AppNotification[], pendingRead: readonly string[], now: string): AppNotification[] {
  return server.map((n) => (!n.readAt && pendingRead.includes(n.id) ? { ...n, readAt: now } : n));
}

/** Aviso pedido pelo endereço ao abrir a partir de uma notificação do sistema. */
export function parseTarget(search: string): { id: string; projectId: string } | null {
  const q = new URLSearchParams(search);
  const uuid = /^[0-9a-f-]{36}$/i;
  const id = q.get('notificacao') ?? '';
  const projectId = q.get('projeto') ?? '';
  return uuid.test(id) && uuid.test(projectId) ? { id, projectId } : null;
}

interface NotifyState {
  items: AppNotification[];
  /** null: ainda não se sabe; false: a base central não tem a migração 0012 */
  available: boolean | null;
  /** ligação em tempo real ativa */
  live: boolean;
  push: PushState | null;
  /** aviso novo a mostrar por cima do mapa */
  toast: AppNotification | null;
  message: string | null;
  /** muda quando um projeto é aberto a partir de um aviso */
  opened: { projectId: string; n: number } | null;
  refresh(): Promise<void>;
  markRead(ids: string[]): Promise<void>;
  openProject(n: { id: string; projectId: string | null }): Promise<boolean>;
  setPush(on: boolean): Promise<void>;
  testPush(): Promise<void>;
  dismiss(): void;
}

const TEST_TEXT: Record<string, string> = {
  enviado: 'Ensaio enviado: deve aparecer dentro de segundos.',
  aguarde: 'Aguarde alguns segundos antes de repetir.',
  'sem-configuracao': 'Falta configurar o envio na base central.',
  'sem-aparelhos': 'Este aparelho não está registado. Desative e volte a ativar.',
};

let saved: Saved = { items: [], pendingRead: [] };
let savedUid: string | null = null;
let target: { id: string; projectId: string } | null = null;
let refreshing: Promise<void> | null = null;
let again = false;
let seenOnce = false;

const uidNow = () => useSyncStore.getState().user?.id ?? null;
function save(next: Partial<Saved>) {
  if (!savedUid) return;
  saved = { ...saved, ...next };
  localStorage.setItem(key(savedUid), JSON.stringify(saved));
  useNotifyStore.setState({ items: saved.items });
}

async function load() {
  const uid = uidNow();
  if (!centralRemote || !uid || uid !== savedUid) return;
  const { setState: set, getState: get } = useNotifyStore;
  try {
    for (const id of saved.pendingRead) {
      await centralRemote.markNotificationsRead(id);
      if (uid !== savedUid) return;
      save({ pendingRead: saved.pendingRead.filter((x) => x !== id) });
    }
    const server = await centralRemote.myNotifications();
    if (uid !== savedUid) return; // mudou de conta entretanto
    const known = new Set(saved.items.map((n) => n.id));
    const items = merge(server, saved.pendingRead, new Date().toISOString());
    const fresh = items.find((n) => !n.readAt && n.projectId && !known.has(n.id));
    save({ items });
    set({ available: true });
    // com push ligado é o aparelho que mostra o aviso; na primeira lista basta o contador
    if (fresh && seenOnce && get().push !== 'ligado') set({ toast: fresh });
    seenOnce = true;
  } catch (e) {
    if (e instanceof RemoteError && e.code === 'PGRST202') set({ available: false });
    // sem rede: fica a cópia guardada e tenta-se na próxima
  }
}

export const useNotifyStore = create<NotifyState>((set, get) => ({
  items: [],
  available: null,
  live: false,
  push: null,
  toast: null,
  message: null,
  opened: null,

  refresh() {
    // pedido durante outro: repete no fim, para não perder o que mudou entretanto
    if (refreshing) again = true;
    else {
      refreshing = (async () => {
        do {
          again = false;
          await load();
        } while (again);
      })().finally(() => (refreshing = null));
    }
    return refreshing;
  },

  async markRead(ids) {
    if (get().toast && ids.includes(get().toast!.id)) set({ toast: null });
    const todo = saved.items.filter((n) => ids.includes(n.id) && !n.readAt).map((n) => n.id);
    if (!todo.length) return;
    const now = new Date().toISOString();
    save({ items: saved.items.map((n) => (todo.includes(n.id) ? { ...n, readAt: now } : n)), pendingRead: [...saved.pendingRead, ...todo] });
    await get().refresh();
  },

  async openProject({ id, projectId }) {
    const sync = useSyncStore.getState;
    if (!projectId) {
      set({ message: 'Já não tem acesso a este projeto.' });
      await get().markRead([id]);
      return false;
    }
    // a notificação do sistema só traz o id: o tipo vem da lista
    if (!saved.items.some((n) => n.id === id)) await get().refresh();
    const notice = saved.items.find((n) => n.id === id);
    const find = () => sync().projects.find((p) => (p.remoteId ?? p.id) === projectId && !p.revoked && !p.deletedAt);
    if (!find()) {
      // projeto ainda não recebido neste aparelho: a lista vem do servidor, que confirma o acesso
      set({ message: 'A abrir o projeto…' });
      for (let i = 0; sync().busy && i < 120; i++) await new Promise((r) => setTimeout(r, 500));
      if (!find()) await sync().syncNow();
    }
    const p = find();
    if (!p) {
      set({ message: sync().lastError ? 'Sem ligação à base central: abra o projeto quando houver rede. O aviso fica na lista.' : 'Já não tem acesso a este projeto.' });
      return false;
    }
    await sync().setActive(p.id);
    if (notice?.kind === 'registo-para-validar') {
      set({ message: null, toast: null });
      await openRecord(notice.docId ?? null);
    } else set({ message: null, toast: null, opened: { projectId: p.id, n: (get().opened?.n ?? 0) + 1 } });
    await get().markRead([id]);
    return true;
  },

  async setPush(on) {
    if (!centralRemote) return;
    try {
      if (on) set({ push: await enablePush(centralRemote), message: null });
      else {
        await disablePush(centralRemote);
        set({ push: 'desligado', message: null });
      }
    } catch (e) {
      set({ message: `Não foi possível ${on ? 'ativar' : 'desativar'} as notificações: ${(e as Error).message}` });
    }
  },

  async testPush() {
    try {
      const r = await centralRemote!.testPush();
      set({ message: TEST_TEXT[r] ?? 'O envio falhou.' });
    } catch (e) {
      set({ message: (e as Error).message });
    }
  },

  dismiss: () => set({ toast: null, message: null }),
}));

const waitSync = async () => {
  for (let i = 0; useSyncStore.getState().busy && i < 120; i++) await new Promise((r) => setTimeout(r, 500));
};

/** Abre em Pinturas o registo do aviso (recebe-o primeiro, se ainda não estiver neste aparelho). */
async function openRecord(docId: string | null) {
  let doc = docId ? await measureDb.prodDocs.get(docId) : undefined;
  if (docId && !doc) {
    await waitSync();
    await useSyncStore.getState().syncNow();
    doc = await measureDb.prodDocs.get(docId);
  }
  const ui = useProdUi.getState();
  ui.show(doc?.kind === 'folha' ? 'registos' : 'diarios');
  if (doc && !doc.deletedAt) ui.openDoc(doc.id);
  else if (docId) useNotifyStore.setState({ message: 'O registo ainda não chegou a este aparelho. Sincronize quando houver rede.' });
}

/** Abre o projeto pedido por uma notificação do sistema (ou espera que a pessoa entre na conta). */
async function follow(t: { id: string; projectId: string }) {
  target = null;
  if (!uidNow()) {
    target = t;
    useNotifyStore.setState({ message: 'Entre na sua conta para abrir o projeto partilhado.' });
    return;
  }
  await useSyncStore.getState().loadProjects();
  await useNotifyStore.getState().openProject(t);
}

let started = false;
export function startNotifications() {
  if (started || !centralRemote) return;
  started = true;
  const remote = centralRemote;
  const st = useNotifyStore.getState;
  let disconnect: (() => void) | undefined;

  const t = parseTarget(location.search);
  if (t) history.replaceState(history.state, '', location.pathname + location.hash); // recarregar não repete

  async function account(uid: string | null) {
    if (uid === savedUid) return;
    disconnect?.();
    disconnect = undefined;
    savedUid = uid;
    seenOnce = false;
    saved = uid ? loadSaved(uid) : { items: [], pendingRead: [] };
    useNotifyStore.setState({ items: saved.items, toast: null, message: null, live: false, push: null, available: null });
    if (!uid) return;
    await st().refresh();
    if (st().available === false || uid !== savedUid) return;
    disconnect = connectRealtime({
      ...remote.realtime,
      userId: uid,
      token: () => remote.accessToken(),
      onChange: () => void st().refresh(),
      onState: (live) => useNotifyStore.setState({ live }),
    });
    const push = await checkPush(remote).catch(() => null);
    if (uid === savedUid) useNotifyStore.setState({ push });
  }

  beforeSignOut.add(() => disablePush(remote, true).catch(() => undefined));
  useSyncStore.subscribe((s, prev) => {
    if (s.user?.id !== prev.user?.id) {
      const pending = target;
      void account(s.user?.id ?? null);
      if (s.user && pending) void follow(pending);
    } else if (prev.busy && !s.busy) void st().refresh(); // a cada sincronização
  });
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void st().refresh());
  navigator.serviceWorker?.addEventListener('message', (e: MessageEvent<{ type?: string; id?: string; projectId?: string }>) => {
    const d = e.data;
    if (d?.type === 'AVISO') void st().refresh();
    if (d?.type === 'ABRIR_PROJETO' && d.id && d.projectId) void follow({ id: d.id, projectId: d.projectId });
  });
  void account(uidNow());
  if (t) void follow(t);
}
