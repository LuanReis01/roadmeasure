/** Auto de medições em Excel: o quadro (com fórmulas) e, à parte, a lista das medições que o preenchem. */
import { docNumber } from '../producao/docRepo';
import { STATUS_LABEL, calcText, fmtDay, lineName, POSITION_LABEL } from '../producao/model';
import { packWorkbook, S, str, num, type Cell, type Sheet } from '../report/xlsx';
import type { Auto, AutoRow, Range } from './auto';
import type { LpuData } from './lpuModel';

export interface AutoInfo {
  project: string;
  period: string;
  range: Range;
  by: string;
  at: Date;
  /** false = só quantidades, para quem não vê preços */
  prices?: boolean;
}
const f = (formula: string, v: number, s: number = S.num2): Cell => ({ t: 'f', f: formula, v, s });
const HEAD = ['Artigo', 'Designação', 'Un.', 'Quant. prevista', 'Preço unitário (€)', 'Quant. anterior', 'Quant. do período', 'Quant. acumulada', 'Valor anterior (€)', 'Valor do período (€)', 'Valor acumulado (€)', '% executado', 'Quant. por executar'];

const HEAD_QTY = ['Artigo', 'Designação', 'Un.', 'Quant. prevista', 'Quant. anterior', 'Quant. do período', 'Quant. acumulada', '% executado', 'Quant. por executar'];

export function buildAutoXlsx(d: LpuData, a: Auto, info: AutoInfo): Uint8Array {
  const prices = info.prices !== false;
  const byId = new Map(a.rows.map((r) => [r.item.id, r]));
  const rows: (Cell | null)[][] = [
    [str('Auto de medições', S.title)],
    [str('Projeto', S.bold), str(info.project)],
    [str('Período', S.bold), str(info.period)],
    [str('Lista de preços', S.bold), str(`${d.file.name} (carregada em ${fmtDay(d.importedAt)})`)],
    [str('Estado', S.bold), str(`${a.approved} de ${a.counted} medições aprovadas${a.unlinked.length ? `; ${a.unlinked.length} marcação(ões) por associar a um artigo, que não estão neste auto (ver a folha “Por associar”)` : ''}`)],
    [],
    (prices ? HEAD : HEAD_QTY).map((h) => str(h, S.header)),
  ];
  const first = rows.length + 1;
  for (const it of d.items) {
    const r = byId.get(it.id);
    if (!r) {
      rows.push([str(it.code, S.bold), str(it.text, S.bold)]);
      continue;
    }
    const n = rows.length + 1;
    const v = r.value;
    if (!prices) {
      rows.push([
        str(it.code, S.wrap),
        str(it.text, S.wrap),
        str(it.unit),
        num(it.qty),
        num(r.qty.before),
        num(r.qty.period),
        f(`E${n}+F${n}`, r.qty.total),
        it.qty ? f(`100*G${n}/D${n}`, (100 * r.qty.total) / it.qty) : null,
        it.qty ? f(`D${n}-G${n}`, it.qty - r.qty.total) : null,
      ]);
      continue;
    }
    rows.push([
      str(it.code, S.wrap),
      str(it.text, S.wrap),
      str(it.unit),
      num(it.qty),
      num(it.price, S.num6),
      num(r.qty.before),
      num(r.qty.period),
      f(`F${n}+G${n}`, r.qty.total),
      v && f(`ROUND(F${n}*E${n},2)`, v.before),
      v && f(`K${n}-I${n}`, v.period),
      v && f(`ROUND(H${n}*E${n},2)`, v.total),
      it.qty ? f(`100*H${n}/D${n}`, (100 * r.qty.total) / it.qty) : null,
      it.qty ? f(`D${n}-H${n}`, it.qty - r.qty.total) : null,
    ]);
  }
  const last = rows.length;
  const sum = (c: string, v: number): Cell => f(`SUM(${c}${first}:${c}${last})`, v, S.totalNum);
  if (prices) rows.push([str('Total', S.bold), null, null, null, null, null, null, null, sum('I', a.value.before), sum('J', a.value.period), sum('K', a.value.total)]);
  if (prices && a.noPrice) rows.push([null, str(`${a.noPrice} artigo(s) com quantidade executada e sem preço: não entram no total.`)]);
  if (a.shared.size) rows.push([null, str(`${a.shared.size} marcação(ões) contam em mais do que um artigo, por decisão de quem associou.`)]);

  const inPeriod = (date: string) => (date < info.range.from ? 'Anterior' : 'Do período');
  const detail = a.rows.flatMap((r: AutoRow) => [
    ...r.lines.map(({ from: { line: l, doc, date }, qty }) => ({
      date,
      cells: [str(fmtDay(date)), str(inPeriod(date)), str(r.item.code), str(docNumber(doc)), str([l.position && POSITION_LABEL[l.position], lineName(l)].filter(Boolean).join(' · '), S.wrap), str(l.zone, S.wrap), str(calcText(l)), num(qty), str(r.item.unit), str(STATUS_LABEL[doc.status]), str(qty === null ? 'Não conta: a unidade não serve ou falta o fator' : l.notes, S.wrap)],
    })),
    ...r.entries.map((e) => ({ date: e.date, cells: [str(fmtDay(e.date)), str(inPeriod(e.date)), str(r.item.code), str('—'), str('Quantidade escrita à mão'), str(''), str(''), num(e.qty), str(r.item.unit), str(e.by), str(e.notes, S.wrap)] })),
  ]);
  const sheets: Sheet[] = [
    { name: 'Auto de medições', rows, widths: prices ? [10, 60, 7, 12, 12, 12, 12, 12, 13, 13, 13, 11, 13] : [10, 60, 7, 12, 12, 12, 12, 11, 13], freezeRow: 7, fitWidth: true },
    {
      name: 'Medições',
      rows: [['Data', 'Período', 'Artigo', 'Folha', 'Marcação', 'Localização', 'Medição', 'Quantidade no artigo', 'Un.', 'Estado / autor', 'Observações'].map((h) => str(h, S.header)), ...detail.sort((x, y) => x.date.localeCompare(y.date)).map((x) => x.cells)],
      widths: [11, 11, 10, 15, 45, 30, 28, 13, 7, 16, 35],
      freezeRow: 1,
      fitWidth: true,
      filter: `A1:K${Math.max(2, detail.length + 1)}`,
    },
  ];
  if (a.unlinked.length)
    sheets.push({
      name: 'Por associar',
      rows: [['Marcação', 'Data', 'Folha', 'Medição'].map((h) => str(h, S.header)), ...a.unlinked.flatMap((u) => u.lines.map((l) => [str(u.name, S.wrap), str(fmtDay(l.date)), str(docNumber(l.doc)), str(calcText(l.line))]))],
      widths: [55, 11, 15, 35],
      freezeRow: 1,
      fitWidth: true,
    });
  return packWorkbook(sheets, { title: `Auto de medições — ${info.project}`, creator: info.by, created: info.at });
}
