import { create } from 'zustand';
import { pkDb, deleteDataset, type PkDataset } from './db';
import { PkEngine, observedCalib, osmCalibInput, osmCalibKey, type BuildReport, type OsmCalibPre } from './pkEngine';
import { calibrateOsmInWorker } from './osmCalib';
import { loadRrnData } from './rrnData';
import { loadOsmPk } from './osmPk';
import { saveRecord, type CalibKind, type CalibrationRecord } from './calibrations';
import type { PkReference } from './refsModel';

const PREFS_KEY = 'roadmeasure.pkPrefs.v1';

/** E14: última calibração OSM feita em segundo plano (reutilizada enquanto as referências não mudarem). */
let osmPre: OsmCalibPre | null = null;
interface Prefs {
  showTicks: boolean;
  showMarkers: boolean;
  tickMinZoom: number;
  /** Usar os marcos quilométricos do OpenStreetMap (fonte não oficial). */
  useOsm: boolean;
  /** Mostrar os eixos dos conjuntos importados. */
  showAxes: boolean;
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
  /** E14: duração (ms) da última construção do motor PK no processo principal. */
  buildMs: number | null;
  /** E14: duração (ms) da última calibração OSM em segundo plano (null: não houve). */
  bgMs: number | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  /** Incrementa a cada reconstrução (para as camadas do mapa se atualizarem). */
  version: number;
  refresh: () => Promise<void>;
  setDatasetEnabled: (id: string, enabled: boolean) => Promise<void>;
  removeDataset: (id: string) => Promise<void>;
  /** Escolhe o conjunto preferido (só um; null = ordem normal das fontes). */
  setPreferred: (id: string | null) => Promise<void>;
  /** Faz uma alteração a um PK confirmado, recalcula e regista a calibração. */
  calibrate: (kind: CalibKind, change: () => Promise<PkReference | string>, reason?: string) => Promise<CalibrationRecord | null>;
  setPrefs: (p: Partial<Prefs>) => void;
}

const prefs = loadPrefs();
let building: Promise<void> | null = null;

export const usePkStore = create<PkState>((set, get) => ({
  showTicks: prefs.showTicks ?? true,
  showMarkers: prefs.showMarkers ?? true,
  tickMinZoom: prefs.tickMinZoom ?? 14,
  useOsm: prefs.useOsm ?? true,
  showAxes: prefs.showAxes ?? true,
  datasets: [],
  refs: [],
  engine: null,
  report: null,
  buildMs: null,
  bgMs: null,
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
        // E14: a calibração dos marcos OSM (a parte pesada) corre num Web Worker; se não houver
        // Worker ou ele falhar, o motor calcula-a aqui, como antes.
        let bgMs: number | null = null;
        if (osm) {
          const refsIn = osmCalibInput(observedCalib(rrn, refs), refs, osm).refs;
          const key = osmCalibKey(refsIn);
          if (osmPre?.key !== key) {
            const t = performance.now();
            osmPre = await calibrateOsmInWorker(refsIn).then(
              (calib) => ({ key, calib }),
              () => null,
            );
            if (osmPre) bgMs = Math.round(performance.now() - t);
          }
        }
        const t0 = performance.now();
        const { engine, report } = PkEngine.build(rrn, datasets, markers, axes, refs, osm, osm ? osmPre : null);
        const buildMs = Math.round(performance.now() - t0);
        set((s) => ({ datasets, refs, engine, report, buildMs, bgMs: bgMs ?? s.bgMs, status: 'ready', version: s.version + 1 }));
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

  setPreferred: async (id) => {
    await pkDb.datasets.toCollection().modify((d) => {
      d.preferred = d.id === id;
    });
    await get().refresh();
  },

  calibrate: async (kind, change, reason = '') => {
    const before = get().engine;
    const r = await change();
    const refId = typeof r === 'string' ? r : r.id;
    await get().refresh();
    const after = get().engine;
    const ref = after?.refById.get(refId);
    return after && ref && after !== before ? saveRecord(before, after, ref, kind, reason) : null;
  },

  setPrefs: (p) => {
    const osmChanged = p.useOsm !== undefined && p.useOsm !== get().useOsm;
    set(p);
    if (osmChanged) void get().refresh();
    const { showTicks, showMarkers, tickMinZoom, useOsm, showAxes } = get();
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ showTicks, showMarkers, tickMinZoom, useOsm, showAxes }));
    } catch {
      /* preferências não persistem; sem impacto funcional */
    }
  },
}));
