/**
 * Medir sinalização: forma de medir → marcação → resultado → Pinturas.
 *
 * Só guarda em que passo se está. As medidas são feitas pelas ferramentas que já existiam (desenho,
 * 2 pontos, percurso GPS, ortofoto): quando uma acaba, avisa com `measured`, e o passo seguinte é
 * confirmar a área. Não importa nada do mapa, para poder ser usado por essas ferramentas.
 */
import { scoped } from '../../store/account';
import { create } from 'zustand';
import type { MeasureKind, TrackMode } from '@roadmeasure/geo';
import type { Bars, CatalogItem, Category, LinePosition } from './model';

export type PaintTool = Exclude<MeasureKind, 'percurso'> | `track-${TrackMode}`;
/** Formas de medir do menu; as passadeiras e barras contam-se, sem desenhar no mapa. */
export type SetupTool = PaintTool | 'barras';
export interface Choice {
  item: CatalogItem;
  variant: string;
  /** só nas linhas: eixo ou guias */
  position?: LinePosition;
}
export type Stage =
  /** forma de medir escolhida no menu: falta dizer o que se mede com ela */
  | { at: 'ferramenta'; tool: SetupTool; choice?: Choice }
  /** `measurementId`: medida que já existe no mapa e a que se vai dar uma marcação; sem ela, a medida escreve-se à mão */
  | { at: 'escolher'; category: Category | null; choice?: Choice; measurementId?: string }
  | { at: 'medir'; choice: Choice; tool: PaintTool }
  /** `measurementId` null = quantidade escrita à mão */
  | { at: 'confirmar'; choice: Choice; measurementId: string | null; qty: number | null; tool: PaintTool | null; bars?: Bars }
  /** eixo + guias num percurso: escolher os tipos, e o cálculo no fim */
  | { at: 'estrada'; mode?: TrackMode }
  | { at: 'estrada-resumo'; trackId: string; measurementId: string }
  /** medida feita com Linha, 2 pontos ou Área que entrou sozinha na folha */
  | { at: 'junto'; kind: 'linha' | 'distancia' | 'area'; measurementId: string; docId: string; lineIds: string[] }
  | { at: 'feito'; choice: Choice; lineId: string; docId: string; tool: PaintTool | null };

interface PaintFlow {
  stage: Stage | null;
  /** menu Medir aberto */
  menu: boolean;
  setMenu(open: boolean): void;
  open(category: Category | null, o?: { choice?: Choice; measurementId?: string }): void;
  go(stage: Stage): void;
  /** Uma ferramenta acabou de guardar uma medida; true = havia uma marcação à espera dela. */
  measured(measurementId: string): boolean;
  /** A ferramenta foi cancelada. */
  abandon(): void;
  close(): void;
}

export const usePaintFlow = create<PaintFlow>((set, get) => ({
  stage: null,
  menu: false,
  setMenu: (menu) => set({ menu }),
  open: (category, o = {}) => set({ stage: { at: 'escolher', category, ...o } }),
  go: (stage) => set({ stage }),
  measured(measurementId) {
    const s = get().stage;
    if (s?.at !== 'medir') return false;
    set({ stage: { at: 'confirmar', choice: s.choice, measurementId, qty: null, tool: s.tool } });
    return true;
  },
  abandon: () => get().stage?.at === 'medir' && set({ stage: null }),
  close: () => set({ stage: null }),
}));

// —— percursos GPS: podem durar muito e sobreviver ao fecho da aplicação ——
const TRACK_KEY = scoped('roadmeasure.pinturas.percurso');
type TrackPending = { trackId: string; choice: Choice; tool: PaintTool };
const readPending = (): TrackPending | null => {
  try {
    return JSON.parse(localStorage.getItem(TRACK_KEY) ?? 'null') as TrackPending | null;
  } catch {
    return null;
  }
};
export const trackPaint = {
  started(trackId: string) {
    const s = usePaintFlow.getState().stage;
    if (s?.at === 'medir') localStorage.setItem(TRACK_KEY, JSON.stringify({ trackId, choice: s.choice, tool: s.tool } satisfies TrackPending));
    else localStorage.removeItem(TRACK_KEY);
  },
  recovered(trackId: string) {
    const p = readPending();
    if (p?.trackId === trackId) usePaintFlow.getState().go({ at: 'medir', choice: p.choice, tool: p.tool });
  },
  /** Fim da revisão do percurso; `measurementId` null = não deu nenhuma medida. */
  reviewed(trackId: string, measurementId: string | null) {
    const p = readPending();
    if (p?.trackId !== trackId) return;
    localStorage.removeItem(TRACK_KEY);
    usePaintFlow.getState().go({ at: 'medir', choice: p.choice, tool: p.tool });
    if (!measurementId || !usePaintFlow.getState().measured(measurementId)) usePaintFlow.getState().abandon();
  },
  discarded(trackId: string) {
    if (readPending()?.trackId === trackId) localStorage.removeItem(TRACK_KEY);
    usePaintFlow.getState().abandon();
  },
};
