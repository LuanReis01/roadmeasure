/**
 * O que se está a pintar com as ferramentas Linha, 2 pontos e Área: com isto, a medida entra sozinha
 * na folha do dia quando se conclui. O tipo escolhido fica lembrado neste aparelho para a seguinte.
 */
import { create } from 'zustand';
import { hasBars, lineFor, type CatalogItem, type LinePosition } from './model';
import type { Choice, SetupTool } from './paintFlow';

const KEY = 'roadmeasure.pinturas.ferramenta';
type Saved = Partial<Record<LinePosition, string>> & { area?: string; areaVariant?: string; un?: string; unVariant?: string; barras?: string };
const read = (): Saved => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved | null) ?? {};
  } catch {
    return {};
  }
};
const save = (p: Saved) => localStorage.setItem(KEY, JSON.stringify({ ...read(), ...p }));

/** Últimos tipos de linha usados (id do catálogo). */
export const lastLines = (): Partial<Record<LinePosition, string>> => read();
/** Última marcação usada com esta forma de medir, se ainda se puder escolher (`list`: as que servem). */
export function lastMark(tool: SetupTool, list: CatalogItem[]): Choice | null {
  const s = read();
  const [id, variant] = tool === 'area' ? [s.area, s.areaVariant] : tool === 'pontos' ? [s.un, s.unVariant] : tool === 'barras' ? [s.barras, ''] : [];
  const item = list.find((c) => c.id === id);
  return item ? { item, variant: variant ?? '' } : null;
}
/** (a da Área guarda-se em `setArea`) */
export function rememberMark(tool: SetupTool, c: Choice) {
  if (tool === 'pontos') save({ un: c.item.id, unVariant: c.variant });
  else if (tool === 'barras') save({ barras: c.item.id });
}

interface ToolMark {
  eixo?: CatalogItem;
  guias?: CatalogItem;
  /** undefined = por escolher; null = só medir */
  area?: Choice | null;
  setLine(p: LinePosition, c: CatalogItem): void;
  setArea(c: Choice | null): void;
  /** Ao abrir a ferramenta: os últimos tipos usados, se ainda existirem no catálogo. */
  load(): Promise<void>;
}

export const useToolMark = create<ToolMark>((set, get) => ({
  setLine(p, c) {
    save({ [p]: c.id });
    set({ [p]: c });
  },
  setArea(c) {
    // "só medir" vale para esta medida; a seguinte volta à última marcação
    if (c) save({ area: c.item.id, areaVariant: c.variant });
    set({ area: c });
  },
  async load() {
    const { ensureCatalog, listCatalog } = await import('./catalogRepo');
    await ensureCatalog();
    const all = await listCatalog();
    const last = read();
    const of = (id: string | undefined, unit: string) => all.find((c) => c.id === id && c.active && c.unit === unit);
    const was = of(last.area, 'm²');
    // passadeiras e barras de paragem já não se contornam
    const area = was && !hasBars(was) ? was : undefined;
    set({
      // as guias só podem ser guias e o eixo nunca é guia
      eixo: lineFor(all, get().eixo?.id ?? last.eixo, 'eixo'),
      guias: lineFor(all, get().guias?.id ?? last.guias, 'guias'),
      ...(get().area === undefined && area ? { area: { item: area, variant: last.areaVariant ?? '' } } : {}),
    });
  },
}));
