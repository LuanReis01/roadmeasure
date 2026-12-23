/** Lista de preços unitários (LPU) de um projeto: a base do auto de medições. */
export interface LpuItem {
  id: string;
  kind: 'capitulo' | 'artigo';
  code: string;
  text: string;
  unit: string;
  /** quantidade prevista no contrato; null = não indicada */
  qty: number | null;
  /** preço unitário em euros; null = por preencher */
  price: number | null;
}

/** Quantidade escrita à mão no auto (o que o mapa não mede: vg, horas, dias…). */
export interface ManualEntry {
  id: string;
  itemId: string;
  date: string;
  qty: number;
  notes: string;
  by: string;
  at: string;
}

export interface LpuFile {
  hash: string;
  name: string;
  mime: string;
  size: number;
}

export interface LpuData {
  v: 1;
  file: LpuFile;
  importedAt: string;
  importedBy: string;
  items: LpuItem[];
  /** artigo → marcações do catálogo que o preenchem (`markKey`) */
  links: Record<string, string[]>;
  /** marcações que, por decisão da pessoa, não entram neste auto */
  ignored: string[];
  entries: ManualEntry[];
}

/** Uma marcação do catálogo, com a variante quando a há ("Idosos"). */
export const markKey = (l: { elementId: string; variant?: string }) => `${l.elementId}|${l.variant ?? ''}`;

/** Designação do artigo com a dos capítulos a que pertence, do mais próximo para o mais geral. */
export function contexts(items: LpuItem[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let open: LpuItem[] = [];
  const parts = (c: string) => c.replace(/[.)\s]+$/, '').split(/[.\-]/).filter(Boolean);
  const inside = (parent: LpuItem, child: LpuItem) => {
    const [p, c] = [parts(parent.code), parts(child.code)];
    // sem código não há como saber: vale a ordem do documento
    return !p.length || !c.length || (p.length < c.length && p.every((x, i) => x === c[i]));
  };
  for (const it of items) {
    if (it.kind === 'capitulo') {
      const numbered = !!parts(it.code).length;
      // um título sem número fecha outro título sem número
      open = open.filter((p) => (numbered ? !!parts(p.code).length && inside(p, it) : !!parts(p.code).length));
      open.push(it);
    } else out.set(it.id, open.filter((p) => inside(p, it)).map((p) => p.text).reverse());
  }
  return out;
}

const same = (a: string, b: string) => a.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() === b.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/**
 * Lista nova no lugar da anterior: os artigos que são os mesmos (código e unidade, ou a mesma designação)
 * mantêm as marcações associadas e as quantidades escritas à mão. Devolve também o que ficou sem artigo.
 */
export function carryOver(old: LpuData, items: LpuItem[]): { items: LpuItem[]; links: Record<string, string[]>; entries: ManualEntry[]; lost: ManualEntry[] } {
  const used = new Set<string>();
  const arts = old.items.filter((i) => i.kind === 'artigo');
  let n = Math.max(0, ...old.items.map((i) => Number(i.id.slice(1)) || 0));
  const next = items.map((it) => {
    const m =
      it.kind === 'artigo'
        ? (arts.find((o) => !used.has(o.id) && !!it.code && same(o.code, it.code) && same(o.unit, it.unit)) ?? arts.find((o) => !used.has(o.id) && same(o.text, it.text) && same(o.unit, it.unit)))
        : undefined;
    if (m) used.add(m.id);
    return { ...it, id: m?.id ?? `a${++n}` };
  });
  return {
    items: next,
    links: Object.fromEntries(Object.entries(old.links).filter(([id]) => used.has(id))),
    entries: old.entries.filter((e) => used.has(e.itemId)),
    lost: old.entries.filter((e) => !used.has(e.itemId)),
  };
}
