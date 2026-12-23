/** Memória de cálculo em Excel: cada artigo com as suas medições, a conta e o subtotal. Sem preços. */
import { docNumber } from '../producao/docRepo';
import { STATUS_LABEL, fmtDay, lineName } from '../producao/model';
import { packWorkbook, S, num, str, type Cell } from '../report/xlsx';
import type { AutoInfo } from './autoExport';
import { whyNot, type MemoGroup } from './memory';

export const KIND_NOTE: Record<MemoGroup['kind'], string> = { artigo: '', marcacao: '', 'por-associar': 'Ainda sem artigo no auto', fora: 'Fora do auto' };
const HEAD = ['Data', 'Marcação', 'Localização', 'Cálculo', 'Quantidade', 'Un.', 'Folha', 'Estado', 'Registada por', 'Observações'];

export function buildMemoryXlsx(groups: MemoGroup[], info: Omit<AutoInfo, 'prices'>): Uint8Array {
  const rows: (Cell | null)[][] = [[str('Memória de cálculo', S.title)], [str('Projeto', S.bold), str(info.project)], [str('Período', S.bold), str(info.period)]];
  const whole = !info.range.from;
  for (const g of groups) {
    rows.push([], [str(g.code || KIND_NOTE[g.kind], S.bold), str(g.title, S.bold), g.code && KIND_NOTE[g.kind] ? str(KIND_NOTE[g.kind]) : null], HEAD.map((h) => str(h, S.header)));
    const first = rows.length + 1;
    for (const r of g.rows) {
      const l = r.from?.line;
      rows.push([
        str(fmtDay(r.date)),
        str(l ? lineName(l) : 'Quantidade escrita à mão', S.wrap),
        str(l ? l.zone || r.from!.doc.data.local : '', S.wrap),
        str(l && r.qty === null ? `${r.calc} (não conta: ${whyNot(l)})` : r.calc),
        num(r.qty),
        str(g.unit),
        str(r.from ? docNumber(r.from.doc) : ''),
        str(r.from ? STATUS_LABEL[r.from.doc.status] : ''),
        str(l ? l.by : r.entry!.by),
        str(l ? l.notes : r.entry!.notes, S.wrap),
      ]);
    }
    const sum = (label: string, c: Cell) => rows.push([str(label, S.bold), null, null, null, c, str(g.unit)]);
    // desde o início, a soma das linhas é o acumulado; num período valem os acumulados do auto, já arredondados
    if (whole) sum('Total', { t: 'f', f: `ROUND(SUM(E${first}:E${rows.length}),2)`, v: g.qty.total, s: S.totalNum });
    else {
      sum('Neste período', num(g.qty.period, S.totalNum));
      sum('Anterior', num(g.qty.before));
      sum('Acumulado', num(g.qty.total));
    }
  }
  return packWorkbook([{ name: 'Memória de cálculo', rows, widths: [14, 42, 26, 34, 13, 7, 14, 14, 18, 30] }], { title: `Memória de cálculo — ${info.project}`, creator: info.by, created: info.at });
}
