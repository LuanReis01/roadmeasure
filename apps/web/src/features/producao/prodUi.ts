/** Abrir e fechar o ecrã Pinturas (botão no mapa, painel de sincronização, depois de medir). */
import { create } from 'zustand';

/** As duas primeiras são as áreas principais; as outras abrem-se em "Mais opções". */
export type ProdView = 'inicio' | 'medicoes' | 'diarios' | 'registos' | 'painel' | 'catalogo' | 'empreitada' | 'documentos' | 'auto';

interface ProdUi {
  open: boolean;
  view: ProdView;
  docId: string | null;
  show(view?: ProdView): void;
  close(): void;
  go(view: ProdView): void;
  openDoc(id: string | null): void;
}
export const useProdUi = create<ProdUi>((set) => ({
  open: false,
  view: 'inicio',
  docId: null,
  show: (view = 'inicio') => set({ open: true, view, docId: null }),
  close: () => set({ open: false, docId: null }),
  go: (view) => set({ view, docId: null }),
  openDoc: (docId) => set({ docId }),
}));
