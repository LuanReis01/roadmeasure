/**
 * Folha de medições no modelo Excel da empresa: mesmos blocos, cores, colunas e fórmulas.
 * As quantidades vão para as PARTES DIÁRIAS (uma coluna por dia) e o resto são fórmulas, como no original.
 * O fator é sempre o que ficou guardado com cada medição: a área da folha é igual à da aplicação.
 */
import { packWorkbook, str, colName, type Cell, type Sheet } from '../../report/xlsx';
import { fixedPosition, fmtDay, lineArea, totals, uniqueLines, type ProdLine } from '../model';
import type { XlsxRow } from '../prodExport';
import grid from './grelha.json';
import { ADDED_ROWS, MODEL_ROWS, type ModelRow } from './linhas';

export interface FolhaHead {
  number: string;
  date: string;
  centroCusto: string;
  empreitada: string;
  cliente: string;
  note: string;
}
export interface FolhaAssets {
  styles: string;
  theme: string;
  logo: Uint8Array;
}

/** linha do modelo → [altura, estilos de B a I, J (= J a S), T] */
const GRID = grid as unknown as Record<string, number[]>;
const FIRST_DAY = 8; // coluna I
const MIN_DAYS = 12;
const round = (v: number) => Math.round(v * 1e6) / 1e6;
/** Valor de "0.1+0.1*2.5/3.5" (só números, +, × e ÷). */
export const factorValue = (f: string): number | null => (f ? f.split('+').reduce((s, p) => s + product(p), 0) : null);
const product = (f: string) =>
  f.split(/(?=[*/])/).reduce((a, p) => (p[0] === '*' ? a * Number(p.slice(1)) : p[0] === '/' ? a / Number(p.slice(1)) : Number(p)), 0);

const MODEL_ID = new Map([...MODEL_ROWS, ...ADDED_ROWS].filter((r) => r.id).map((r) => [r.id, r]));

/** Linha do modelo onde entra uma medição; undefined = marcação que o modelo não tem. */
function modelRow(l: ProdLine): ModelRow | undefined {
  // uma contínua pintada nas guias vai para o bloco "Guias"
  if (l.position === 'guias' && !fixedPosition(l)) return l.elementId.startsWith('lbc-') ? MODEL_ID.get(l.elementId.replace('lbc-', 'guia-cont-')) : undefined;
  const r = MODEL_ID.get(l.elementId);
  return r && r.unit === l.unit ? r : undefined;
}

interface OutRow {
  m: ModelRow;
  factor: number | null;
  /** fórmula do modelo para o fator, quando é esse o usado */
  formula?: string;
  div?: boolean;
  lines: ProdLine[];
}

function sectionRows(type: 'spray' | 'manual', lines: ProdLine[]): OutRow[] {
  const known = [...MODEL_ROWS, ...ADDED_ROWS].filter((r) => r.row < 66 === (type === 'spray'));
  const of = new Map<ModelRow, ProdLine[]>();
  const extra = new Map<string, ProdLine[]>();
  for (const l of lines) {
    const r = modelRow(l);
    if (r && known.includes(r)) of.set(r, [...(of.get(r) ?? []), l]);
    else {
      const k = `${l.elementId}|${l.position === 'guias'}|${l.unit}`;
      extra.set(k, [...(extra.get(k) ?? []), l]);
    }
  }
  // um elemento medido com fatores de versões diferentes do catálogo: uma linha por fator
  const split = (m: ModelRow, ls: ProdLine[]): OutRow[] => {
    const by = new Map<number | null, ProdLine[]>();
    for (const l of [...ls].sort((a, b) => b.catalogVersion - a.catalogVersion)) by.set(l.factor, [...(by.get(l.factor) ?? []), l]);
    const base = factorValue(m.f);
    return [...by].map(([factor, x], i) => {
      const div = !!(m.div && base && factor && Math.abs(factor * base - 1) < 1e-6);
      const same = div || (base !== null && factor !== null && Math.abs(factor - base) < 1e-8);
      const note = factor === null ? ' (fator por confirmar)' : i ? ' (outro fator)' : '';
      return { m: { ...m, b: i ? undefined : m.b, c: `${m.c}${note}` }, factor, formula: same ? m.f : undefined, div, lines: x };
    });
  };
  const out = known.flatMap((m) => {
    const ls = of.get(m);
    if (!ls && m.onUse) return [];
    // o modelo deixa em branco o fator das inscrições que se escrevem à mão
    return ls ? split(m, ls) : [{ m, factor: factorValue(m.f), formula: m.f, div: m.div, lines: [] }];
  });
  // o nome do bloco aparece só na primeira das suas linhas presentes
  let block: string | undefined;
  for (const r of out) {
    if (r.m.onUse && r.m.b === block) r.m = { ...r.m, b: undefined };
    block = r.m.b ?? block;
  }
  for (const ls of extra.values()) {
    const l = ls[0];
    const guias = l.position === 'guias' && !fixedPosition(l);
    const short = l.elementId.startsWith('lb') ? (MODEL_ID.get(l.elementId)?.c ?? l.name) : l.name;
    out.push(...split({ row: type === 'spray' ? 54 : 83, id: l.elementId, b: guias ? 'Guias' : l.group, c: short, f: '', unit: l.unit }, ls));
  }
  return out;
}

const blank = (s: number): Cell => ({ t: 'b', s });

export function buildFolha(rows: XlsxRow[], head: FolhaHead, a: FolhaAssets, o: { generatedBy: string; generatedAt: Date }): Uint8Array {
  const lines = uniqueLines(rows.map((r) => r.line));
  const dayOf = new Map(rows.map((r) => [r.line.id, r.doc.data.date]));
  const days = [...new Set(lines.map((l) => dayOf.get(l.id)!))].sort();
  const nDays = Math.max(MIN_DAYS, days.length);
  const lastCol = colName(FIRST_DAY + nDays - 1);

  const out: (Cell | null)[][] = [];
  const heights = new Map<number, number>();
  const merges: string[] = [];
  /** Acrescenta uma linha com o desenho da linha `n` do modelo; devolve o número dela (a partir de 1). */
  const push = (n: number, cells: Record<string, Cell | undefined> = {}, day?: (k: number) => Cell | null): number => {
    const g = GRID[n];
    const row: (Cell | null)[] = [null];
    const put = (s: number, over?: Cell | null) => row.push(over ? { ...over, s: over.s ?? s } : blank(s));
    'BCDEFGH'.split('').forEach((c, i) => put(g[1 + i], cells[c]));
    for (let k = 0; k < nDays; k++) {
      const c = colName(FIRST_DAY + k);
      // linhas do cabeçalho: as colunas têm estilos próprios no modelo
      put(k === 0 ? g[8] : k === nDays - 1 ? g[10] : g[9], cells[c] ?? day?.(k));
    }
    out.push(row);
    heights.set(out.length - 1, g[0]);
    return out.length;
  };
  const S = { title: 6, titleNo: 7, dateLabel: 10, date: 11, text: 13 };

  push(1);
  push(2, { N: str('FOLHA DE MEDIÇÕES', S.title), O: blank(6), P: blank(6), Q: blank(6), R: blank(6), S: blank(6), T: str(head.number, S.titleNo) });
  push(3, { Q: str('Data:', S.dateLabel), R: blank(10), S: blank(10), T: str(head.date, S.date) });
  push(4, { I: str('Centro de Custo:'), J: str(`  ${head.centroCusto}`, S.text) });
  push(5, { I: str('Empreitada:'), J: str(`  ${head.empreitada}`, S.text) });
  push(6, { I: str('Cliente:'), J: str(`  ${head.cliente}`, S.text) });
  push(7);
  push(8, { I: str(head.note, S.text) });
  for (const n of [9, 10, 11]) push(n);
  merges.push('B2:E4', 'N2:S2', 'Q3:S3');

  const num = (v: number, s?: number): Cell => ({ t: 'n', v, s });
  const section = (type: 'spray' | 'manual') => {
    const headRow = type === 'spray' ? 13 : 68;
    const r0 = push(headRow - 1, { I: str('PARTES DIÁRIAS') });
    merges.push(`I${r0}:${lastCol}${r0}`);
    const H = type === 'spray' ? ['SPRAY', 'MARCAS LONGITUDINAIS', 'ÁREA PINTADA', 'QUANTIDADE', 'un', 'AREA EFETIVA DE PINTURA SPRAY'] : ['MANUAL', 'MARCAS TRANSVERSAIS', 'ÁREA PINTADA', 'QUANTIDADE', 'un', 'AREA EFETIVA DE PINTURA MANUAL'];
    push(headRow, Object.fromEntries('BCDEFG'.split('').map((c, i) => [c, str(H[i])])), (k) => (days[k] ? str(fmtDay(days[k])) : null));
    const list = sectionRows(type, lines.filter((l) => l.type === type));
    const first = out.length + 1;
    let block = first;
    let sumQty = 0;
    let sumArea = 0;
    list.forEach(({ m, factor, formula, div, lines: ls }, i) => {
      const r = out.length + 1;
      const perDay = days.map((d) => round(ls.filter((l) => dayOf.get(l.id) === d).reduce((s, l) => s + l.qty, 0)));
      const qty = round(perDay.reduce((s, v) => s + v, 0));
      const area = round(ls.reduce((s, l) => s + (lineArea(l) ?? 0), 0));
      sumQty += qty;
      sumArea += area;
      const shown = formula ? factorValue(formula)! : factor;
      const D: Cell | undefined = shown === null ? undefined : formula && /[*/]/.test(formula) ? { t: 'f', f: formula, v: shown } : num(shown);
      push(
        m.row,
        {
          B: m.b ? str(m.b) : undefined,
          C: m.c ? str(m.c) : undefined,
          D,
          E: { t: 'f', f: `SUM(I${r}:${lastCol}${r})`, v: qty },
          F: str(m.unit),
          G: { t: 'f', f: `E${r}${div ? '/' : '*'}D${r}`, v: area },
        },
        (k) => (perDay[k] ? num(perDay[k]) : null),
      );
      if (m.b !== undefined) block = r;
      if (m.b && !m.c) merges.push(`B${r}:C${r}`);
      if (block < r && list[i + 1]?.m.b !== undefined) merges.push(`B${block}:B${r}`);
      if (block < r && i === list.length - 1) merges.push(`B${block}:B${r}`);
    });
    const last = out.length;
    const sum = (c: string) => `SUM(${c}${first}:${c}${last})`;
    if (type === 'spray') {
      const r = push(65, { B: str('TOTAL'), E: { t: 'f', f: sum('E'), v: round(sumQty) }, F: str('ml'), G: { t: 'f', f: sum('G'), v: round(sumArea) } });
      merges.push(`B${r}:D${r}`);
      push(66);
      return r;
    }
    return push(99, { F: str('TOTAL'), G: { t: 'f', f: sum('G'), v: round(sumArea) } });
  };
  const spray = section('spray');
  const manual = section('manual');
  for (let i = 0; i < 4; i++) push(100);

  // quadro de totais do topo (depois de se saber onde ficam os totais)
  const t = totals(lines);
  const top = (r: number, label: string, f: string, v: number) => {
    const g = GRID[r];
    out[r - 1][2] = str(label, g[2]);
    out[r - 1][3] = { t: 'f', f, v, s: g[3] };
    out[r - 1][4] = str('m²', g[4]);
  };
  top(7, 'Área Pintura Spray', `G${spray}`, t.spray);
  top(8, 'Área Pintura Manual', `G${manual}`, t.manual);
  top(9, 'Total Geral', 'D8+D7', t.total);

  const n = FIRST_DAY + nDays;
  const widths = [1.71, 15.71, 38.86, 15.71, 15.71, 6, 30.29, 9.71, ...Array<number>(nDays).fill(10.71), 1.71];
  const sheet: Sheet = {
    name: 'Folha de Medições',
    rows: out,
    widths,
    heights,
    merges,
    fitWidth: true,
    fitPages: 2,
    defaultStyle: 2,
    hideFrom: n + 2,
    breaks: [spray + 1],
    images: [{ row: 1, col: 1, bytes: a.logo, ext: 'png', width: 330, height: 64, alt: 'Logótipo' }],
  };
  return packWorkbook([sheet], { title: `Folha de Medições — ${head.empreitada}`, creator: o.generatedBy, created: o.generatedAt, styles: a.styles, theme: a.theme });
}

/** Estilos, tema e logótipo do modelo (só se carregam ao exportar; funcionam sem rede). */
export async function folhaAssets(): Promise<FolhaAssets> {
  const [styles, theme, logo] = await Promise.all([import('./styles.xml?raw'), import('./theme.xml?raw'), import('./logo.png?inline')]);
  const bin = atob(logo.default.slice(logo.default.indexOf(',') + 1));
  return { styles: styles.default, theme: theme.default, logo: Uint8Array.from(bin, (c) => c.charCodeAt(0)) };
}
