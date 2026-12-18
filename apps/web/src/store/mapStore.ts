import { create } from 'zustand';
import type { Map as MlMap } from 'maplibre-gl';
import type { BaseMode, ImageryId } from '../map/basemaps';

/** Ponto escolhido no mapa para identificação de estrada/PK. */
export interface Picked {
  lngLat: [number, number];
  /** Raio de pesquisa (m), dependente do zoom no momento do clique. */
  maxDist: number;
  /** Marco de PK clicado, se for o caso. */
  marker?: { id: number; datasetId: string; road: string; pk: number; quality: string; source: string };
  /** Referência observada clicada. */
  refId?: string;
}

/** Metros por píxel no centro do mapa (Web Mercator, mosaicos de 512 px). */
export function metersPerPixel(lat: number, zoom: number): number {
  return (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

const PREFS_KEY = 'roadmeasure.mapPrefs.v1';

interface Prefs {
  baseMode: BaseMode;
  imagery: ImageryId;
  showRrn: boolean;
}
/** Muda quando há uma imagem mais recente: quem tinha outra guardada passa uma vez para a nova e pode voltar a escolher. */
const IMAGERY_EDITION = 2025;

function loadPrefs(): Partial<Prefs> {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs> & { edition?: number };
    return p.edition === IMAGERY_EDITION ? p : { ...p, imagery: undefined };
  } catch {
    return {};
  }
}

interface MapState extends Prefs {
  map: MlMap | null;
  styleReady: boolean;
  rrnStatus: 'idle' | 'loading' | 'ready' | 'error';
  cursor: [number, number] | null;
  zoom: number;
  picked: Picked | null;
  /** Imagem (ortofoto/satélite) cujo serviço está a falhar (mosaicos recusados), ou null. */
  imageryDown: ImageryId | null;
  setImageryDown: (i: ImageryId | null) => void;
  /** A DGT respondeu, mas a zona à vista veio em branco (map/imageryBlank.ts). */
  imageryBlank: boolean;
  setImageryBlank: (v: boolean) => void;
  setMap: (m: MlMap | null) => void;
  setStyleReady: (v: boolean) => void;
  setBaseMode: (m: BaseMode) => void;
  setImagery: (i: ImageryId) => void;
  setShowRrn: (v: boolean) => void;
  setRrnStatus: (s: MapState['rrnStatus']) => void;
  setCursor: (c: [number, number] | null) => void;
  setZoom: (z: number) => void;
  setPicked: (p: Picked | null) => void;
}

const prefs = loadPrefs();

function persist(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...p, edition: IMAGERY_EDITION }));
  } catch {
    /* armazenamento indisponível: preferências não persistem, sem impacto funcional */
  }
}

export const useMapStore = create<MapState>((set, get) => {
  const save = () => {
    const { baseMode, imagery, showRrn } = get();
    persist({ baseMode, imagery, showRrn });
  };
  return {
    baseMode: prefs.baseMode ?? 'hybrid',
    imagery: prefs.imagery ?? 'dgt-ortos2025',
    showRrn: prefs.showRrn ?? true,
    map: null,
    styleReady: false,
    rrnStatus: 'idle',
    cursor: null,
    zoom: 0,
    picked: null,
    setMap: (map) => set({ map }),
    setStyleReady: (styleReady) => set({ styleReady }),
    setBaseMode: (baseMode) => {
      set({ baseMode });
      save();
    },
    setImagery: (imagery) => {
      set({ imagery });
      save();
    },
    setShowRrn: (showRrn) => {
      set({ showRrn });
      save();
    },
    setRrnStatus: (rrnStatus) => set({ rrnStatus }),
    setCursor: (cursor) => set({ cursor }),
    setZoom: (zoom) => set({ zoom }),
    setPicked: (picked) => set({ picked }),
    imageryBlank: false,
    setImageryBlank: (imageryBlank) => get().imageryBlank !== imageryBlank && set({ imageryBlank }),
    imageryDown: null,
    setImageryDown: (imageryDown) => get().imageryDown !== imageryDown && set({ imageryDown }),
  };
});
