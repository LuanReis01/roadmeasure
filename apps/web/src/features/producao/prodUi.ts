/** Abrir e fechar o ecrã de produção (botão no mapa, painel de sincronização). */
import { create } from 'zustand';

interface ProdUi {
  open: boolean;
  docId: string | null;
  show(): void;
  close(): void;
  openDoc(id: string | null): void;
}
export const useProdUi = create<ProdUi>((set) => ({
  open: false,
  docId: null,
  show: () => set({ open: true }),
  close: () => set({ open: false, docId: null }),
  openDoc: (docId) => set({ docId }),
}));
