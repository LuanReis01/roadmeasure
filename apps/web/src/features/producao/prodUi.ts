/** Abrir e fechar o ecrã Pinturas (botão no mapa, painel de sincronização, depois de medir). */
import { create } from 'zustand';

/** As duas primeiras são as áreas principais; as outras abrem-se em "Mais opções". */
export type ProdView = 'inicio' | 'medicoes' | 'diarios' | 'registos' | 'painel' | 'catalogo' | 'empreitada' | 'documentos' | 'auto' | 'memoria';

interface ProdUi {
  open: boolean;
  view: ProdView;
  docId: string | null;
  /** mês do auto e da memória de cálculo (AAAA-MM; '' = desde o início; null = por escolher) */
  period: string | null;
  setPeriod(m: string): void;
  show(view?: ProdView): void;
  close(): void;
  go(view: ProdView): void;
  openDoc(id: string | null): void;
}
export const useProdUi = create<ProdUi>((set) => ({
  open: false,
  view: 'inicio',
  docId: null,
  period: null,
  setPeriod: (period) => set({ period }),
  show: (view = 'inicio') => set({ open: true, view, docId: null, period: null }),
  close: () => set({ open: false, docId: null }),
  go: (view) => set({ view, docId: null }),
  openDoc: (docId) => set({ docId }),
}));
