import { create } from 'zustand';
import type { LonLat, MeasureKind } from '@roadmeasure/geo';
import type { Measurement, MeasureOrigin } from './db';
import { createMeasurement, deleteMeasurement, listMeasurements, restoreMeasurement, updateMeasurement, type NewMeasurement } from './measureRepo';
import { activeProjectId } from './projects';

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

export const KIND_NAME: Record<MeasureKind, string> = { linha: 'Linha', area: 'Área', pontos: 'Pontos', distancia: 'Distância', percurso: 'Percurso' };
const HISTORY_MAX = 200;
const PREFS_KEY = 'roadmeasure.measurePrefs.v1';
const prefs = (() => {
  try {
    return { snap: false, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') } as { snap: boolean };
  } catch {
    return { snap: false };
  }
})();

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

  load(): Promise<void>;
  select(id: string | null): void;
  update(id: string, patch: Partial<Measurement>): Promise<void>;
  remove(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  create(m: NewMeasurement): Promise<Measurement>;

  startDraw(kind: MeasureKind): void;
  editGeometry(id: string): void;
  /** Guarda o estado atual no histórico (antes de uma alteração). */
  checkpoint(): void;
  setCoords(coords: LonLat[]): void;
  addVertex(p: LonLat, gpsAccuracy?: number): void;
  insertVertex(i: number, p: LonLat): void;
  removeVertex(i: number): void;
  selectVertex(i: number | null): void;
  undo(): void;
  redo(): void;
  cancel(): void;
  finish(): Promise<Measurement | null>;
  saveDraft(d: Draft): Promise<Measurement | null>;
  setSnap(v: boolean): void;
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

  async load() {
    // só o projeto ativo (ver projects.ts)
    const projectId = activeProjectId();
    const [list, deleted] = await Promise.all([listMeasurements({ projectId }), listMeasurements({ deleted: true, projectId })]);
    set({ list, deleted, loaded: true });
  },
  select(id) {
    set({ selectedId: id });
  },
  async update(id, patch) {
    await updateMeasurement(id, patch);
    await get().load();
  },
  async remove(id) {
    await deleteMeasurement(id);
    if (get().selectedId === id) set({ selectedId: null });
    await get().load();
  },
  async restore(id) {
    await restoreMeasurement(id);
    await get().load();
  },
  async create(m) {
    const row = await createMeasurement(m);
    await get().load();
    set({ selectedId: row.id });
    return row;
  },

  startDraw(kind) {
    set({ draft: { kind, coords: [], editingId: null, origin: 'desenho', gpsAccuracy: null, selected: null }, past: [], future: [], selectedId: null });
  },
  editGeometry(id) {
    const m = get().list.find((x) => x.id === id);
    if (!m) return;
    set({
      draft: { kind: m.kind, coords: [...m.coords], editingId: id, origin: m.origin === 'pk' ? 'desenho' : m.origin, gpsAccuracy: m.gpsAccuracy, selected: null },
      past: [],
      future: [],
      selectedId: id,
    });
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
    set({ draft: null, past: [], future: [] });
  },
  async finish() {
    const d = get().draft;
    if (!d) return null;
    try {
      return await get().saveDraft(d);
    } catch (e) {
      // ex.: projeto ativo só de leitura — o desenho fica aberto (pode ser cancelado)
      alert((e as Error).message);
      return null;
    }
  },
  async saveDraft(d) {
    let saved: Measurement | null = null;
    if (d.editingId) {
      // editar a geometria de uma medição entre PK torna-a uma medição desenhada (deixa de ser "entre PK")
      const old = get().list.find((x) => x.id === d.editingId);
      const pkPatch = old?.origin === 'pk' ? { road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null } : {};
      await get().update(d.editingId, { coords: d.coords, origin: d.origin, gpsAccuracy: d.gpsAccuracy, ...pkPatch });
      saved = get().list.find((x) => x.id === d.editingId) ?? null;
    } else {
      const n = get().list.filter((m) => m.kind === d.kind).length + 1;
      saved = await get().create({
        name: `${KIND_NAME[d.kind]} ${n}`,
        kind: d.kind,
        coords: d.coords,
        origin: d.origin,
        width: null,
        multiplier: 1,
        notes: '',
        road: null,
        pkStart: null,
        pkEnd: null,
        pkQuality: null,
        pkSource: null,
        gpsAccuracy: d.gpsAccuracy,
      });
    }
    set({ draft: null, past: [], future: [], selectedId: saved?.id ?? null });
    return saved;
  },
  setSnap(v) {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ snap: v }));
    set({ snap: v });
  },
}));
