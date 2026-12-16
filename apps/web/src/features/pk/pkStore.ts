import { create } from 'zustand';
import { pkDb, deleteDataset, type PkDataset } from './db';
import { PkEngine, type BuildReport } from './pkEngine';
import { loadRrnData } from './rrnData';
import { loadOsmPk } from './osmPk';
import type { PkReference } from './refsModel';

const PREFS_KEY = 'roadmeasure.pkPrefs.v1';
interface Prefs {
  showTicks: boolean;
  showMarkers: boolean;
  tickMinZoom: number;
  /** Usar os marcos quilométricos do OpenStreetMap (fonte não oficial). */
  useOsm: boolean;
}
function loadPrefs(): Partial<Prefs> {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
  } catch {
    return {};
  }
}

interface PkState extends Prefs {
  datasets: PkDataset[];
  /** Referências observadas (base própria). */
  refs: PkReference[];
  engine: PkEngine | null;
  report: BuildReport | null;
  /** E14: duração (ms) da última construção do motor PK neste aparelho. */
  buildMs: number | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  /** Incrementa a cada reconstrução (para as camadas do mapa se atualizarem). */
  version: number;
  refresh: () => Promise<void>;
  setDatasetEnabled: (id: string, enabled: boolean) => Promise<void>;
  removeDataset: (id: string) => Promise<void>;
  setPrefs: (p: Partial<Prefs>) => void;
}

const prefs = loadPrefs();
let building: Promise<void> | null = null;

export const usePkStore = create<PkState>((set, get) => ({
  showTicks: prefs.showTicks ?? true,
  showMarkers: prefs.showMarkers ?? true,
  tickMinZoom: prefs.tickMinZoom ?? 14,
  useOsm: prefs.useOsm ?? true,
  datasets: [],
  refs: [],
  engine: null,
  report: null,
  buildMs: null,
  status: 'idle',
  error: null,
  version: 0,

  refresh: async () => {
    // reconstruções em série
    const run = async () => {
      set({ status: 'loading', error: null });
      try {
        const [rrn, datasets, markers, axes, refs, osm] = await Promise.all([
          loadRrnData(),
          pkDb.datasets.orderBy('importedAt').toArray(),
          pkDb.markers.toArray(),
          pkDb.axes.toArray(),
          pkDb.refs.toArray(),
          get().useOsm ? loadOsmPk() : Promise.resolve(null),
        ]);
        const t0 = performance.now();
        const { engine, report } = PkEngine.build(rrn, datasets, markers, axes, refs, osm);
        const buildMs = Math.round(performance.now() - t0);
        set((s) => ({ datasets, refs, engine, report, buildMs, status: 'ready', version: s.version + 1 }));
      } catch (e) {
        set({ status: 'error', error: (e as Error).message });
      }
    };
    building = (building ?? Promise.resolve()).then(run);
    return building;
  },

  setDatasetEnabled: async (id, enabled) => {
    await pkDb.datasets.update(id, { enabled });
    await get().refresh();
  },

  removeDataset: async (id) => {
    await deleteDataset(id);
    await get().refresh();
  },

  setPrefs: (p) => {
    const osmChanged = p.useOsm !== undefined && p.useOsm !== get().useOsm;
    set(p);
    if (osmChanged) void get().refresh();
    const { showTicks, showMarkers, tickMinZoom, useOsm } = get();
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ showTicks, showMarkers, tickMinZoom, useOsm }));
    } catch {
      /* preferências não persistem; sem impacto funcional */
    }
  },
}));
