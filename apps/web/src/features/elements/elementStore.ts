/** Estado do inventário (E9): elementos visíveis, seleção, desenho no mapa e camadas. */
import { create } from 'zustand';
import type { LonLat } from '@roadmeasure/geo';
import type { ElementRow } from '../measure/db';
import { activeProjectId } from '../measure/projects';
import { measureDb } from '../measure/db';
import { singleFlight } from '../../store/singleFlight';
import { findPlace } from '../photos/photoStore';
import { deleteVertex, insertVertex, moveVertex, sameLine } from './vertexEdit';
import { archiveElement, createElement, listElements, restoreElement, updateElement, type ElementInput } from './elementRepo';

const PREFS = 'roadmeasure.elementLayers.v1';
interface LayerPrefs {
  /** Categorias escondidas no mapa. */
  hidden: string[];
  /** Mostrar os elementos de todos os levantamentos deste aparelho (não só do ativo). */
  allSurveys: boolean;
  /** Mostrar o inventário no mapa. */
  visible: boolean;
}
function loadPrefs(): LayerPrefs {
  try {
    return { hidden: [], allSurveys: false, visible: true, ...(JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<LayerPrefs>) };
  } catch {
    return { hidden: [], allSurveys: false, visible: true };
  }
}

/** Desenho no mapa: posição de um elemento novo ou alterado. */
export interface ElementPick {
  geomKind: 'ponto' | 'linha';
  coords: LonLat[];
  /** Elemento a alterar (null = novo). */
  elementId: string | null;
  /** Edição dos vértices de uma linha existente (em vez de a redesenhar). */
  edit?: { original: LonLat[]; selected: number | null; undo: LonLat[][] };
}

interface ElementState extends LayerPrefs {
  list: ElementRow[];
  selectedId: string | null;
  pick: ElementPick | null;
  /** Posição escolhida para o formulário de um elemento novo. */
  picked: { geomKind: 'ponto' | 'linha'; coords: LonLat[]; origin: 'gps' | 'mapa'; accuracy: number | null } | null;
  busy: boolean;
  notice: string | null;
  error: string | null;
  load(): Promise<void>;
  select(id: string | null): void;
  startPick(geomKind: 'ponto' | 'linha', elementId?: string | null): void;
  addPickPoint(ll: LonLat): Promise<void>;
  undoPickPoint(): void;
  finishPick(): Promise<void>;
  cancelPick(): void;
  /** E9: editar os vértices da linha de um elemento. */
  startEditVertices(id: string): void;
  /** `record`: guardar o estado anterior para "Desfazer" (falso durante o arrasto). */
  vertexMove(i: number, ll: LonLat, record: boolean): void;
  vertexInsert(after: number, ll: LonLat): void;
  vertexSelect(i: number | null): void;
  vertexDelete(): void;
  setPicked(p: ElementState['picked']): void;
  create(input: ElementInput): Promise<ElementRow | null>;
  update(id: string, patch: Partial<ElementInput>, reason?: string): Promise<void>;
  archive(id: string, reason: string): Promise<void>;
  restore(id: string): Promise<void>;
  setPrefs(p: Partial<LayerPrefs>): void;
}

export const useElementStore = create<ElementState>((set, get) => {
  async function run(fn: () => Promise<unknown>, ok: string | null) {
    set({ busy: true, error: null, notice: null });
    try {
      await fn();
      set({ notice: ok });
      return true;
    } catch (e) {
      set({ error: (e as Error).message });
      return false;
    } finally {
      set({ busy: false });
      await get().load();
    }
  }
  return {
    ...loadPrefs(),
    list: [],
    selectedId: null,
    pick: null,
    picked: null,
    busy: false,
    notice: null,
    error: null,
    async load() {
      const active = activeProjectId();
      const ids = get().allSurveys ? (await measureDb.projects.toArray()).filter((p) => !p.deletedAt).map((p) => p.id) : [active];
      const list = await listElements(ids);
      if (active === activeProjectId()) set({ list }); // só a leitura do projeto ativo
    },
    select(id) {
      set({ selectedId: id, pick: null, notice: null, error: null });
    },
    startPick(geomKind, elementId = null) {
      set({ pick: { geomKind, coords: [], elementId }, notice: null, error: null });
    },
    async addPickPoint(ll) {
      const p = get().pick;
      if (!p || p.edit) return; // na edição de vértices, tocar fora dos pontos não acrescenta nada
      const coords = [...p.coords, ll];
      set({ pick: { ...p, coords } });
      if (p.geomKind === 'ponto') await get().finishPick();
    },
    undoPickPoint() {
      const p = get().pick;
      if (p?.edit) {
        const prev = p.edit.undo[p.edit.undo.length - 1];
        if (prev) set({ pick: { ...p, coords: prev, edit: { ...p.edit, selected: null, undo: p.edit.undo.slice(0, -1) } } });
      } else if (p) set({ pick: { ...p, coords: p.coords.slice(0, -1) } });
    },
    startEditVertices(id) {
      const e = get().list.find((x) => x.id === id);
      if (!e || e.geomKind !== 'linha' || e.coords.length < 2) return;
      set({ pick: { geomKind: 'linha', coords: e.coords.slice(), elementId: id, edit: { original: e.coords.slice(), selected: null, undo: [] } }, notice: null, error: null });
    },
    vertexMove(i, ll, record) {
      const p = get().pick;
      if (!p?.edit) return;
      set({ pick: { ...p, coords: moveVertex(p.coords, i, ll), edit: { ...p.edit, selected: i, undo: record ? [...p.edit.undo, p.coords] : p.edit.undo } } });
    },
    vertexInsert(after, ll) {
      const p = get().pick;
      if (!p?.edit) return;
      const coords = insertVertex(p.coords, after, ll);
      if (coords !== p.coords) set({ pick: { ...p, coords, edit: { ...p.edit, selected: after + 1, undo: [...p.edit.undo, p.coords] } } });
    },
    vertexSelect(i) {
      const p = get().pick;
      if (p?.edit) set({ pick: { ...p, edit: { ...p.edit, selected: i } } });
    },
    vertexDelete() {
      const p = get().pick;
      if (!p?.edit || p.edit.selected == null) return;
      const coords = deleteVertex(p.coords, p.edit.selected);
      if (coords === p.coords) set({ error: 'Uma linha precisa de pelo menos 2 pontos.' });
      else set({ pick: { ...p, coords, edit: { ...p.edit, selected: null, undo: [...p.edit.undo, p.coords] } }, error: null });
    },
    async finishPick() {
      const p = get().pick;
      if (!p) return;
      if ((p.geomKind === 'ponto' && p.coords.length !== 1) || (p.geomKind === 'linha' && p.coords.length < 2)) {
        set({ error: p.geomKind === 'linha' ? 'Toque em pelo menos 2 pontos.' : 'Toque no mapa.' });
        return;
      }
      set({ pick: null });
      if (p.edit && p.elementId) {
        if (sameLine(p.edit.original, p.coords)) set({ notice: 'Sem alterações à linha.' });
        else await get().update(p.elementId, { geomKind: 'linha', coords: p.coords, origin: 'mapa', accuracy: null }, 'Vértices da linha alterados no mapa');
        return;
      }
      if (p.elementId) await get().update(p.elementId, { geomKind: p.geomKind, coords: p.coords, origin: 'mapa', accuracy: null }, 'Posição alterada no mapa');
      else set({ picked: { geomKind: p.geomKind, coords: p.coords, origin: 'mapa', accuracy: null } });
    },
    cancelPick() {
      set({ pick: null });
    },
    setPicked(picked) {
      set({ picked });
    },
    create: singleFlight(async (input: Parameters<ElementState['create']>[0]) => {
      let row: ElementRow | null = null;
      const ok = await run(async () => {
        row = await createElement(activeProjectId(), input, findPlace);
      }, 'Elemento guardado neste dispositivo.');
      if (ok && row) set({ picked: null, selectedId: (row as ElementRow).id });
      return row;
    }),
    async update(id, patch, reason) {
      await run(() => updateElement(id, patch, findPlace, reason), 'Alteração guardada.');
    },
    async archive(id, reason) {
      await run(() => archiveElement(id, reason), 'Elemento arquivado (continua guardado e pode ser reposto).');
    },
    async restore(id) {
      await run(() => restoreElement(id), 'Elemento reposto.');
    },
    setPrefs(p) {
      const next = { hidden: get().hidden, allSurveys: get().allSurveys, visible: get().visible, ...p };
      localStorage.setItem(PREFS, JSON.stringify(next));
      set(next);
      if (p.allSurveys !== undefined) void get().load();
    },
  };
});
