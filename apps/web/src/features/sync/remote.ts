/**
 * Ligação à base central (Supabase: Auth + API REST/PostgREST), só com fetch — sem SDK.
 * Opcional: sem VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY a aplicação funciona só localmente.
 *
 * Segurança: só a chave PÚBLICA (anon/publishable) é usada no navegador; o acesso aos dados é
 * decidido pelo RLS da base com o token da sessão do utilizador. Nunca colocar aqui a service_role.
 */
import type { SurveyMeta } from '../measure/db';
import type { DocumentsApi } from '../documentos/types';
import { ACCOUNT_FN, NOT_INSTALLED, passwordMessage, type CreatedPerson, type NewPerson } from '../empresa/account';
import type { Cargo, CompanyApi } from '../empresa/cargo';
import type { CatalogItem } from '../producao/model';
import type { ServerDoc, ServerHistory, ServerImage, ServerSettings } from '../producao/types';
import type { AppNotification } from '../notify/notifyStore';
import { body, RemoteError, request, type HttpResponse } from './http';

export { RemoteError };

export interface ServerOp {
  op_id: string;
  entity: 'measurement' | 'project' | 'pk_ref' | 'track' | 'element';
  id: string;
  base_rev: number | null;
  data: Record<string, unknown>;
  reason?: string;
  action?: string;
}

export interface OpResult {
  op_id: string;
  entity: string;
  id: string;
  status: 'aplicada' | 'conflito' | 'recusada';
  rev?: number;
  duplicada?: boolean;
  server?: Record<string, unknown> | null;
  error?: string;
  code?: string;
}

export interface PullResult {
  cursor: string;
  changes: { entity: string; id: string; rev: number; data: Record<string, unknown> }[];
}

export type Role = 'dono' | 'editor' | 'leitor';

/** Projeto de que o utilizador é membro (rm.my_projects). */
export interface RemoteProject {
  id: string;
  name: string;
  description: string;
  /** E8: dados do levantamento (ausente numa base sem a migração 0007). */
  survey?: SurveyMeta;
  ownerId: string;
  /** papel que conta, já com o cargo da pessoa */
  role: Role;
  /** migração 0023: criado por esta conta; gere as pessoas; vê os preços */
  mine?: boolean;
  manage?: boolean;
  prices?: boolean;
  rev: number;
  addedAt: string;
  deletedAt: string | null;
}

/** Membro de um projeto (rm.project_members_list). */
export interface Member {
  userId: string;
  name: string;
  email: string | null;
  role: Role;
  /** migração 0023 (null = cargos por usar) */
  cargo?: Cargo | null;
  addedAt: string;
}

/** O que o motor de sincronização precisa do servidor (implementado pelo Supabase ou, nos testes, pelo PGlite). */
export interface Remote {
  push(ops: ServerOp[]): Promise<OpResult[]>;
  pull(since: string, project?: string | null): Promise<PullResult>;
  myProjects(): Promise<RemoteProject[]>;
  /** Ficheiros privados (Supabase Storage); opcional. */
  files?: FileStore;
  /** Histórico das calibrações de PK (migração 0013); opcional. */
  calibrations?: CalibrationApi;
  /** Folhas de medições, diários e catálogo de pintura (migração 0015); opcional. */
  production?: ProductionApi;
  /** Documentos do projeto: lista de preços e auto de medições (migração 0022); opcional. */
  documents?: DocumentsApi;
  /** Conjuntos de PK partilhados por projeto (migração 0014); opcional. */
  datasets?: DatasetApi;
  /** Cargos da empresa (migração 0023); opcional. */
  company?: CompanyApi;
}

export interface SharedDataset {
  datasetId: string;
  projectId: string;
  projectName: string;
  sharedBy: string;
  mine: boolean;
  canRemove: boolean;
  sharedAt: string;
  meta: Record<string, unknown>;
}

export interface DatasetApi {
  list(): Promise<SharedDataset[]>;
  share(project: string, dataset: string, meta: object): Promise<unknown>;
  unshare(project: string, dataset: string): Promise<unknown>;
}

export interface ProductionApi {
  catalogPull(since: number): Promise<{ cursor: number; manager: boolean; items: CatalogItem[] }>;
  catalogHistory(id: string): Promise<(CatalogItem & { reason: string })[]>;
  catalogSave(item: CatalogItem, base: number | null, reason: string): Promise<{ id: string; version: number }>;
  imageGet(hash: string): Promise<ServerImage | null>;
  imagePut(i: ServerImage): Promise<string>;
  pull(project: string, since: number): Promise<{ cursor: number; docs: ServerDoc[]; settings: ServerSettings }>;
  save(doc: object, base: number | null, op: string, reason: string): Promise<{ status: 'aplicada' | 'conflito'; doc: ServerDoc }>;
  transition(doc: string, action: string, rev: number, notes: string, reason: string): Promise<{ status: string; doc: ServerDoc }>;
  history(doc: string): Promise<ServerHistory>;
  saveSettings(project: string, data: object): Promise<ServerSettings>;
  setFunctions(project: string, user: string, funcs: string[]): Promise<ServerSettings>;
}

export interface CalibrationApi {
  push(items: object[]): Promise<{ id: string; status: 'aplicada' | 'recusada'; error?: string }[]>;
  pull(since: number): Promise<{ cursor: number; items: Record<string, unknown>[] }>;
}

export interface FileStore {
  /** Cria ou substitui um ficheiro. */
  put(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(bucket: string, path: string): Promise<Uint8Array>;
  /** Ficheiros de uma pasta (nomes relativos à pasta). Opcional: sem ele nada é recebido. */
  list?(bucket: string, folder: string): Promise<{ name: string; updatedAt: string | null }[]>;
  remove?(bucket: string, path: string): Promise<void>;
}

/** Gestão de membros (só o dono pode alterar; o servidor verifica). */
export interface ProjectAdmin {
  members(project: string): Promise<Member[]>;
  addMember(project: string, email: string, role: Exclude<Role, 'dono'>): Promise<{ changed: boolean }>;
  setMemberRole(project: string, user: string, role: Exclude<Role, 'dono'>): Promise<{ changed: boolean }>;
  removeMember(project: string, user: string): Promise<{ changed: boolean }>;
}

export interface SessionUser {
  id: string;
  email: string;
  /** Entrou com a palavra-passe provisória, dada por quem lhe criou a conta. */
  provisional?: boolean;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  /** segundos desde 1970 */
  expiresAt: number;
  user: SessionUser;
}

export interface RemoteConfig {
  url: string;
  anonKey: string;
}

const SESSION_KEY = 'roadmeasure.session';

/**
 * Limpa um valor de configuração colado com o nome da variável, aspas ou espaços
 * (ex.: a linha inteira do .env, "VITE_SUPABASE_ANON_KEY=sb_publishable_…", colada numa
 * variável do GitHub). Sem isto a chave enviada ao Supabase é inválida (401).
 */
export function cleanEnvValue(raw: string | undefined, name: string): string | undefined {
  let v = raw?.trim();
  if (!v) return undefined;
  if (v.startsWith(`${name}=`)) v = v.slice(name.length + 1).trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) v = v.slice(1, -1).trim();
  return v || undefined;
}

export function remoteConfig(): RemoteConfig | null {
  // escrito por extenso para o Vite substituir no momento da compilação
  const url = cleanEnvValue(import.meta.env.VITE_SUPABASE_URL as string | undefined, 'VITE_SUPABASE_URL');
  const anonKey = cleanEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined, 'VITE_SUPABASE_ANON_KEY');
  return url && anonKey ? { url: url.replace(/\/+$/, ''), anonKey } : null;
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

function authMessage(status: number, body: { error_description?: string; msg?: string; message?: string; error_code?: string } | null): string {
  const code = body?.error_code ?? '';
  if (code === 'invalid_credentials') return 'Email ou palavra-passe incorretos.';
  if (code === 'email_not_confirmed') return 'O email ainda não foi confirmado.';
  if (status === 429) return 'Demasiadas tentativas. Aguarde um pouco.';
  return body?.error_description ?? body?.msg ?? body?.message ?? `Erro de autenticação (${status}).`;
}

function fileError(what: string, res: HttpResponse) {
  const b = body(res);
  return new RemoteError(`${what}: ${b?.message ?? b?.error ?? res.status}`, res.status);
}

function toSession(b: { access_token: string; refresh_token: string; expires_at?: number; expires_in?: number; user: { id: string; email: string; user_metadata?: { provisoria?: unknown } } }): Session {
  return {
    accessToken: b.access_token,
    refreshToken: b.refresh_token,
    expiresAt: b.expires_at ?? Math.floor(Date.now() / 1000) + (b.expires_in ?? 3600),
    user: { id: b.user.id, email: b.user.email, ...(b.user.user_metadata?.provisoria === true ? { provisional: true } : {}) },
  };
}

/** Sessão guardada neste aparelho: é a mesma para todas as janelas da aplicação. */
export function storedSession(): Session | null {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null');
  } catch {
    return null;
  }
}

/** Uma janela de cada vez a renovar a sessão (onde o navegador o permite). */
const oneWindow = <T>(fn: () => Promise<T>): Promise<T> => {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return locks ? (locks.request(SESSION_KEY, fn) as Promise<T>) : fn();
};
const fresh = (s: Session) => s.expiresAt - Date.now() / 1000 > 60;

/** Cliente Supabase mínimo: sessão (email + palavra-passe) e chamadas às funções rm.sync_*. */
export class SupabaseRemote implements Remote, ProjectAdmin {
  private session: Session | null;
  private refreshing: Promise<Session> | null = null;
  /** Durante uma sincronização: a única conta em nome de quem se pode pedir ou enviar. */
  onlyUser: string | null = null;
  /** Chamado quando outra janela entra, sai ou muda de conta. */
  onOtherWindow: (() => void) | null = null;

  constructor(private cfg: RemoteConfig) {
    this.session = storedSession();
    if (typeof window === 'undefined' || !window.addEventListener) return;
    window.addEventListener('storage', (e) => {
      // key null: o armazenamento foi todo limpo
      if (e.key !== SESSION_KEY && e.key !== null) return;
      const before = this.session?.user.id;
      this.session = storedSession();
      if (before !== this.session?.user.id) this.onOtherWindow?.();
    });
  }

  get user() {
    return this.session?.user ?? null;
  }

  private save(s: Session | null) {
    this.session = s;
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  }

  async signIn(email: string, password: string): Promise<Session> {
    const res = await request(`${this.cfg.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: this.cfg.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password }),
    });
    const b = body(res);
    if (!res.ok) throw new RemoteError(authMessage(res.status, b), res.status, b?.error_code);
    const s = toSession(b);
    this.save(s);
    return s;
  }

  async signOut() {
    const s = this.session;
    this.save(null);
    if (s) {
      await request(`${this.cfg.url}/auth/v1/logout`, { method: 'POST', headers: { apikey: this.cfg.anonKey, Authorization: `Bearer ${s.accessToken}` } }).catch(() => undefined);
    }
  }

  /**
   * Muda a palavra-passe desta conta. Com `current`, confirma-a primeiro (entra de novo: o Supabase pode
   * recusar a mudança numa sessão antiga). A sessão deste aparelho continua aberta.
   */
  async changePassword(next: string, current: string | null): Promise<void> {
    const before = this.session?.user;
    if (!before) throw new RemoteError('Sem sessão iniciada.', 401);
    if (current !== null) {
      await this.signIn(before.email, current).catch((e) => {
        throw e instanceof RemoteError && e.code === 'invalid_credentials' ? new RemoteError('A palavra-passe atual não está certa.', e.status, e.code) : e;
      });
    }
    const res = await request(`${this.cfg.url}/auth/v1/user`, {
      method: 'PUT',
      headers: { apikey: this.cfg.anonKey, Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: next, data: { provisoria: false } }),
    });
    const code = body(res)?.error_code as string | undefined;
    if (!res.ok) throw new RemoteError(passwordMessage(code, res.status), res.status, code);
    if (this.session?.user.id === before.id) this.save({ ...this.session, user: { id: before.id, email: before.email } });
  }

  /** Cria a conta de uma pessoa nova (só administradores: a função e a base verificam). */
  async createPerson(p: NewPerson): Promise<CreatedPerson> {
    const url = `${this.cfg.url}/functions/v1/${ACCOUNT_FN}`;
    let res: HttpResponse;
    try {
      res = await request(url, { method: 'POST', headers: { apikey: this.cfg.anonKey, Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(p) });
    } catch (e) {
      // sem a função instalada o navegador bloqueia o pedido, como se não houvesse rede: um pedido simples distingue
      if (e instanceof TypeError && (await request(url, { method: 'GET' }).catch(() => null))?.status === 404) throw new RemoteError(NOT_INSTALLED, 404);
      if (e instanceof TypeError) throw new RemoteError('Sem ligação à base central. Se a conta chegou a ser criada, repita com o mesmo e-mail: recebe outra palavra-passe provisória.', 0);
      throw e;
    }
    const b = body(res);
    if (res.status === 404) throw new RemoteError(NOT_INSTALLED, 404);
    if (!res.ok) throw new RemoteError(b?.message ?? `Erro do servidor (${res.status}).`, res.status, b?.code);
    return b as CreatedPerson;
  }

  /** Token válido (renova-o se faltar menos de 1 minuto). */
  private async token(): Promise<string> {
    if (this.session && !fresh(this.session)) {
      this.refreshing ??= oneWindow(() => this.refresh()).finally(() => (this.refreshing = null));
      await this.refreshing;
    }
    const s = this.session;
    if (!s) throw new RemoteError('Sem sessão iniciada.', 401);
    if (this.onlyUser && s.user.id !== this.onlyUser) throw new RemoteError('A conta mudou: a sincronização da conta anterior foi interrompida.', 401);
    return s.accessToken;
  }

  /**
   * Renova a sessão. Cada código de renovação só serve uma vez, e a aplicação pode estar aberta em mais
   * de uma janela: antes de renovar (e se o servidor recusar) vê-se se outra janela já o fez.
   */
  private async refresh(): Promise<Session> {
    const other = storedSession();
    if (other && other.refreshToken !== this.session?.refreshToken) this.session = other;
    const s = this.session;
    if (!s) throw new RemoteError('Sem sessão iniciada.', 401);
    if (fresh(s)) return s;
    const res = await request(`${this.cfg.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: this.cfg.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: s.refreshToken }),
    });
    if (res.ok) {
      const ns = toSession(body(res));
      // saiu-se da conta enquanto se renovava: não se volta a entrar
      if (this.session?.user.id !== s.user.id) throw new RemoteError('Sem sessão iniciada.', 401);
      this.save(ns);
      return ns;
    }
    const now = storedSession();
    if (now && now.refreshToken !== s.refreshToken && fresh(now)) return (this.session = now);
    // falha do servidor (não da sessão): continua-se com a sessão e tenta-se na próxima vez
    if (res.status !== 400 && res.status !== 401) throw new RemoteError(`A base central não respondeu bem (${res.status}). Tente de novo.`, res.status);
    // sessão revogada/expirada: é preciso entrar de novo (os dados locais ficam intactos)
    if (!now || now.refreshToken === s.refreshToken) this.save(null);
    throw new RemoteError('A sessão expirou. Entre de novo.', 401);
  }

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const res = await request(`${this.cfg.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: this.cfg.anonKey,
        Authorization: `Bearer ${await this.token()}`,
        'Content-Type': 'application/json',
        'Content-Profile': 'rm',
        'Accept-Profile': 'rm',
      },
      body: JSON.stringify(args),
    });
    const b = body(res);
    if (!res.ok) throw new RemoteError(b?.message ?? `Erro do servidor (${res.status}).`, res.status, b?.code);
    return b as T;
  }

  push(ops: ServerOp[]) {
    return this.rpc<OpResult[]>('sync_push', { ops });
  }

  pull(since: string, project: string | null = null) {
    return this.rpc<PullResult>('sync_pull', { since, p_project: project });
  }

  readonly datasets: DatasetApi = {
    list: () => this.rpc('my_shared_datasets', {}),
    share: (project, dataset, meta) => this.rpc('share_dataset', { p_project: project, p_dataset: dataset, p_meta: meta }),
    unshare: (project, dataset) => this.rpc('unshare_dataset', { p_project: project, p_dataset: dataset }),
  };

  readonly production: ProductionApi = {
    catalogPull: (since) => this.rpc('paint_catalog_pull', { p_since: since }),
    catalogHistory: (id) => this.rpc('paint_catalog_history', { p_id: id }),
    catalogSave: (item, base, reason) => this.rpc('paint_catalog_save', { p_item: item, p_base: base, p_reason: reason }),
    imageGet: (hash) => this.rpc('paint_image_get', { p_hash: hash }),
    imagePut: (i) => this.rpc('paint_image_put', { p_hash: i.hash, p_mime: i.mime, p_data: i.data, p_png: i.png, p_width: i.width, p_height: i.height, p_origin: i.origin, p_source: i.source }),
    pull: (project, since) => this.rpc('prod_pull', { p_project: project, p_since: since }),
    save: (doc, base, op, reason) => this.rpc('prod_save', { p_doc: doc, p_base: base, p_op: op, p_reason: reason }),
    transition: (doc, action, rev, notes, reason) => this.rpc('prod_transition', { p_doc: doc, p_action: action, p_rev: rev, p_notes: notes, p_reason: reason }),
    history: (doc) => this.rpc('prod_history', { p_doc: doc }),
    saveSettings: (project, data) => this.rpc('prod_settings_save', { p_project: project, p_data: data }),
    setFunctions: (project, user, funcs) => this.rpc('prod_set_functions', { p_project: project, p_user: user, p_funcs: funcs }),
  };

  readonly documents: DocumentsApi = {
    pull: (have) => this.rpc('project_docs_pull', { p_have: have }),
    save: (d, base, op) => this.rpc('project_doc_save', { p_doc: d, p_base: base, p_op: op }),
    filePut: (project, f) => this.rpc('project_file_put', { p_project: project, p_hash: f.hash, p_name: f.name, p_mime: f.mime, p_data: f.data }),
    fileGet: (project, hash) => this.rpc('project_file_get', { p_project: project, p_hash: hash }),
  };

  readonly company: CompanyApi = {
    me: () => this.rpc('my_company', {}),
    people: () => this.rpc('company_people', {}),
    setCargo: (user, cargo) => this.rpc('company_set_cargo', { p_user: user, p_cargo: cargo }),
  };

  readonly calibrations: CalibrationApi = {
    push: (items) => this.rpc('pk_calib_push', { p_items: items }),
    pull: (since) => this.rpc('pk_calib_pull', { p_since: since }),
  };

  myProjects() {
    return this.rpc<RemoteProject[]>('my_projects', {});
  }

  /** Supabase Storage (contentores privados; permissões pelas políticas da migração 0005). */
  readonly files: FileStore = {
    put: async (bucket, path, bytes, contentType) => {
      const res = await request(`${this.cfg.url}/storage/v1/object/${bucket}/${encodePath(path)}`, {
        method: 'POST',
        headers: { apikey: this.cfg.anonKey, Authorization: `Bearer ${await this.token()}`, 'Content-Type': contentType, 'x-upsert': 'true' },
        body: bytes as BodyInit,
      });
      if (!res.ok) throw fileError('Ficheiro não enviado', res);
    },
    get: async (bucket, path) => {
      const res = await request(`${this.cfg.url}/storage/v1/object/authenticated/${bucket}/${encodePath(path)}`, {
        headers: { apikey: this.cfg.anonKey, Authorization: `Bearer ${await this.token()}` },
      });
      if (!res.ok) throw fileError('Ficheiro não recebido', res);
      return res.bytes;
    },
    remove: async (bucket, path) => {
      const res = await request(`${this.cfg.url}/storage/v1/object/${bucket}/${encodePath(path)}`, {
        method: 'DELETE',
        headers: { apikey: this.cfg.anonKey, Authorization: `Bearer ${await this.token()}` },
      });
      if (!res.ok) throw fileError('Ficheiro não apagado', res);
    },
    list: async (bucket, folder) => {
      const out: { name: string; updatedAt: string | null }[] = [];
      for (let offset = 0; ; offset += 1000) {
        const res = await request(`${this.cfg.url}/storage/v1/object/list/${bucket}`, {
          method: 'POST',
          headers: { apikey: this.cfg.anonKey, Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ prefix: folder, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
        });
        if (!res.ok) throw fileError('Lista de ficheiros não recebida', res);
        const page = body(res) as { name: string; updated_at?: string | null }[];
        for (const o of page) out.push({ name: o.name, updatedAt: o.updated_at ?? null });
        if (page.length < 1000) return out;
      }
    },
  };

  // ── notificações (migração 0012) ──
  /** Para a ligação Realtime (a chave pública já vai na aplicação). */
  get realtime() {
    return { url: this.cfg.url, anonKey: this.cfg.anonKey };
  }

  accessToken() {
    return this.token();
  }

  myNotifications() {
    return this.rpc<AppNotification[]>('my_notifications', {});
  }

  markNotificationsRead(id: string) {
    return this.rpc<number>('mark_notifications_read', { p_id: id });
  }

  async registerPush(s: { endpoint: string; p256dh: string; auth: string }) {
    await this.rpc('register_push', { p_endpoint: s.endpoint, p_p256dh: s.p256dh, p_auth: s.auth });
  }

  async unregisterPush(endpoint: string) {
    await this.rpc('unregister_push', { p_endpoint: endpoint });
  }

  testPush() {
    return this.rpc<string>('test_push', {});
  }

  members(project: string) {
    return this.rpc<Member[]>('project_members_list', { p_project: project });
  }

  addMember(project: string, email: string, role: Exclude<Role, 'dono'>) {
    return this.rpc<{ changed: boolean }>('add_member', { p_project: project, p_email: email, p_role: role });
  }

  setMemberRole(project: string, user: string, role: Exclude<Role, 'dono'>) {
    return this.rpc<{ changed: boolean }>('set_member_role', { p_project: project, p_user: user, p_role: role });
  }

  removeMember(project: string, user: string) {
    return this.rpc<{ changed: boolean }>('remove_member', { p_project: project, p_user: user });
  }
}
