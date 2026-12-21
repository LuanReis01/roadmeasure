/**
 * Notificações de partilha na aplicação: central, tempo real, push e abertura do projeto. O servidor é
 * a base real das migrações (PGlite) atrás de um fetch simulado; o WebSocket e o navegador são simulados.
 * Dados FICTÍCIOS.
 */
import './browser-env';
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asUser, createDb, createUser } from '../../../db/test/pg';
import { connectRealtime } from '../src/features/notify/realtime';
import { pushSupport } from '../src/features/notify/push';
import { notificationUrl, pushNotification } from '../src/pwa/swLogic';
import { loadSw } from './sw-env';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { newLine } from '../src/features/producao/model';

const A = '00000000-0000-4000-8000-0000000022a0';
const B = '00000000-0000-4000-8000-0000000022b0';
const URL_ = 'https://teste.supabase.co';
let db: PGlite;
let online = true;

class FakeWs {
  static all: FakeWs[] = [];
  readyState = 1;
  sent: { topic: string; event: string; ref: string; payload: Record<string, never> }[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;
  constructor(readonly url: string) {
    FakeWs.all.push(this);
  }
  send(s: string) {
    this.sent.push(JSON.parse(s));
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  msg(event: string, payload: unknown, topic = `realtime:avisos-${B}`, ref: string | null = null) {
    this.onmessage?.({ data: JSON.stringify({ topic, event, payload, ref }) });
  }
}

/** PostgREST mínimo: POST /rest/v1/rpc/<função> com a identidade de B. */
async function api(input: string, init?: RequestInit): Promise<Response> {
  if (!online) throw new TypeError('sem rede');
  const fn = /\/rest\/v1\/rpc\/(\w+)$/.exec(input)?.[1];
  if (!fn) return new Response('{}', { status: 404 });
  const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
  const names = Object.keys(args);
  await asUser(db, B);
  try {
    const r = await db.query<{ r: unknown }>(`select rm.${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`, names.map((k) => (k === 'ops' ? JSON.stringify(args[k]) : args[k])));
    return new Response(JSON.stringify(r.rows[0]?.r ?? null));
  } catch (e) {
    return new Response(JSON.stringify({ message: (e as Error).message }), { status: 400 });
  }
}
async function share(name: string): Promise<string> {
  const id = randomUUID();
  await asUser(db, A);
  await db.query('select rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id, base_rev: null, data: { name, deviceId: 'd' } }])]);
  await db.query(`select rm.add_member($1, 'b@teste.invalid', 'editor')`, [id]);
  return id;
}

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Ana (teste)', 'a@teste.invalid');
  await createUser(db, B, 'Bruno (teste)', 'b@teste.invalid');
}, 120000);

describe('tempo real (protocolo do Supabase Realtime)', () => {
  beforeEach(() => {
    FakeWs.all = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWs);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const start = async (token = async () => 'T1') => {
    const onChange = vi.fn();
    const onState = vi.fn();
    const stop = connectRealtime({ url: URL_, anonKey: 'pub', userId: B, token, onChange, onState });
    await vi.advanceTimersByTimeAsync(0);
    const ws = FakeWs.all[0];
    ws.onopen!();
    return { onChange, onState, stop, ws };
  };

  it('entra no canal só com os avisos da própria pessoa e a sessão dela', async () => {
    const { ws, onChange, onState } = await start();
    expect(ws.url).toBe('wss://teste.supabase.co/realtime/v1/websocket?apikey=pub&vsn=1.0.0');
    expect(ws.sent[0]).toMatchObject({ event: 'phx_join', payload: { access_token: 'T1', config: { postgres_changes: [{ event: 'INSERT', schema: 'rm', table: 'notifications', filter: `user_id=eq.${B}` }] } } });
    ws.msg('phx_reply', { status: 'ok' }, undefined, '1');
    expect(onState).not.toHaveBeenCalled(); // ainda não está a ouvir a tabela
    ws.msg('system', { extension: 'postgres_changes', status: 'ok' });
    expect(onState).toHaveBeenLastCalledWith(true);
    ws.msg('postgres_changes', {});
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('sinal de vida, renovação da sessão e nova ligação quando o servidor não responde', async () => {
    let t = 'T1';
    const { ws, onState } = await start(async () => t);
    t = 'T2';
    await vi.advanceTimersByTimeAsync(25_000);
    expect(ws.sent.map((m) => m.event)).toEqual(['phx_join', 'heartbeat', 'access_token']);
    ws.msg('phx_reply', { status: 'ok' }, 'phoenix', ws.sent[1].ref);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(ws.readyState).toBe(1);
    await vi.advanceTimersByTimeAsync(25_000); // sem resposta ao segundo sinal
    expect(onState).toHaveBeenLastCalledWith(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeWs.all).toHaveLength(2);
  });

  it('parar não volta a ligar', async () => {
    const { stop } = await start();
    stop();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(FakeWs.all).toHaveLength(1);
  });
});

describe('central de notificações contra a base real', () => {
  type Store = typeof import('../src/features/notify/notifyStore');
  type Sync = typeof import('../src/features/sync/syncStore');
  let N: Store;
  let S: Sync;
  const swListeners: ((e: { data: unknown }) => void)[] = [];
  let early: string;

  beforeAll(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', URL_);
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'pub');
    vi.stubGlobal('WebSocket', FakeWs);
    FakeWs.all = [];
    vi.stubGlobal('fetch', vi.fn(api));
    vi.stubGlobal('document', { addEventListener: () => undefined, visibilityState: 'visible' });
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'teste', maxTouchPoints: 0, serviceWorker: { addEventListener: (_: string, f: (e: { data: unknown }) => void) => swListeners.push(f) } });
    vi.stubGlobal('window', globalThis);
    early = await share('Partilhado com a aplicação fechada');
    vi.stubGlobal('location', { search: '', pathname: '/', hash: '' });
    localStorage.setItem('roadmeasure.session', JSON.stringify({ accessToken: 'T', refreshToken: 'R', expiresAt: Date.now() / 1000 + 3600, user: { id: B, email: 'b@teste.invalid' } }));
    S = await import('../src/features/sync/syncStore');
    N = await import('../src/features/notify/notifyStore');
    N.startNotifications();
  }, 60000);
  const st = () => N.useNotifyStore.getState();

  it('quem esteve sem rede encontra o aviso ao abrir (sem janela por cima do mapa)', async () => {
    await vi.waitFor(() => expect(st().items).toHaveLength(1));
    expect(st().items[0]).toMatchObject({ projectId: early, projectName: 'Partilhado com a aplicação fechada', actorName: 'Ana (teste)', readAt: null });
    expect(st().toast).toBeNull();
    await vi.waitFor(() => expect(st().push).toBe('sem-suporte'));
  });

  it('com a aplicação aberta, o tempo real traz o aviso novo, uma só vez', async () => {
    await vi.waitFor(() => expect(FakeWs.all).toHaveLength(1));
    const id = await share('Ao vivo');
    FakeWs.all[0].msg('postgres_changes', {});
    await vi.waitFor(() => expect(st().toast?.projectId).toBe(id));
    st().dismiss();
    FakeWs.all[0].msg('postgres_changes', {}); // repetido
    await st().refresh();
    expect(st().toast).toBeNull();
    expect(st().items.filter((n) => n.projectId === id)).toHaveLength(1);
  });

  it('abrir o aviso recebe o projeto, ativa-o e marca como lido no servidor', async () => {
    const n = st().items.find((x) => x.projectId === early)!;
    expect(await st().openProject(n)).toBe(true);
    const active = S.useSyncStore.getState();
    expect(active.projects.find((p) => p.id === active.activeProject)).toMatchObject({ remoteId: early, role: 'editor' });
    expect(st().opened?.projectId).toBe(active.activeProject);
    await asUser(db, B);
    const r = await db.query<{ r: { id: string; readAt: string | null }[] }>('select rm.my_notifications() r');
    expect(r.rows[0].r.find((x) => x.id === n.id)!.readAt).not.toBeNull();
  });

  it('tocar na notificação do sistema com a aplicação já aberta abre o projeto', async () => {
    const id = await share('Pelo sistema');
    swListeners[0]({ data: { type: 'AVISO' } });
    await vi.waitFor(() => expect(st().items.some((n) => n.projectId === id)).toBe(true));
    const n = st().items.find((x) => x.projectId === id)!;
    swListeners[0]({ data: { type: 'ABRIR_PROJETO', id: n.id, projectId: id } });
    await vi.waitFor(() => expect(S.useSyncStore.getState().activeProject).toBe(id));
    await vi.waitFor(() => expect(st().items.find((x) => x.id === n.id)!.readAt).not.toBeNull());
  });

  it('leitura sem rede fica guardada e segue quando a rede volta', async () => {
    const n = st().items.find((x) => !x.readAt)!;
    online = false;
    await st().markRead([n.id]);
    expect(st().items.find((x) => x.id === n.id)!.readAt).not.toBeNull();
    expect(N.loadSaved(B).pendingRead).toEqual([n.id]);
    online = true;
    await st().refresh();
    expect(N.loadSaved(B).pendingRead).toEqual([]);
    expect(st().items.every((x) => x.readAt)).toBe(true);
  });

  it('um aviso ou endereço de um projeto sem acesso não abre nada', async () => {
    const id = randomUUID();
    await asUser(db, A);
    await db.query('select rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id, base_rev: null, data: { name: 'Alheio', deviceId: 'd' } }])]);
    const before = S.useSyncStore.getState().activeProject;
    expect(await st().openProject({ id: randomUUID(), projectId: id })).toBe(false);
    expect(st().message).toMatch(/não tem acesso/);
    expect(S.useSyncStore.getState().activeProject).toBe(before);
    expect(JSON.stringify(S.useSyncStore.getState().projects)).not.toContain('Alheio');
  });

  it('registo à espera da validação (0021): o aviso abre o registo em Pinturas e fica lido', async () => {
    const pid = randomUUID();
    const did = randomUUID();
    await asUser(db, B);
    await db.query('select rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id: pid, base_rev: null, data: { name: 'Obra do Bruno', deviceId: 'd' } }])]);
    const data = { number: '', date: '2026-12-21', cliente: '', local: '', centroCusto: '', chefe: 'B', responsavel: '', notes: '', lines: [newLine(CATALOG_SEED.find((c) => c.id === 'lbc-012')!, { qty: 2, by: 'B' })], photos: [], folhas: [], equipa: [], meios: [], materiais: [], textos: {} };
    const r = await db.query<{ r: { doc: { rev: number } } }>('select rm.prod_save($1::jsonb, null, $2, $3) r', [JSON.stringify({ id: did, projectId: pid, kind: 'diario', deletedAt: null, data }), randomUUID(), '']);
    await db.query("select rm.prod_transition($1, 'submeter', $2, '', '')", [did, r.rows[0].r.doc.rev]);
    swListeners[0]({ data: { type: 'AVISO' } });
    await vi.waitFor(() => expect(st().items.some((x) => x.docId === did)).toBe(true));
    const n = st().items.find((x) => x.docId === did)!;
    expect(n).toMatchObject({ kind: 'registo-para-validar', projectId: pid, projectName: 'Obra do Bruno', docLabel: 'Registo diário DP-0001', readAt: null });
    const { useProdUi } = await import('../src/features/producao/prodUi');
    const opened = st().opened;
    // pela notificação do sistema (só traz o id e a empreitada)
    swListeners[0]({ data: { type: 'ABRIR_PROJETO', id: n.id, projectId: pid } });
    await vi.waitFor(() => expect(useProdUi.getState()).toMatchObject({ open: true, view: 'diarios', docId: did }), { timeout: 15000 });
    expect(S.useSyncStore.getState().projects.find((p) => p.id === S.useSyncStore.getState().activeProject)?.remoteId).toBe(pid);
    expect(st().opened).toBe(opened); // não abre o painel das medições por cima
    await vi.waitFor(() => expect(st().items.find((x) => x.id === n.id)!.readAt).not.toBeNull());
    useProdUi.getState().close();
  }, 30000);

  it('ao sair da conta, os avisos deixam de se ver', async () => {
    await S.useSyncStore.getState().signOut();
    expect(st().items).toEqual([]);
    expect(FakeWs.all.at(-1)!.readyState).toBe(3);
  });

  it('endereço de abertura: só aceita identificadores válidos', () => {
    const id = randomUUID();
    const p = randomUUID();
    expect(N.parseTarget(notificationUrl('/', { id, projectId: p }).slice(1))).toEqual({ id, projectId: p });
    expect(N.parseTarget('?notificacao=1&projeto=x')).toBeNull();
    expect(N.parseTarget('')).toBeNull();
  });
});

describe('push no aparelho', () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = (userAgent: string, extra: object = {}, api_ = true) => ({ ...(api_ ? { PushManager: 1, Notification: 1 } : {}), navigator: { userAgent, maxTouchPoints: 5, serviceWorker: {}, ...extra } });

  it('iPhone e iPad só com a aplicação instalada; restantes conforme o navegador', () => {
    expect(pushSupport(env('iPhone', {}, false))).toBe('instalar');
    expect(pushSupport(env('Macintosh', {}, false))).toBe('instalar'); // iPad
    expect(pushSupport(env('iPhone', { standalone: true }))).toBe('ok');
    expect(pushSupport(env('iPhone', { standalone: true }, false))).toBe('sem-suporte'); // iOS anterior a 16.4
    expect(pushSupport(env('Macintosh', { maxTouchPoints: 0 }))).toBe('ok');
    expect(pushSupport(env('Android'))).toBe('ok');
    expect(pushSupport(env('Android', {}, false))).toBe('sem-suporte');
  });

  it('mensagem ilegível ainda mostra um aviso (obrigatório nos navegadores)', () => {
    expect(pushNotification('{x', '/')).toMatchObject({ title: 'RoadMeasure', options: { tag: 'roadmeasure' } });
    expect(pushNotification(undefined, '/').options.body).toBeTruthy();
    expect(notificationUrl('/', { id: '', projectId: '' })).toBe('/');
  });

  it('service worker: mostra o aviso, e o toque usa a janela aberta ou abre uma nova', async () => {
    const shown: unknown[][] = [];
    const client = { postMessage: vi.fn(), focus: vi.fn(async () => undefined) };
    let windows: unknown[] = [];
    const openWindow = vi.fn(async () => null);
    const sw = await loadSw({ registration: { showNotification: async (...a: unknown[]) => void shown.push(a) }, clients: { matchAll: async () => windows, openWindow } });
    const payload = { id: 'i1', projectId: 'p1', title: 'Projeto partilhado consigo', body: 'Ana partilhou' };
    await sw.fire('push', { data: { text: () => JSON.stringify(payload) } });
    expect(shown[0]).toEqual(['Projeto partilhado consigo', expect.objectContaining({ body: 'Ana partilhou', tag: 'i1', data: { id: 'i1', projectId: 'p1' } })]);

    const close = vi.fn();
    const click = () => sw.fire('notificationclick', { notification: { close, data: { id: 'i1', projectId: 'p1' } } });
    await click();
    expect(openWindow).toHaveBeenCalledWith('/?notificacao=i1&projeto=p1');
    windows = [client];
    await click();
    expect(openWindow).toHaveBeenCalledTimes(1);
    expect(client.postMessage).toHaveBeenCalledWith({ type: 'ABRIR_PROJETO', id: 'i1', projectId: 'p1' });
    expect(client.focus).toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(2);
  });
});
