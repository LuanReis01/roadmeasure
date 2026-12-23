/** Tabela lida do ficheiro → artigos da lista de preços. Descobre as colunas; a pessoa pode corrigi-las. */
import type { LpuItem } from './lpuModel';
import { EMPTY, type Cell, type Table } from './table';
import { dotDecimals, isNumeric, isUnit, norm, parseNumber } from './units';

export type Role = 'codigo' | 'texto' | 'unidade' | 'quantidade' | 'preco' | 'total';
export const ROLE_NAME: Record<Role, string> = { codigo: 'Artigo', texto: 'Designação', unidade: 'Unidade', quantidade: 'Quantidade prevista', preco: 'Preço unitário', total: 'Valor total' };
/** Coluna de cada dado; -1 = a lista não a tem. */
export type Columns = Record<Role, number>;
export interface Layout {
  /** última linha do cabeçalho; -1 = sem cabeçalho */
  header: number;
  cols: Columns;
}
const NONE: Columns = { codigo: -1, texto: -1, unidade: -1, quantidade: -1, preco: -1, total: -1 };

const clean = (s: string) => norm(s.replace(/[ºª°]/g, '')).replace(/[()[\]€:*]/g, ' ').replace(/\beuros?\b|\beur\b/g, ' ').replace(/\s+/g, ' ').trim();

/** O que um título de coluna quer dizer; null = não é um título conhecido. */
export function headerRole(s: string): Role | null {
  const t = clean(s);
  if (!t || t.length > 45) return null;
  if (/^(preco|valor|custo|p\.?)\s*\/?\s*(unit|un\b|un\.)|^precos? unit|^unitario$|^p\.? ?u\.?$|^unit\.?$/.test(t)) return 'preco';
  if (/^(preco|valor|custo|precos)?\s*(total|totais|parcial|parciais)\b|^importancias?$|^sub-?total$/.test(t)) return 'total';
  if (/^(art\.?|artigos?|codigos?|cod\.?|items?|itens|refa?\.?|referencia|n\.?|nr\.?|no\.?|num\.?|numero|pos\.?|id|rubrica)( ?(n\.?o?|do artigo|artigo|de ordem|ordem|item))?\.?$/.test(t)) return 'codigo';
  if (/^(designac|descri|especie|natureza|trabalhos?\b|artigo e desig|discrimin)/.test(t)) return 'texto';
  if (/^(un\.?|und\.?|uni\.?|unid\.?|unidades?|u\.? ?m\.?|unidade de medida|unid\.? med.*)$/.test(t)) return 'unidade';
  if (/^(quant|qtd|qtde|qt\.?$|quantidade|medicao prevista)/.test(t)) return 'quantidade';
  if (/^(precos?|valor|valores|custo)$/.test(t)) return 'preco';
  return null;
}

const width = (rows: Cell[][]) => rows.reduce((n, r) => Math.max(n, r.length), 0);
const text = (r: Cell[] | undefined, i: number) => r?.[i]?.t ?? '';
const CODE = /^([a-z]{0,4}[.\-/ ]?)?\d+([.\-/]\d+)*[.)]?([a-z]\)?)?$|^([ivxlc]+|[a-z])[.)]?$|^([a-z]{1,4}[.\-/])+\d+$/i;
const isCode = (s: string) => s.length <= 20 && CODE.test(s);

/** Uma coluna com dois "preços" (ou "valores"): o primeiro é o unitário e o segundo o total. */
function assign(roles: (Role | null)[]): Columns {
  const cols = { ...NONE };
  roles.forEach((r, i) => {
    if (!r) return;
    if (cols[r] < 0) cols[r] = i;
    else if (r === 'preco' && cols.total < 0) cols.total = i;
  });
  return cols;
}
const found = (c: Columns) => (Object.keys(c) as Role[]).filter((r) => c[r] >= 0).length;

export function detect(table: Table): Layout {
  const rows = table.rows;
  const n = width(rows);
  let best: Layout = { header: -1, cols: { ...NONE } };
  let score = 1;
  for (let i = 0; i < Math.min(rows.length, 80); i++) {
    const one = assign(Array.from({ length: n }, (_, c) => headerRole(text(rows[i], c))));
    // cabeçalho em duas linhas: "Preços" por cima de "Unitário" e "Total"
    const under = rows[i + 1];
    const labels = under && under.some((c) => headerRole(c.t)) && under.every((c) => !isNumeric(c) && c.t.length < 30);
    const two = labels ? assign(Array.from({ length: n }, (_, c) => headerRole(text(under, c)) ?? headerRole(`${text(rows[i], c)} ${text(under, c)}`) ?? headerRole(text(rows[i], c)))) : null;
    for (const [cols, end] of [[one, i], ...(two ? [[two, i + 1] as const] : [])] as const) {
      const s = found(cols);
      if (s > score && cols.texto >= 0) [best, score] = [{ header: end, cols }, s];
    }
  }
  return { header: best.header, cols: fill(rows.slice(best.header + 1), best.cols, n) };
}

/** O que o cabeçalho não disse (ou não havia cabeçalho) descobre-se pelo conteúdo. */
function fill(body: Cell[][], given: Columns, n: number): Columns {
  const cols = { ...given };
  const taken = () => new Set(Object.values(cols).filter((c) => c >= 0));
  const stat = Array.from({ length: n }, (_, c) => {
    const cells = body.map((r) => r[c] ?? EMPTY).filter((x) => x.t);
    return {
      c,
      n: cells.length,
      units: cells.filter((x) => x.n === null && isUnit(x.t)).length,
      codes: cells.filter((x) => isCode(x.t)).length,
      nums: cells.filter(isNumeric).length,
      letters: cells.reduce((s, x) => s + x.t.replace(/[^\p{L}]/gu, '').length, 0),
    };
  });
  const free = () => stat.filter((s) => !taken().has(s.c) && s.n > 0);
  const top = (l: typeof stat, k: (s: (typeof stat)[number]) => number) => l.reduce<(typeof stat)[number] | null>((a, b) => (k(b) > (a ? k(a) : 0) ? b : a), null);
  if (cols.unidade < 0) cols.unidade = top(free().filter((s) => s.units >= s.n * 0.6), (s) => s.units)?.c ?? -1;
  if (cols.texto < 0) cols.texto = top(free(), (s) => s.letters)?.c ?? -1;
  if (cols.codigo < 0) cols.codigo = free().find((s) => s.c < cols.texto && s.codes >= s.n * 0.6)?.c ?? -1;
  const after = Math.max(cols.texto, cols.unidade);
  const nums = free().filter((s) => s.c > after && s.nums >= s.n * 0.6).map((s) => s.c);
  if (cols.preco < 0 && nums.length) {
    if (cols.quantidade >= 0) cols.preco = nums.find((c) => c > cols.quantidade) ?? nums[0];
    else if (nums.length === 1) cols.preco = nums[0];
    else {
      cols.quantidade = nums[0];
      cols.preco = nums[1];
    }
  }
  if (cols.total < 0 && cols.preco >= 0) cols.total = nums.find((c) => c > cols.preco) ?? -1;
  return cols;
}

const TOTAL = /^(sub-?\s?total|total|totais|valor total|valor global|importa|iva\b|i\.v\.a|a transportar|transporte$|soma)/;
const upper = (s: string) => /\p{Lu}{3}/u.test(s) && !/\p{Ll}/u.test(s);

export function buildItems(table: Table, { header, cols }: Layout, from = 0): LpuItem[] {
  const body = table.rows.slice(header + 1);
  const role = new Map(Object.entries(cols).filter(([, c]) => c >= 0).map(([r, c]) => [c, r as Role]));
  const at = (r: Cell[], k: Role) => (cols[k] < 0 ? EMPTY : (r[cols[k]] ?? EMPTY));
  const dots = { quantidade: dotDecimals(body.map((r) => at(r, 'quantidade'))), preco: dotDecimals([...body.map((r) => at(r, 'preco')), ...body.map((r) => at(r, 'total'))]) };
  const titles = header >= 0 ? table.rows[header].map((c) => norm(c.t)).join('|') : null;
  // células unidas no Excel: a designação pode estar numa coluna ao lado da do título
  const textCols: number[] = [];
  if (cols.texto >= 0) for (let c = cols.texto; c === cols.texto || (!role.has(c) && c < width(body)); c++) textCols.push(c);
  const last = Math.max(...Object.values(cols));
  const wide = textCols.filter((c) => c === cols.texto || c < last);
  const out: LpuItem[] = [];
  let n = from;
  const add = (o: Omit<LpuItem, 'id'>) => out.push({ id: `a${++n}`, ...o });
  // só o que vem logo a seguir completa o artigo de cima
  let joinable = false;
  for (const r of body) {
    const filled = r.some((c) => c.t);
    if (!filled || (titles && r.map((c) => norm(c.t)).join('|') === titles)) continue;
    let code = at(r, 'codigo').t;
    if (!code) code = r.slice(0, Math.max(0, cols.texto)).find((c, i) => !role.has(i) && isCode(c.t))?.t ?? '';
    const txt = wide.map((c) => text(r, c)).filter(Boolean).join(' ');
    const u = at(r, 'unidade').t;
    const unit = u.length <= 20 && !isNumeric(at(r, 'unidade')) ? u : '';
    const qty = parseNumber(at(r, 'quantidade'), dots.quantidade);
    const price = parseNumber(at(r, 'preco'), dots.preco);
    if (!unit && TOTAL.test(norm(txt || code))) {
      joinable = false;
      continue;
    }
    const prev = out.at(-1);
    if (unit || (price !== null && (txt || code))) {
      if (!code && !txt && joinable && prev?.kind === 'capitulo') Object.assign(prev, { kind: 'artigo', unit, qty, price });
      else if (code || txt) add({ kind: 'artigo', code, text: txt, unit, qty, price });
      joinable = false;
    } else if (txt || code) {
      if (!code && prev && joinable && !upper(txt)) prev.text = `${prev.text} ${txt}`.trim();
      else if (!code && prev?.kind === 'artigo' && /^\p{Ll}/u.test(txt)) prev.text = `${prev.text} ${txt}`;
      else {
        if (!txt && !isCode(code)) continue;
        add({ kind: 'capitulo', code, text: txt, unit: '', qty: null, price: null });
        joinable = !!code;
      }
    }
  }
  // um capítulo sem artigos por baixo é um título solto do documento (nome da obra, notas)
  return out.filter((it, i) => it.kind === 'artigo' || out.slice(i + 1).some((x) => x.kind === 'artigo'));
}

export const articles = (items: LpuItem[]) => items.filter((i) => i.kind === 'artigo');

export interface Parsed {
  layout: Layout;
  items: LpuItem[];
}
export function parseTable(t: Table): Parsed {
  const layout = detect(t);
  return { layout, items: buildItems(t, layout) };
}

/** A folha do livro que é a lista de preços: a que tem mais artigos completos. */
export function bestTable(all: Parsed[]): number {
  const points = all.map((p) => articles(p.items).reduce((s, i) => s + (i.unit ? 1 : 0) + (i.price !== null ? 2 : 0) + (i.text ? 1 : 0), 0));
  return points.indexOf(Math.max(...points));
}

/** O que convém rever antes de guardar. */
export function review(items: LpuItem[]): string[] {
  const a = articles(items);
  const out: string[] = [];
  const some = (l: LpuItem[], what: string) => l.length && out.push(`${l.length} artigo(s) ${what}: ${l.slice(0, 5).map((i) => i.code || i.text.slice(0, 25) || '?').join(', ')}${l.length > 5 ? '…' : ''}`);
  some(a.filter((i) => i.price === null), 'sem preço');
  some(a.filter((i) => !i.unit), 'sem unidade');
  some(a.filter((i) => !i.text), 'sem designação');
  const codes = new Map<string, LpuItem[]>();
  for (const i of a) if (i.code) codes.set(i.code, [...(codes.get(i.code) ?? []), i]);
  some([...codes.values()].filter((l) => l.length > 1).map((l) => l[0]), 'com o número repetido');
  return out;
}
