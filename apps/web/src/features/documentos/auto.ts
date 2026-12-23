/**
 * Auto de medições: a lista de preços do projeto + as medições das folhas, calculado sempre no momento.
 * Nada se copia: uma medição corrigida, retirada ou cancelada muda logo o auto, e nenhuma conta duas vezes.
 */
import { hasBars, isVoid, lineArea, lineName, uniqueLines, type CatalogItem, type MarkUnit, type ProdLine } from '../producao/model';
import type { ProdDoc } from '../producao/types';
import { markKey, type LpuData, type LpuItem, type ManualEntry } from './lpuModel';
import { unitKind } from './units';

export interface DatedLine {
  line: ProdLine;
  doc: ProdDoc;
  date: string;
  approved: boolean;
}

/** Medições do projeto que contam: de folhas e diários em vigor, cada uma uma só vez. */
export function projectLines(docs: ProdDoc[], projectId: string): DatedLine[] {
  const seen = new Set<string>();
  return docs
    .filter((d) => d.projectId === projectId && !d.deletedAt && !isVoid(d.status))
    .flatMap((doc) => uniqueLines(doc.data.lines).map((line) => ({ line, doc, date: doc.data.date, approved: doc.status === 'aprovado' && !doc.opId })))
    .filter(({ line }) => !seen.has(line.id) && !!seen.add(line.id))
    .sort((a, b) => a.date.localeCompare(b.date) || a.line.at.localeCompare(b.line.at));
}

/** A marcação pode preencher um artigo nesta unidade? */
export const fits = (kind: MarkUnit | null, c: Pick<CatalogItem, 'unit' | 'group'>) => kind === 'm²' || (!!kind && (c.unit === kind || hasBars(c)));

/**
 * Quantidade da medição na unidade do artigo: ml = comprimento (nas guias já a dobrar), m² = área
 * efetivamente pintada (fator × quantidade), un = quantidade contada. Nas passadeiras e barras de paragem,
 * ml = quantas × comprimento, e un = cada passadeira medida ou cada barra. null = não dá para converter.
 */
export function quantityIn(kind: MarkUnit | null, l: ProdLine): number | null {
  if (kind === 'm²') return lineArea(l);
  if (!kind) return null;
  if (l.unit === kind) return l.qty;
  if (!l.bars) return null;
  return kind === 'ml' ? l.bars.n * l.bars.length : /^paragem$/i.test(l.group.trim()) ? l.bars.n : 1;
}

const r2 = (v: number) => Math.round(v * 100 + 1e-6) / 100;
const minus = (a: number, b: number) => Math.round((a - b) * 100) / 100;

export interface Range {
  /** AAAA-MM-DD, inclusive; '' = desde o princípio */
  from: string;
  to: string;
}
export const ALL: Range = { from: '', to: '9999-12-31' };
export function monthRange(month: string): Range {
  const [y, m] = month.split('-').map(Number);
  return { from: `${month}-01`, to: `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}` };
}

export interface Split {
  /** até ao período */
  before: number;
  period: number;
  /** acumulado até ao fim do período */
  total: number;
}
/** O período é a diferença dos acumulados: assim a soma dos meses dá sempre o total. */
export function splitQty(parts: { date: string; qty: number | null }[], range: Range): Split {
  const sum = (f: (date: string) => boolean) => r2(parts.filter((p) => f(p.date)).reduce((s, p) => s + (p.qty ?? 0), 0));
  const total = sum((x) => x <= range.to);
  const before = sum((x) => x < range.from);
  return { before, period: minus(total, before), total };
}
export interface AutoRow {
  item: LpuItem;
  kind: MarkUnit | null;
  qty: Split;
  /** euros; null enquanto o artigo não tiver preço */
  value: Split | null;
  planned: number | null;
  lines: { from: DatedLine; qty: number | null }[];
  entries: ManualEntry[];
  /** medições associadas que não dão quantidade nesta unidade (ou sem fator confirmado) */
  unconverted: number;
}
export interface Unlinked {
  key: string;
  line: ProdLine;
  name: string;
  lines: DatedLine[];
}
export interface Auto {
  rows: AutoRow[];
  value: Split;
  /** valor do contrato, pelos artigos com quantidade prevista e preço */
  planned: number;
  unlinked: Unlinked[];
  ignored: Unlinked[];
  /** marcações que contam em mais do que um artigo */
  shared: Set<string>;
  /** medições no acumulado, e quantas já estão aprovadas */
  counted: number;
  approved: number;
  /** artigos com quantidade executada mas sem preço */
  noPrice: number;
}

export function computeAuto(d: LpuData, lines: DatedLine[], range: Range = ALL): Auto {
  const byKey = new Map<string, DatedLine[]>();
  for (const l of lines) byKey.set(markKey(l.line), [...(byKey.get(markKey(l.line)) ?? []), l]);
  const uses = new Map<string, number>();
  const counted = new Map<string, boolean>();
  const rows = d.items
    .filter((i) => i.kind === 'artigo')
    .map((item): AutoRow => {
      const kind = unitKind(item.unit);
      const keys = [...new Set(d.links[item.id] ?? [])];
      for (const k of keys) uses.set(k, (uses.get(k) ?? 0) + 1);
      const mine = keys.flatMap((k) => byKey.get(k) ?? []).filter((l) => l.date <= range.to).map((from) => ({ from, qty: quantityIn(kind, from.line) })).sort((a, b) => a.from.date.localeCompare(b.from.date));
      const entries = d.entries.filter((e) => e.itemId === item.id && e.date <= range.to).sort((a, b) => a.date.localeCompare(b.date));
      for (const l of mine) if (l.qty !== null) counted.set(l.from.line.id, l.from.approved);
      const qty = splitQty([...mine.map((l) => ({ date: l.from.date, qty: l.qty })), ...entries], range);
      const { before, total } = qty;
      const money = (q: number) => r2(q * item.price!);
      const has = item.price !== null;
      return {
        item,
        kind,
        qty,
        value: has ? { before: money(before), period: minus(money(total), money(before)), total: money(total) } : null,
        planned: has && item.qty !== null ? money(item.qty) : null,
        lines: mine,
        entries,
        unconverted: mine.filter((l) => l.qty === null).length,
      };
    });
  const add = (k: keyof Split) => r2(rows.reduce((s, r) => s + (r.value?.[k] ?? 0), 0));
  const loose = [...byKey].filter(([k]) => !uses.has(k)).map(([key, ls]): Unlinked => ({ key, line: ls[0].line, name: lineName(ls[0].line), lines: ls }));
  const out = new Set(d.ignored);
  return {
    rows,
    value: { before: add('before'), period: minus(add('total'), add('before')), total: add('total') },
    planned: r2(rows.reduce((s, r) => s + (r.planned ?? 0), 0)),
    unlinked: loose.filter((u) => !out.has(u.key)),
    ignored: loose.filter((u) => out.has(u.key)),
    shared: new Set([...uses].filter(([, n]) => n > 1).map(([k]) => k)),
    counted: counted.size,
    approved: [...counted.values()].filter(Boolean).length,
    noPrice: rows.filter((r) => !r.value && r.qty.total > 0).length,
  };
}

/** Meses com medições ou quantidades à mão, do mais recente para o mais antigo. */
export const monthsOf = (d: LpuData, lines: DatedLine[]) => [...new Set([...lines.map((l) => l.date), ...d.entries.map((e) => e.date)].map((x) => x.slice(0, 7)).filter((x) => /^\d{4}-\d{2}$/.test(x)))].sort().reverse();
