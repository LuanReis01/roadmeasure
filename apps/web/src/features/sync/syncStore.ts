/**
 * Estado da ligação à base central. Sem configuração (VITE_SUPABASE_*) a aplicação fica em modo local.
 * Sincroniza ao entrar, ao voltar a ter rede, a cada 2 minutos e pouco depois de cada alteração local.
 */
import { create } from 'zustand';
import { measureDb, type LocalProject, type SurveyMeta } from '../measure/db';
import { useMeasureStore } from '../measure/measureStore';
import { useElementStore } from '../elements/elementStore';
import { activeProjectId, createProject, listProjects, setActiveProjectId } from '../measure/projects';
import { pkDb } from '../pk/db';
import { setUserName, userName } from '../pk/identity';
import { usePkStore } from '../pk/pkStore';
import { emptyDatasetReport, shareDataset, syncDatasets, unshareDataset } from './datasetShare';
import { allowOldRefs, retryRef } from './refSync';
import { remoteConfig, SupabaseRemote, type Member, type Role } from './remote';
import { conflicts, deleteProject, publishProject, renameProject, resolveKeepMine, restoreProject, resolveUseServer, syncCounts, syncOnce, updateSurvey, type SyncReport } from './syncEngine';

export type SyncStatus = 'local' | 'sem-sessao' | 'a-sincronizar' | 'sincronizado' | 'pendente' | 'erro';

export interface RefusedItem {
  key: string;
  kind: 'medição' | 'percurso' | 'referência PK';
  name: string;
  message: string;
  /** referências: id para "tentar de novo" */
  refId?: string;
}

interface SyncState {
  configured: boolean;
  user: { id: string; email: string } | null;
  status: SyncStatus;
  busy: boolean;
  online: boolean;
  last: SyncReport | null;
  lastError: string | null;
  counts: Awaited<ReturnType<typeof syncCounts>>;
  conflictList: Awaited<ReturnType<typeof conflicts>>;
  refusedList: RefusedItem[];
  /** projetos locais e projeto ativo */
  projects: LocalProject[];
  activeProject: string;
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

function statusOf(s: Pick<SyncState, 'configured' | 'user' | 'counts' | 'lastError'>): SyncStatus {
  if (!s.configured) return 'local';
  if (!s.user) return 'sem-sessao';
  if (s.lastError) return 'erro';
  const c = s.counts;
  return c.pending + c.conflicts + c.refused + c.refConflicts > 0 ? 'pendente' : 'sincronizado';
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
  user: remote?.user ?? null,
  status: 'local',
  busy: false,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  last: null,
  lastError: null,
  counts: { pending: 0, conflicts: 0, refused: 0, refConflicts: 0, refsWaiting: 0 },
  conflictList: [],
  refusedList: [],
  projects: [],
  activeProject: activeProjectId(),

  async refreshCounts() {
    const uid = get().user?.id ?? null;
    const [counts, conflictList, ops, refs] = await Promise.all([syncCounts(uid), conflicts(), measureDb.outbox.toArray(), pkDb.refs.toArray()]);
    const refusedOps = ops.filter((o) => o.error && !o.conflict);
    const refusedList: RefusedItem[] = await Promise.all(
      refusedOps.map(async (o) => ({
        key: `op-${o.seq}`,
        kind: o.entity === 'track' ? ('percurso' as const) : ('medição' as const),
        name: (o.entity === 'track' ? (await measureDb.tracks.get(o.entityId))?.name : (await measureDb.measurements.get(o.entityId))?.name) ?? o.entityId,
        message: o.error!.message,
      })),
    );
    for (const r of refs) {
      if (r.syncError && r.syncError.rev === r.rev) refusedList.push({ key: `ref-${r.id}`, kind: 'referência PK', name: `${r.road} PK ${(r.pk / 1000).toFixed(3).replace('.', '+')}`, message: r.syncError.message, refId: r.id });
    }
    set({ counts, conflictList, refusedList });
    set({ status: get().busy ? 'a-sincronizar' : statusOf(get()) });
  },

  async signIn(email, password) {
    if (!remote) throw new Error('Base central não configurada.');
    const s = await remote.signIn(email, password);
    if (!userName()) setUserName(s.user.email.split('@')[0]);
    set({ user: s.user, lastError: null });
    await get().syncNow();
  },

  async signOut() {
    // no máximo 4 s: sair da conta não pode ficar preso por falta de rede
    if (get().user) await Promise.race([Promise.all([...beforeSignOut].map((f) => f())), new Promise((r) => setTimeout(r, 4000))]);
    await remote?.signOut();
    set({ user: null, last: null, lastError: null });
    await get().refreshCounts();
  },

  async syncNow() {
    const { user, busy } = get();
    if (!remote || !user || busy) return;
    set({ busy: true, status: 'a-sincronizar' });
    try {
      const last = await syncOnce(remote, user.id);
      set({ last, lastError: null });
      if (last.received || last.conflicts || last.projectsAdded) {
        await useMeasureStore.getState().load();
        await useElementStore.getState().load();
      }
      if (last.refs.received || last.refs.conflicts || last.refs.applied || last.calibrations.received || last.calibrations.sent || last.datasets.changed) await usePkStore.getState().refresh();
    } catch (e) {
      const msg = (e as Error).message;
      set({ lastError: navigator.onLine ? msg : 'Sem rede — as alterações ficam guardadas neste dispositivo.', user: remote.user });
    } finally {
      set({ busy: false });
      await get().loadProjects();
      await get().refreshCounts();
    }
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
    setActiveProjectId(id);
    set({ activeProject: id });
    useMeasureStore.getState().select(null);
    await useMeasureStore.getState().load();
  },

  async newProject(name) {
    const p = await createProject(name);
    await get().loadProjects();
    await get().setActive(p.id);
    void get().syncNow();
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
  setInterval(() => void st().syncNow(), 120_000);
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
