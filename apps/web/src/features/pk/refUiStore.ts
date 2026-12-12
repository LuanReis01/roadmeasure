import { create } from 'zustand';
import type { LonLat } from '@roadmeasure/geo';
import type { CoordSource } from './refsModel';

/** Estado da janela "Registar referência PK" (posição em edição e modo de escolha no mapa). */
interface RefUiState {
  open: boolean;
  /** Incrementa a cada abertura (reinicia o formulário). */
  nonce: number;
  /** Clique no mapa define a posição (em vez de identificar). */
  picking: boolean;
  point: LonLat | null;
  coordSource: CoordSource;
  accuracy: number | null;
  heading: number | null;
  road: string;
  /** Referência selecionada no painel de gestão. */
  selectedRefId: string | null;
  openRegister(o?: { point?: LonLat; road?: string; coordSource?: CoordSource }): void;
  close(): void;
  setPoint(p: LonLat, src: CoordSource, accuracy?: number | null, heading?: number | null): void;
  setPicking(v: boolean): void;
  setRoad(r: string): void;
  selectRef(id: string | null): void;
}

export const useRefUi = create<RefUiState>((set) => ({
  open: false,
  nonce: 0,
  picking: false,
  point: null,
  coordSource: 'gps',
  accuracy: null,
  heading: null,
  road: '',
  selectedRefId: null,
  openRegister: (o = {}) =>
    set((s) => ({
      nonce: s.nonce + 1,
      open: true,
      picking: false,
      point: o.point ?? null,
      coordSource: o.coordSource ?? (o.point ? 'mapa' : 'gps'),
      accuracy: null,
      heading: null,
      road: o.road ?? '',
    })),
  close: () => set({ open: false, picking: false }),
  setPoint: (p, src, accuracy = null, heading = null) => set({ point: p, coordSource: src, accuracy, heading, picking: false }),
  setPicking: (v) => set({ picking: v }),
  setRoad: (r) => set({ road: r }),
  selectRef: (id) => set({ selectedRefId: id }),
}));
