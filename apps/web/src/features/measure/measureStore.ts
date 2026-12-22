import { create } from 'zustand';
import { isOrthoKind, measure, type LonLat, type MeasureKind } from '@roadmeasure/geo';
import { singleFlight } from '../../store/singleFlight';
import { useMapStore } from '../../store/mapStore';
import { useGpsStore } from '../gps/gpsStore';
import { buildOrthoMeta, showMeasureImagery } from './orthoMeasure';
import { measureDb, type Measurement, type MeasureOrigin } from './db';
import { createMeasurement, deleteMeasurement, deleteProjectMeasurements, listMeasurements, restoreMeasurement, restoreMeasurements, updateMeasurement, type NewMeasurement } from './measureRepo';
import { canHaveRole, roleOf, withRole, type LineRole } from './lineRole';
import { planLine, routeLine } from './lineRoad';
import { activeProjectId } from './projects';
import { planTwoPointMeasurement } from './roadMeasure';
import { usePaintFlow } from '../producao/paintFlow';
import { useToolMark } from '../producao/toolMark';

export interface Draft {
  kind: MeasureKind;
  coords: LonLat[];
  /** Medição guardada a ser editada (null = nova). */
  editingId: string | null;
  origin: MeasureOrigin;
  gpsAccuracy: number | null;
  /** Vértice selecionado (para apagar). */
  selected: number | null;
}

export const KIND_NAME: Record<MeasureKind, string> = { linha: 'Linha', area: 'Área', pontos: 'Pontos', distancia: 'Distância', percurso: 'Percurso', rotunda: 'Rotunda', 'meia-rotunda': 'Meia rotunda' };
const HISTORY_MAX = 200;
const PREFS_KEY = 'roadmeasure.measurePrefs.v1';
type Prefs = { snap: boolean; followRoad: boolean; followLine: boolean };
const prefs: Prefs = (() => {
  try {
    return { snap: false, followRoad: true, followLine: false, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') } as Prefs;
  } catch {
    return { snap: false, followRoad: true, followLine: false };
  }
})();
const savePrefs = (p: Partial<Prefs>) => {
  Object.assign(prefs, p);
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
};

interface MeasureState {
  list: Measurement[];
  /** Medições apagadas (eliminação lógica; podem ser repostas). */
  deleted: Measurement[];
  loaded: boolean;
  selectedId: string | null;
  draft: Draft | null;
  past: LonLat[][];
  future: LonLat[][];
  /** Encaixar vértices no eixo oficial da estrada. */
  snap: boolean;
  /** Medição por pontos: seguir a estrada (RRN) entre os 2 pontos em vez da linha reta. */
  followRoad: boolean;
  /** Ferramenta Linha: seguir a estrada entre pontos seguidos. */
  followLine: boolean;
  /** A calcular o caminho pela estrada (medição por pontos). */
  routing: boolean;
  /** Aviso breve ao utilizador (ex.: guardada em linha reta). */
  notice: string | null;
  /**
   * Medição entre 2 pontos (ferramenta "2 pontos"), fora do desenho: `setup` = painel aberto antes de
   * Iniciar (sem rascunho, os toques no mapa não criam pontos); `done` = medição guardada, com o
   * resultado e a opção de iniciar outra. Durante a medição é o próprio rascunho (`draft`).
   */
  twoPoint: { phase: 'setup' } | { phase: 'done'; savedId: string } | null;

  /** Linha e 2 pontos: só medir (null), eixo, guias ou as duas coisas. Volta a "só medir" ao abrir a ferramenta. */
  role: LineRole | null;
  setRole(r: LineRole | null): void;

  load(): Promise<void>;
  select(id: string | null): void;
  update(id: string, patch: Partial<Measurement>): Promise<void>;
  remove(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  /** Apaga (de forma reversível) todas as medições do projeto ativo; devolve as apagadas. */
  removeAll(): Promise<string[]>;
  restoreMany(ids: string[]): Promise<void>;
  create(m: NewMeasurement): Promise<Measurement>;

  startDraw(kind: MeasureKind): void;
  /** Abre o painel da medição entre 2 pontos (só com o botão Iniciar). */
  openTwoPoint(): void;
  /** Fecha o painel da medição entre 2 pontos (antes de iniciar ou depois de guardar). */
  closeTwoPoint(): void;
  editGeometry(id: string): void;
  /** Guarda o estado atual no histórico (antes de uma alteração). */
  checkpoint(): void;
  setCoords(coords: LonLat[]): void;
  addVertex(p: LonLat, gpsAccuracy?: number): void;
  insertVertex(i: number, p: LonLat): void;
  removeVertex(i: number): void;
  /** Apagar: o vértice selecionado ou, sem seleção, o último ponto colocado. */
  removeLast(): void;
  selectVertex(i: number | null): void;
  undo(): void;
  redo(): void;
  cancel(): void;
  finish(): Promise<Measurement | null>;
  saveDraft(d: Draft): Promise<Measurement | null>;
  setSnap(v: boolean): void;
  setFollowRoad(v: boolean): void;
  setFollowLine(v: boolean): void;
  setNotice(text: string | null): void;
}

/**
 * A medida nova entra sozinha na folha do dia, com o tipo escolhido na ferramenta.
 * true = já se está a mostrar o resultado (ou a pedir a marcação). Se falhar, a medida fica na mesma no mapa, com aviso.
 */
async function toSheet(m: Measurement, kind: MeasureKind, role: LineRole | null, notice: (t: string) => void): Promise<boolean> {
  if (kind !== 'area' && !((kind === 'linha' || kind === 'distancia') && role)) return false;
  const mark = useToolMark.getState();
  if (kind === 'area') {
    if (mark.area === null) return false;
    if (!mark.area) {
      usePaintFlow.getState().open('transversais', { measurementId: m.id });
      return true;
    }
  }
  try {
    const { autoAdd, picksFor } = await import('../producao/autoSheet');
    const picks = kind === 'area' ? [mark.area!] : picksFor(role, mark);
    if (!picks) {
      notice('A medida ficou no mapa, mas não entrou na folha de medições: falta escolher o tipo de linha.');
      return false;
    }
    const { docId, lines } = await autoAdd(m, picks);
    usePaintFlow.getState().go({ at: 'junto', kind, measurementId: m.id, docId, lineIds: lines.map((l) => l.id) });
    return true;
  } catch (e) {
    notice(`A medida ficou no mapa, mas não entrou na folha de medições: ${(e as Error).message}`);
    return false;
  }
}

/** A folha de medições acompanha o mapa (com pergunta); uma falha aqui nunca desfaz o que se fez no mapa. */
const sheet = (fn: (s: typeof import('../producao/sheetFollow')) => Promise<void>) =>
  import('../producao/sheetFollow').then(fn).catch((e: unknown) => useMeasureStore.getState().setNotice(`A folha de medições não foi alterada: ${(e as Error).message}`));

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

/** Nomes dados pela aplicação ("Linha 3", "Pela estrada 2 (A25)"…): o número é o que interessa. */
const AUTO_NAME = /^(?:Linha|Pela estrada|Área|Pontos|Distância|Rotunda|Meia rotunda) (\d{1,6})(?= |$)/;
/**
 * Último número usado neste tipo de medição: o nome novo nunca repete um que já existe, mesmo depois
 * de apagar algumas (as apagadas podem ser repostas). Sem nenhuma no projeto, recomeça em 1.
 */
export function lastNumber(kind: MeasureKind, list: Pick<Measurement, 'kind' | 'name'>[], deleted: Pick<Measurement, 'kind' | 'name'>[]): number {
  const of = (l: typeof list) => l.filter((m) => m.kind === kind).map((m) => Number(AUTO_NAME.exec(m.name)?.[1] ?? 0));
  const here = of(list);
  return here.length ? Math.max(...here, ...of(deleted)) : 0;
}

/** O mapa deixa de seguir a posição GPS (e sai do modo carro), para se desenhar à vontade. O GPS continua ligado. */
function stopGpsFollow() {
  const g = useGpsStore.getState();
  if (g.follow || g.drive) g.setFollow(false);
}

export const useMeasureStore = create<MeasureState>((set, get) => ({
  list: [],
  deleted: [],
  loaded: false,
  selectedId: null,
  draft: null,
  past: [],
  future: [],
  snap: prefs.snap,
  followRoad: prefs.followRoad,
  followLine: prefs.followLine,
  routing: false,
  notice: null,
  twoPoint: null,
  role: null,
  setRole: (role) => set({ role }),

  async load() {
    // só o projeto ativo (ver projects.ts)
    const projectId = activeProjectId();
    const [list, deleted] = await Promise.all([listMeasurements({ projectId }), listMeasurements({ deleted: true, projectId })]);
    // trocas rápidas de projeto: uma leitura atrasada do projeto anterior não substitui a do atual
    if (projectId !== activeProjectId()) return;
    set({ list, deleted, loaded: true });
  },
  select(id) {
    set({ selectedId: id });
  },
  async update(id, patch) {
    const before = await measureDb.measurements.get(id);
    const after = await updateMeasurement(id, patch);
    await get().load();
    await sheet((s) => s.askChanged(before, after ?? undefined));
  },
  async remove(id) {
    const m = await deleteMeasurement(id);
    if (get().selectedId === id) set({ selectedId: null });
    await get().load();
    if (m) await sheet((s) => s.askRemoved([m]));
  },
  async restore(id) {
    await restoreMeasurement(id);
    await get().load();
    await sheet((s) => s.putBack([id]));
  },
  async removeAll() {
    const list = get().list;
    const ids = await deleteProjectMeasurements(activeProjectId());
    set({ selectedId: null, ...(get().twoPoint?.phase === 'done' ? { twoPoint: null } : {}) });
    await get().load();
    await sheet((s) => s.takeAll(ids));
    // só aparece se alguma marcação ficou: folha já submetida (informa) ou falha a gravar (pergunta)
    await sheet((s) => s.askRemoved(ids.map((id) => list.find((m) => m.id === id) ?? { id, name: 'Medida' })));
    return ids;
  },
  async restoreMany(ids) {
    await restoreMeasurements(ids);
    await get().load();
    await sheet((s) => s.putBack(ids));
  },
  async create(m) {
    const row = await createMeasurement(m);
    await get().load();
    set({ selectedId: row.id });
    return row;
  },

  startDraw(kind) {
    // Linha: desenho livre, começa sempre à mão (pedido do utilizador, 2026-12-21)
    set({ draft: { kind, coords: [], editingId: null, origin: 'desenho', gpsAccuracy: null, selected: null }, past: [], future: [], selectedId: null, notice: null, twoPoint: null, ...(kind === 'distancia' ? {} : { role: null }), ...(kind === 'linha' ? { followLine: false } : {}) });
    if (kind === 'linha') stopGpsFollow();
    // rotunda / meia rotunda: medir sobre a ortofoto DGT mais recente
    if (isOrthoKind(kind)) showMeasureImagery();
    // medição por pontos pela estrada: preparar já a rede (em segundo plano) para o 2.º toque ser imediato
    if ((kind === 'distancia' && get().followRoad) || (kind === 'linha' && get().followLine)) void import('./roadFollow').then((m) => m.prepareRoadGraph()).catch(() => {});
  },
  openTwoPoint() {
    set({ draft: null, past: [], future: [], notice: null, role: null, twoPoint: { phase: 'setup' } });
    if (get().followRoad) void import('./roadFollow').then((m) => m.prepareRoadGraph()).catch(() => {});
  },
  closeTwoPoint() {
    set({ twoPoint: null });
    usePaintFlow.getState().abandon();
  },
  editGeometry(id) {
    const m = get().list.find((x) => x.id === id);
    if (!m) return;
    set({
      twoPoint: null,
      draft: { kind: m.kind, coords: [...m.coords], editingId: id, origin: m.origin === 'pk' || m.origin === 'estrada' ? 'desenho' : m.origin, gpsAccuracy: m.gpsAccuracy, selected: null },
      past: [],
      future: [],
      selectedId: id,
    });
    if (isOrthoKind(m.kind)) showMeasureImagery();
  },
  checkpoint() {
    const d = get().draft;
    if (!d) return;
    set({ past: [...get().past.slice(-HISTORY_MAX), d.coords], future: [] });
  },
  setCoords(coords) {
    const d = get().draft;
    if (d) set({ draft: { ...d, coords } });
  },
  addVertex(p, gpsAccuracy) {
    const d = get().draft;
    if (!d || (d.kind === 'distancia' && d.coords.length >= 2)) return;
    get().checkpoint();
    const acc = gpsAccuracy === undefined ? d.gpsAccuracy : Math.max(d.gpsAccuracy ?? 0, gpsAccuracy);
    const origin: MeasureOrigin = gpsAccuracy !== undefined && d.coords.length === 0 ? 'gps' : d.origin;
    set({ draft: { ...d, coords: [...d.coords, p], gpsAccuracy: acc, origin, selected: null } });
    // um ponto marcado à mão na Linha: o mapa deixa de voltar para a posição GPS
    if (d.kind === 'linha' && gpsAccuracy === undefined) stopGpsFollow();
  },
  insertVertex(i, p) {
    const d = get().draft;
    if (!d) return;
    get().checkpoint();
    const coords = [...d.coords];
    coords.splice(i, 0, p);
    set({ draft: { ...d, coords, selected: i } });
  },
  removeVertex(i) {
    const d = get().draft;
    if (!d || i < 0 || i >= d.coords.length) return;
    get().checkpoint();
    set({ draft: { ...d, coords: d.coords.filter((_, k) => k !== i), selected: null } });
  },
  removeLast() {
    const d = get().draft;
    if (!d || !d.coords.length) return;
    get().removeVertex(d.selected ?? d.coords.length - 1);
  },
  selectVertex(i) {
    const d = get().draft;
    if (d) set({ draft: { ...d, selected: i } });
  },
  undo() {
    const { draft: d, past, future } = get();
    if (!d || !past.length) return;
    set({ draft: { ...d, coords: past[past.length - 1], selected: null }, past: past.slice(0, -1), future: [d.coords, ...future] });
  },
  redo() {
    const { draft: d, past, future } = get();
    if (!d || !future.length) return;
    set({ draft: { ...d, coords: future[0], selected: null }, past: [...past, d.coords], future: future.slice(1) });
  },
  cancel() {
    set({ draft: null, past: [], future: [], twoPoint: null });
    usePaintFlow.getState().abandon();
  },
  finish: singleFlight(async () => {
    const d = get().draft;
    if (!d || get().routing) return null;
    // o botão já está desligado nestes casos e o painel diz porquê; isto vale para o fecho no 1.º ponto e a tecla Enter
    if (measure(d.kind, d.coords).errors.length) return null;
    const role = get().role;
    try {
      const saved = await get().saveDraft(d);
      // medição nova entre 2 pontos: mostrar o resultado e a opção de iniciar outra
      // (se estava a medir uma marcação, segue para a confirmação da área)
      if (saved && !d.editingId && !usePaintFlow.getState().measured(saved.id) && !(await toSheet(saved, d.kind, role, get().setNotice)) && d.kind === 'distancia') set({ twoPoint: { phase: 'done', savedId: saved.id } });
      return saved;
    } catch (e) {
      // ex.: projeto ativo só de leitura — o desenho fica aberto (pode ser cancelado)
      alert((e as Error).message);
      return null;
    } finally {
      set({ routing: false });
    }
  }),
  async saveDraft(d) {
    let saved: Measurement | null = null;
    // com uma marcação escolhida, a posição é a da marcação; senão, a escolhida no painel da ferramenta
    const paint = usePaintFlow.getState().stage;
    const role = !d.editingId && canHaveRole(d.kind) ? (paint?.at === 'medir' ? (paint.choice.position ?? null) : get().role) : null;
    // rotunda / meia rotunda: metadados da imagem e da estimativa (recalculados a cada gravação)
    const ms = useMapStore.getState();
    const ortho = isOrthoKind(d.kind) ? buildOrthoMeta(d.kind, d.coords, ms.map?.getZoom() ?? ms.zoom, ms.imagery) : undefined;
    if (!d.editingId && d.kind === 'distancia' && d.coords.length === 2 && get().followRoad) {
      // medição por pontos pela estrada: linha ao longo do eixo da RRN (ou linha reta, com aviso)
      set({ routing: true });
      const [a, b] = d.coords;
      const result = await import('./roadFollow').then((m) => m.roadPath(a, b)).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
      const count = (k: MeasureKind) => lastNumber(k, get().list, get().deleted);
      const plan = planTwoPointMeasurement(a, b, result, count);
      saved = await get().create({
        name: plan.name,
        kind: plan.kind,
        coords: plan.coords,
        // E5: calculada pela estrada → origem própria, com os metadados do cálculo
        origin: plan.route ? 'estrada' : d.origin,
        route: withRole(plan.route, role),
        width: null,
        multiplier: 1,
        notes: plan.notes,
        road: null,
        pkStart: null,
        pkEnd: null,
        pkQuality: null,
        pkSource: null,
        gpsAccuracy: d.gpsAccuracy,
      });
      set({ draft: null, past: [], future: [], selectedId: saved.id });
      if (plan.notice) get().setNotice(plan.notice);
      return saved;
    }
    if (d.editingId) {
      // editar a geometria de uma medição entre PK torna-a uma medição desenhada (deixa de ser "entre PK");
      // o mesmo para uma medição pela estrada (E5): a geometria deixa de ser a calculada
      // (só se a geometria mudou: abrir e guardar sem alterações mantém a origem e os metadados)
      const old = get().list.find((x) => x.id === d.editingId);
      const changed = !old || JSON.stringify(old.coords) !== JSON.stringify(d.coords);
      if (!changed) {
        set({ draft: null, past: [], future: [], selectedId: d.editingId });
        return old ?? null;
      }
      const pkPatch = old?.origin === 'pk' ? { road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null } : old?.origin === 'estrada' ? { route: withRole(null, roleOf(old)) } : {};
      await get().update(d.editingId, { coords: d.coords, origin: d.origin, gpsAccuracy: d.gpsAccuracy, ...pkPatch, ...(ortho ? { route: ortho } : {}) });
      saved = get().list.find((x) => x.id === d.editingId) ?? null;
    } else {
      const count = (k: MeasureKind) => lastNumber(k, get().list, get().deleted);
      const n = count(d.kind) + 1;
      let plan: ReturnType<typeof planLine> | null = null;
      if (d.kind === 'linha' && get().followLine) {
        set({ routing: true });
        plan = planLine(d.coords, await routeLine(d.coords), d.origin, count);
      }
      saved = await get().create({
        name: plan?.name ?? `${KIND_NAME[d.kind]} ${n}`,
        kind: d.kind,
        coords: plan?.coords ?? d.coords,
        origin: plan?.origin ?? d.origin,
        width: null,
        multiplier: 1,
        notes: plan?.notes ?? '',
        road: null,
        pkStart: null,
        pkEnd: null,
        pkQuality: null,
        pkSource: null,
        gpsAccuracy: d.gpsAccuracy,
        route: ortho ?? withRole(plan?.route ?? null, role),
      });
      if (plan?.notice) get().setNotice(plan.notice);
    }
    set({ draft: null, past: [], future: [], selectedId: saved?.id ?? null });
    return saved;
  },
  setSnap(v) {
    savePrefs({ snap: v });
    set({ snap: v });
  },
  setFollowRoad(v) {
    savePrefs({ followRoad: v });
    set({ followRoad: v });
    if (v) void import('./roadFollow').then((m) => m.prepareRoadGraph()).catch(() => {});
  },
  setFollowLine(v) {
    savePrefs({ followLine: v });
    set({ followLine: v });
    if (v) void import('./roadFollow').then((m) => m.prepareRoadGraph()).catch(() => {});
  },
  setNotice(text) {
    clearTimeout(noticeTimer);
    set({ notice: text });
    if (text) noticeTimer = setTimeout(() => set({ notice: null }), 9000);
  },
}));
