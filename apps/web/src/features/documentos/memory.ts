/**
 * Memória de cálculo do projeto: como se chega a cada quantidade, medição a medição. Com lista de preços vai
 * por artigo e dá as mesmas quantidades do auto; sem ela, por marcação, em área pintada (m²). Nunca tem preços.
 */
import { calcText, fmt, lineName, qtyText, type MarkUnit, type ProdLine } from '../producao/model';
import { computeAuto, quantityIn, splitQty, ALL, type DatedLine, type Range, type Split } from './auto';
import { markKey, type LpuData, type ManualEntry } from './lpuModel';

export interface MemoRow {
  id: string;
  date: string;
  /** a medição, ou a quantidade escrita à mão no auto */
  from?: DatedLine;
  entry?: ManualEntry;
  /** a conta por extenso; vazio nas escritas à mão */
  calc: string;
  /** null = não dá para contar nesta unidade, ou fator por confirmar */
  qty: number | null;
}
export interface MemoGroup {
  key: string;
  code: string;
  title: string;
  unit: string;
  /** artigo da lista; marcação por associar; marcação deixada fora do auto; projeto sem lista */
  kind: 'artigo' | 'por-associar' | 'fora' | 'marcacao';
  qty: Split;
  /** só as do período */
  rows: MemoRow[];
}

/** A conta na unidade do artigo: "2 × 125,3 ml", "2 × 125,3 ml × 0,120", "6 × 4,00 m". */
export function calcIn(kind: MarkUnit | null, l: ProdLine): string {
  if (kind === 'm²') return calcText(l);
  if (!l.bars || !kind) return qtyText(l);
  if (kind === 'ml') return `${fmt(l.bars.n, 0)} × ${fmt(l.bars.length)} m`;
  return quantityIn('un', l) === 1 ? '1 un' : `${fmt(l.bars.n, 0)} un`;
}
/** Porque é que uma medição não conta. */
export const whyNot = (l: ProdLine) => (l.factor === null ? 'fator por confirmar' : `medida em ${l.unit}`);

const byDate = (a: MemoRow, b: MemoRow) => a.date.localeCompare(b.date) || (a.from?.line.at ?? '').localeCompare(b.from?.line.at ?? '');

export function computeMemory(d: LpuData | null, lines: DatedLine[], range: Range = ALL): MemoGroup[] {
  const inside = (r: { date: string }) => r.date >= range.from && r.date <= range.to;
  const byMark = (kind: MemoGroup['kind'], key: string, ls: DatedLine[]): MemoGroup => {
    const rows = ls.map((from): MemoRow => ({ id: from.line.id, date: from.date, from, calc: calcIn('m²', from.line), qty: quantityIn('m²', from.line) }));
    const [{ line: l }] = ls;
    const title = lineName(l);
    // muitas designações já trazem o código RST
    return { key, code: title.includes(l.code) ? '' : l.code, title, unit: 'm²', kind, qty: splitQty(rows, range), rows: rows.filter(inside).sort(byDate) };
  };
  let groups: MemoGroup[];
  if (!d) {
    const marks = new Map<string, DatedLine[]>();
    for (const l of lines) marks.set(markKey(l.line), [...(marks.get(markKey(l.line)) ?? []), l]);
    groups = [...marks].map(([k, ls]) => byMark('marcacao', k, ls)).sort((a, b) => a.title.localeCompare(b.title, 'pt'));
  } else {
    const a = computeAuto(d, lines, range);
    groups = [
      ...a.rows.map(
        (r): MemoGroup => ({
          key: r.item.id,
          code: r.item.code,
          title: r.item.text,
          unit: r.item.unit,
          kind: 'artigo',
          qty: r.qty,
          rows: [
            ...r.lines.map(({ from, qty }): MemoRow => ({ id: from.line.id, date: from.date, from, calc: calcIn(r.kind, from.line), qty })),
            ...r.entries.map((entry): MemoRow => ({ id: entry.id, date: entry.date, entry, calc: '', qty: entry.qty })),
          ].filter(inside).sort(byDate),
        }),
      ),
      ...a.unlinked.map((u) => byMark('por-associar', u.key, u.lines)),
      ...a.ignored.map((u) => byMark('fora', u.key, u.lines)),
    ];
  }
  return groups.filter((g) => g.rows.length);
}
