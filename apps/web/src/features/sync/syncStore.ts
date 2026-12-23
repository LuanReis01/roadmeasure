/**
 * Estado da ligação à base central. Sem configuração (VITE_SUPABASE_*) a aplicação fica em modo local.
 * Sincroniza ao entrar, ao voltar a ter rede, a cada 2 minutos e pouco depois de cada alteração local.
 * Cada conta tem os seus dados neste aparelho (store/account.ts): nunca se sincroniza com os de outra.
 */
import { create } from 'zustand';
import { accountChanged, isAccountKey, isAccountOpen, planAccount } from '../../store/account';
import { singleFlight } from '../../store/singleFlight';
import { measureDb, type LocalProject, type SurveyMeta } from '../measure/db';
import { useMeasureStore } from '../measure/measureStore';
import { isMissing } from '../producao/prodSync';
import type { CreatedPerson, NewPerson } from '../empresa/account';
import { myCargo, type Cargo, type CompanyPerson } from '../empresa/cargo';
import { useElementStore } from '../elements/elementStore';
import { usePhotoStore } from '../photos/photoStore';
import { activeProjectId, createProject, listProjects, setActiveProjectId } from '../measure/projects';
import { pkDb } from '../pk/db';
import { setUserName, userName } from '../pk/identity';
import { usePkStore } from '../pk/pkStore';
import { useTrackStore } from '../track/trackStore';
import { firstBaseBelongs, rescueUnsent } from './accounts';
import { emptyDatasetReport, shareDataset, syncDatasets, unshareDataset } from './datasetShare';
import { fileOrder } from './fileOrder';
import { allowOldRefs, retryRef } from './refSync';
import { remoteConfig, SupabaseRemote, type Member, type Role, type SessionUser } from './remote';
import { conflicts, deleteProject, publishProject, renameProject, resolveKeepMine, restoreProject, resolveUseServer, RECEIVING, syncCounts, SyncIncomplete, syncOnce, updateSurvey, type SyncReport } from './syncEngine';

export type SyncStatus = 'local' | 'sem-sessao' | 'a-sincronizar' | 'sincronizado' | 'pendente' | 'erro';

export interface RefusedItem {
  key: string;
  kind: 'medição' | 'percurso' | 'elemento' | 'referência PK';
  name: string;
  message: string;
  /** referências: id para "tentar de novo" */
  refId?: string;
}

interface SyncState {
  configured: boolean;
  user: SessionUser | null;
  status: SyncStatus;
  busy: boolean;
  online: boolean;
  last: SyncReport | null;
  lastError: string | null;
  /** Partes que falharam na última sincronização (o resto ficou feito). */
  partial: { part: string; message: string }[];
  counts: Awaited<ReturnType<typeof syncCounts>>;
  conflictList: Awaited<ReturnType<typeof conflicts>>;
  refusedList: RefusedItem[];
  /** projetos locais e projeto ativo */
  projects: LocalProject[];
  activeProject: string;
  /** cargo na empresa (null = cargos por usar) */
  cargo: Cargo | null;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  syncNow(): Promise<void>;
  refreshCounts(): Promise<void>;
  keepMine(seq: number): Promise<void>;
  useServer(seq: number): Promise<void>;
  sendOldRefs(): Promise<void>;
  retryRef(id: string): Promise<void>;
  loadProjects(): Promise<void>;
  setActive(id: string): Promise<void>;
  newProject(name: string): Promise<void>;
  /** Eliminação lógica (recuperável); ver syncEngine.deleteProject. */
  removeProject(id: string): Promise<void>;
  restoreProject(id: string): Promise<void>;
  /** Muda o nome (dono; ver syncEngine.renameProject). */
  renameProject(id: string, name: string): Promise<void>;
  /** E8: descrição e dados do levantamento (ver syncEngine.updateSurvey). */
  updateSurvey(id: string, input: { description?: string; survey: SurveyMeta }): Promise<void>;
  /** Partilha um conjunto de PK com os membros de um projeto (datasetShare.ts). */
  shareDataset(id: string, projectId: string): Promise<void>;
  /** `project`: id na base central. Devolve um aviso, se houver. */
  unshareDataset(id: string, project: string): Promise<string | null>;
  /** Contas da empresa (administradores e coordenadores). */
  people(): Promise<CompanyPerson[]>;
  setCargo(userId: string, cargo: Cargo): Promise<CompanyPerson[]>;
  /** Cria a conta de uma pessoa nova; devolve a palavra-passe provisória, que não fica guardada. */
  createPerson(p: NewPerson): Promise<CreatedPerson>;
  /** `current`: palavra-passe atual, para confirmar (null = acabou de entrar com a provisória). */
  changePassword(next: string, current: string | null): Promise<void>;
  members(projectId: string): Promise<Member[]>;
  addMember(projectId: string, email: string, role: Exclude<Role, 'dono'>): Promise<void>;
  setMemberRole(projectId: string, userId: string, role: Exclude<Role, 'dono'>): Promise<void>;
  removeMember(projectId: string, userId: string): Promise<void>;
}

const cfg = remoteConfig();
const remote = cfg ? new SupabaseRemote(cfg) : null;
/** Ligação partilhada com as notificações (features/notify). */
export const centralRemote = remote;
/** A fazer antes de terminar a sessão, enquanto ainda há autorização (ex.: desligar o push). */
export const beforeSignOut = new Set<() => Promise<unknown>>();

/** Conta com sessão, só se os dados abertos nesta página forem os dela. */
const openUser = () => (remote?.user && isAccountOpen(remote.user.id) ? remote.user : null);
/** Trocar de conta recarrega a página: não a meio de um percurso ou de um desenho. */
const working = () => !!useTrackStore.getState().session || !!useMeasureStore.getState().draft;
/** Sincronização em curso, e se entretanto houve mais alterações para enviar. */
let running: Promise<void> | null = null;
let again = false;

function statusOf(s: Pick<SyncState, 'configured' | 'user' | 'counts' | 'lastError' | 'partial'>): SyncStatus {
  if (!s.configured) return 'local';
  if (!s.user) return 'sem-sessao';
  if (s.lastError) return 'erro';
  const c = s.counts;
  return c.pending + c.conflicts + c.refused + c.refConflicts + s.partial.length > 0 ? 'pendente' : 'sincronizado';
}

function needRemote() {
  if (!remote || !useSyncStore.getState().user) throw new Error('Entre na base central para gerir a partilha.');
  return remote;
}

/** Id do projeto na base central (cria-o primeiro, se ainda só existir neste dispositivo). */
async function remoteIdOf(projectId: string) {
  return publishProject(needRemote(), projectId);
}

/** Estado das partilhas depois de uma alteração. */
async function refreshShares() {
  const rep = emptyDatasetReport();
  await syncDatasets(needRemote(), rep);
  if (rep.changed) await usePkStore.getState().refresh();
}

export const useSyncStore = create<SyncState>((set, get) => ({
  configured: !!remote,
  user: openUser(),
  status: 'local',
  busy: false,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  last: null,
  lastError: null,
  partial: [],
  counts: { pending: 0, conflicts: 0, refused: 0, refConflicts: 0, refsWaiting: 0 },
  conflictList: [],
  refusedList: [],
  projects: [],
  activeProject: activeProjectId(),
  cargo: myCargo(),

  async refreshCounts() {
    const uid = get().user?.id ?? null;
    const [counts, conflictList, ops, refs] = await Promise.all([syncCounts(uid), conflicts(), measureDb.outbox.toArray(), pkDb.refs.toArray()]);
    const refusedOps = ops.filter((o) => o.error && !o.conflict);
    const refusedList: RefusedItem[] = await Promise.all(
      refusedOps.map(async (o) => {
        const base = { key: `op-${o.seq}`, message: o.error!.message };
        if (o.entity === 'track') return { ...base, kind: 'percurso' as const, name: (await measureDb.tracks.get(o.entityId))?.name ?? o.entityId };
        if (o.entity === 'measurement') return { ...base, kind: 'medição' as const, name: (await measureDb.measurements.get(o.entityId))?.name ?? o.entityId };
        const e = await measureDb.elements.get(o.entityId);
        return { ...base, kind: 'elemento' as const, name: e ? `${e.type}${e.road ? ` · ${e.road}` : ''}` : o.entityId };
      }),
    );
    for (const r of refs) {
      if (r.syncError && r.syncError.rev === r.rev) refusedList.push({ key: `ref-${r.id}`, kind: 'referência PK', name: `${r.road} PK ${(r.pk / 1000).toFixed(3).replace('.', '+')}`, message: r.syncError.message, refId: r.id });
    }
    set({ counts, conflictList, refusedList });
    set({ status: get().busy ? 'a-sincronizar' : statusOf(get()) });
  },

  async signIn(email, password) {
    if (!remote) throw new Error('Base central não configurada.');
    await running?.catch(() => undefined); // uma sincronização da conta anterior ainda a acabar
    const s = await remote.signIn(email, password);
    try {
      const plan = await planAccount(s.user.id, () => firstBaseBelongs(remote));
      if (plan.reload && working()) throw new Error('Termine primeiro o percurso ou a medição que tem aberta: pertence à conta usada antes neste aparelho.');
      plan.commit();
      if (plan.reload) {
        // outra conta: a página recarrega com os dados dela (os da anterior ficam guardados)
        location.reload();
        return new Promise(() => undefined);
      }
    } catch (e) {
      await remote.signOut();
      throw e;
    }
    if (!userName()) setUserName(s.user.email.split('@')[0]);
    set({ user: s.user, lastError: null });
    await get().syncNow();
  },

  async signOut() {
    // no máximo 4 s: sair da conta não pode ficar preso por falta de rede
    if (get().user) await Promise.race([Promise.all([...beforeSignOut].map((f) => f())), new Promise((r) => setTimeout(r, 4000))]);
    await remote?.signOut();
    set({ user: null, last: null, lastError: null, partial: [] });
    await get().refreshCounts();
  },

  async syncNow() {
    const { user } = get();
    if (!remote || !user || !isAccountOpen(user.id)) return;
    if (running) {
      again = true; // as alterações feitas entretanto vão logo a seguir
      return;
    }
    running = (async () => {
      set({ busy: true, status: 'a-sincronizar' });
      remote.onlyUser = user.id;
      try {
        let last: SyncReport | null = null;
        try {
          last = await syncOnce(remote, user.id);
          set({ last, lastError: null, partial: [] });
          if (await rescueUnsent()) {
            await useMeasureStore.getState().load();
            again = true;
          }
        } catch (e) {
          const inc = e instanceof SyncIncomplete ? e : null;
          last = inc?.report ?? null;
          // o essencial passou e só falhou uma parte: não é "sem ligação"
          if (inc && navigator.onLine && !inc.stopped && !inc.failures.some((f) => f.part === RECEIVING)) set({ last, lastError: null, partial: inc.failures });
          else set({ lastError: navigator.onLine ? (e as Error).message : 'Sem rede — as alterações ficam guardadas neste dispositivo.', partial: [], user: openUser() });
        }
        if (last && (last.received || last.conflicts || last.projectsAdded)) {
          await useMeasureStore.getState().load();
          await useElementStore.getState().load();
        }
        // as fotografias acabadas de chegar aparecem logo, sem trocar de projeto
        if (last?.photosReceived) await usePhotoStore.getState().load();
        if (last && (last.refs.received || last.refs.conflicts || last.refs.applied || last.calibrations.received || last.calibrations.sent || last.datasets.changed)) await usePkStore.getState().refresh();
      } finally {
        remote.onlyUser = null;
        set({ busy: false });
        await get().loadProjects();
        await get().refreshCounts();
      }
    })().finally(() => (running = null));
    await running;
    const more = again && !get().lastError;
    again = false;
    if (more) await get().syncNow();
  },

  async keepMine(seq) {
    await resolveKeepMine(seq);
    await useElementStore.getState().load();
    await useMeasureStore.getState().load();
    await get().syncNow();
    await get().refreshCounts();
  },

  async useServer(seq) {
    await resolveUseServer(seq);
    await useElementStore.getState().load();
    await useMeasureStore.getState().load();
    await get().refreshCounts();
  },

  async sendOldRefs() {
    const u = get().user;
    if (!u) return;
    allowOldRefs(u.id);
    await get().syncNow();
  },

  async retryRef(id) {
    await retryRef(id);
    await get().syncNow();
  },

  async shareDataset(id, projectId) {
    const r = needRemote();
    await shareDataset(r, id, await remoteIdOf(projectId));
    await refreshShares();
  },

  async unshareDataset(id, project) {
    const warning = await unshareDataset(needRemote(), id, project);
    await refreshShares();
    return warning;
  },

  async loadProjects() {
    const projects = await listProjects();
    set({ cargo: myCargo() });
    let active = activeProjectId();
    if (!projects.some((p) => p.id === active && !p.deletedAt)) {
      // o projeto ativo foi eliminado (aqui ou pelo dono noutro dispositivo): passa para outro
      const next = projects.find((p) => !p.deletedAt)?.id ?? active;
      if (next !== active) {
        set({ projects });
        await get().setActive(next);
        return;
      }
    }
    set({ projects, activeProject: active });
  },

  async removeProject(id) {
    await deleteProject(remote && get().user ? remote : null, id);
    await get().loadProjects();
    await get().refreshCounts();
  },

  async restoreProject(id) {
    await restoreProject(remote && get().user ? remote : null, id);
    await get().loadProjects();
    await get().refreshCounts();
    void get().syncNow();
  },

  async renameProject(id, name) {
    await renameProject(remote && get().user ? remote : null, id, name);
    await get().loadProjects();
    await useMeasureStore.getState().load();
  },

  async updateSurvey(id, input) {
    await updateSurvey(remote && get().user ? remote : null, id, input);
    await get().loadProjects();
  },

  async setActive(id) {
    // um desenho por acabar pertence ao projeto onde começou: não passa para o novo
    const ms = useMeasureStore.getState();
    if (id !== get().activeProject && (ms.draft || ms.twoPoint)) {
      const had = !!ms.draft?.coords.length;
      ms.cancel();
      if (had) ms.setNotice('A medição por acabar foi cancelada: pertencia ao projeto anterior.');
    }
    const missing = fileOrder(await measureDb.projects.toArray()).later.some((p) => p.id === id);
    const openedAt = new Date().toISOString();
    for (const p of new Set([get().activeProject, id])) await measureDb.projects.update(p, { openedAt });
    setActiveProjectId(id);
    set({ activeProject: id });
    useMeasureStore.getState().select(null);
    await useMeasureStore.getState().load();
    if (missing) void get().syncNow(); // aberto pela primeira vez: faltam as fotografias e os percursos
  },

  newProject: singleFlight(async (name: string) => {
    const p = await createProject(name);
    await get().loadProjects();
    await get().setActive(p.id);
    void get().syncNow();
  }),

  async people() {
    try {
      return await needRemote().company.people();
    } catch (e) {
      throw isMissing(e) ? new Error('A base central ainda não tem os cargos: falta aplicar a migração 0023.') : e;
    }
  },

  async setCargo(userId, cargo) {
    const list = await needRemote().company.setCargo(userId, cargo);
    void get().syncNow();
    return list;
  },

  createPerson: singleFlight((p: NewPerson) => needRemote().createPerson(p)),

  async changePassword(next, current) {
    const r = needRemote();
    try {
      await r.changePassword(next, current);
    } finally {
      set({ user: openUser() });
    }
  },

  async members(projectId) {
    const p = await measureDb.projects.get(projectId);
    if (!p?.remoteId) return [];
    return needRemote().members(p.remoteId);
  },

  async addMember(projectId, email, role) {
    await needRemote().addMember(await remoteIdOf(projectId), email, role);
    await get().loadProjects();
  },

  async setMemberRole(projectId, userId, role) {
    await needRemote().setMemberRole(await remoteIdOf(projectId), userId, role);
  },

  async removeMember(projectId, userId) {
    await needRemote().removeMember(await remoteIdOf(projectId), userId);
  },
}));

let started = false;
/** Arranque: contagens, sincronização automática e reação a alterações locais. */
export function startSync() {
  if (started) return;
  started = true;
  const st = useSyncStore.getState;
  void st().loadProjects();
  void st().refreshCounts();
  if (!remote) return;
  void st().syncNow();
  window.addEventListener('online', () => {
    useSyncStore.setState({ online: true });
    void st().syncNow();
  });
  window.addEventListener('offline', () => useSyncStore.setState({ online: false }));
  // a aplicação aberta noutra janela: entrar, sair ou trocar de conta lá vale também aqui
  const follow = () => {
    if (accountChanged()) return void (working() || location.reload());
    if (st().user?.id === openUser()?.id) return;
    useSyncStore.setState({ user: openUser(), lastError: null, partial: [] });
    void st().refreshCounts();
    void st().syncNow();
  };
  remote.onOtherWindow = follow;
  window.addEventListener('storage', (e) => isAccountKey(e.key) && follow());
  setInterval(() => {
    follow();
    if (!running) void st().syncNow();
  }, 120_000);
  // alterações locais: sincroniza ~5 s depois da última
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void st().refreshCounts();
      void st().syncNow();
    }, 5000);
  };
  measureDb.outbox.hook('creating', soon);
  pkDb.refs.hook('creating', soon);
  pkDb.refs.hook('updating', soon);
  // produção: só quando há algo novo para enviar (gravar a resposta do servidor não conta)
  measureDb.prodDocs.hook('creating', (_k, d) => void (d.opId && soon()));
  measureDb.prodDocs.hook('updating', (m) => {
    const c = m as { opId?: unknown; pendingSubmit?: unknown };
    if (c.opId || c.pendingSubmit) soon();
  });
}
