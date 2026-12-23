/**
 * Palavras soltas de um PDF (com a posição) → linhas e colunas. As colunas vêm dos espaços em branco
 * que atravessam as linhas dos artigos; uma designação partida em várias linhas volta a ser uma só, pela
 * moldura da tabela ou, se não a houver, pelo espaço entre as linhas.
 * É uma reconstrução: por isso a pessoa confere sempre antes de guardar.
 */
import { headerRole } from './lpuParse';
import { cell, EMPTY, type Cell } from './table';
import { isNumeric, isUnit, norm } from './units';

/** Posição a contar do canto superior esquerdo da página; `y` é a linha de base. */
export interface Word {
  x: number;
  y: number;
  w: number;
  h: number;
  s: string;
}
/** Traço horizontal da moldura da tabela. */
export interface Rule {
  y: number;
  a: number;
  b: number;
}
export interface Page {
  words: Word[];
  rules?: Rule[];
}
interface Chunk {
  a: number;
  b: number;
  s: string;
}
interface Line {
  page: number;
  y: number;
  h: number;
  chunks: Chunk[];
}

const median = (l: number[]) => (l.length ? [...l].sort((a, b) => a - b)[l.length >> 1] : 0);
const isCode = (s: string) => /^([A-Z]{0,3}[.\-]?)?\d+([.\-]\d+)*[.)]?[a-z]?\)?$/i.test(s) || /^([IVX]+|[A-Z])[.)]?$/.test(s);
const upper = (s: string) => /\p{Lu}{3}/u.test(s) && !/\p{Ll}/u.test(s);
const lineText = (l: Line) => l.chunks.map((c) => c.s).join(' ');

function linesOf(words: Word[], page: number): Line[] {
  const out: Line[] = [];
  const tol = Math.max(1.5, median(words.map((w) => w.h)) * 0.4);
  for (const w of [...words].sort((p, q) => p.y - q.y || p.x - q.x)) {
    let line = out.at(-1);
    if (!line || w.y - line.y > tol) out.push((line = { page, y: w.y, h: w.h, chunks: [] }));
    line.h = Math.max(line.h, w.h);
    line.chunks.push({ a: w.x, b: w.x + w.w, s: w.s });
  }
  for (const l of out) {
    const joined: Chunk[] = [];
    for (const c of l.chunks.sort((p, q) => p.a - q.a)) {
      const last = joined.at(-1);
      const gap = last ? c.a - last.b : Infinity;
      if (last && gap <= l.h * 0.6) {
        last.s += (gap > l.h * 0.12 && !/\s$/.test(last.s) ? ' ' : '') + c.s;
        last.b = Math.max(last.b, c.b);
      } else joined.push({ ...c });
    }
    l.chunks = joined.map((c) => ({ ...c, s: c.s.replace(/\s+/g, ' ').trim() })).filter((c) => c.s);
  }
  return out.filter((l) => l.chunks.length);
}

const isAnchor = (l: Line) => l.chunks.length >= 3 && (l.chunks.slice(1).some((c) => isUnit(c.s)) || l.chunks.slice(1).filter((c) => isNumeric(cell(c.s))).length >= 2);
const isHeader = (l: Line) => new Set(l.chunks.map((c) => headerRole(c.s)).filter(Boolean)).size >= 3;

/** Faixas verticais ocupadas pelos artigos, separadas por espaço em branco em todas as linhas. */
function columnsOf(lines: Line[]): [number, number][] {
  const anchors = lines.filter(isAnchor);
  if (!anchors.length) return [];
  const h = median(anchors.map((l) => l.h));
  const minGap = anchors.length < 4 ? h * 0.7 : Math.max(1.5, h * 0.2);
  const spans = anchors.flatMap((l) => l.chunks.map((c): [number, number] => [c.a, c.b])).sort((p, q) => p[0] - q[0]);
  const cols: [number, number][] = [];
  for (const [a, b] of spans) {
    const last = cols.at(-1);
    if (last && a - last[1] < minGap) last[1] = Math.max(last[1], b);
    else cols.push([a, b]);
  }
  // colunas que os artigos têm vazias (ex.: preços por preencher) só se veem no cabeçalho
  for (const c of lines.find(isHeader)?.chunks ?? []) if (headerRole(c.s) && !cols.some(([a, b]) => c.a < b && c.b > a)) cols.push([c.a, c.b]);
  return cols.sort((p, q) => p[0] - q[0]);
}

function toRow(l: Line, cols: [number, number][]): string[] {
  const row = cols.map(() => '');
  for (const c of l.chunks) {
    let best = 0;
    let score = -Infinity;
    cols.forEach(([a, b], i) => {
      const s = Math.min(b, c.b) - Math.max(a, c.a); // sobreposição; negativa = distância
      if (s > score) [best, score] = [i, s];
    });
    row[best] = row[best] ? `${row[best]} ${c.s}` : c.s;
  }
  return row;
}

/** Alturas em que a moldura separa duas linhas da tabela (traços que atravessam a coluna da designação). */
function separators(rules: Rule[], [a, b]: [number, number]): number[] {
  const out: { y: number; w: number }[] = [];
  for (const r of [...rules].sort((p, q) => p.y - q.y)) {
    const w = Math.min(b, r.b) - Math.max(a, r.a);
    if (w <= 0) continue;
    const last = out.at(-1);
    if (last && r.y - last.y < 2) last.w = Math.max(last.w, w);
    else out.push({ y: r.y, w });
  }
  return out.filter((s) => s.w >= (b - a) * 0.6).map((s) => s.y);
}

const join = (a: string, b: string) => (!a ? b : !b ? a : /\p{L}-$/u.test(a) ? a + b : `${a} ${b}`);

export function pdfRows(pages: Page[]): Cell[][] {
  const byPage = pages.map((p, i) => linesOf(p.words, i));
  // cabeçalhos e rodapés repetidos em todas as páginas
  const seen = new Map<string, Set<number>>();
  const keyOf = (l: Line) => `${Math.round(l.y / 4)}|${norm(lineText(l)).replace(/\d+/g, '#')}`;
  for (const l of byPage.flat()) seen.set(keyOf(l), (seen.get(keyOf(l)) ?? new Set()).add(l.page));
  const repeated = (l: Line) => !isAnchor(l) && (seen.get(keyOf(l))?.size ?? 0) >= Math.max(2, pages.length * 0.5);
  // o cabeçalho da tabela fica uma vez, com tudo o que está à sua altura ("Preço" por cima de "unitário")
  const title = byPage.flat().find(isHeader);
  const lines = byPage.flat().filter((l) => !repeated(l) || (!!title && l.page === title.page && Math.abs(l.y - title.y) <= title.h * 1.5));
  const cols = columnsOf(lines);
  if (cols.length < 3) return lines.map((l) => l.chunks.map((c) => cell(c.s)));

  let rows = lines.map((l) => ({ l, row: toRow(l, cols), closed: false }));
  const letters = cols.map((_, i) => rows.reduce((n, r) => n + r.row[i].replace(/[^\p{L}]/gu, '').length, 0));
  const text = letters.indexOf(Math.max(...letters));
  // com moldura não há dúvida: o que está entre dois traços é a mesma linha da tabela
  const bands = pages.map((p) => separators(p.rules ?? [], cols[text]));
  const bandOf = (l: Line) => bands[l.page].filter((y) => y < l.y - l.h * 0.25).length;
  const merged: typeof rows = [];
  for (let i = 0; i < rows.length; ) {
    const { l } = rows[i];
    const band = bandOf(l);
    let j = i + 1;
    while (j < rows.length && rows[j].l.page === l.page && bandOf(rows[j].l) === band) j++;
    const group = rows.slice(i, j);
    const inside = band > 0 && band < bands[l.page].length;
    if (inside && group.filter((r) => isCode(r.row[0])).length <= 1 && group.filter((r) => r.row.some(isUnit)).length <= 1) {
      merged.push({ l: group.find((r) => isHeader(r.l))?.l ?? l, row: cols.map((_, c) => group.reduce((s, r) => join(s, r.row[c]), '')), closed: true });
    } else merged.push(...group);
    i = j;
  }
  // sem moldura: um valor partido ("4.750,00" e, por baixo, "€") volta à linha do seu artigo
  const currency = (s: string) => /^(€|eur)$/i.test(s);
  rows = merged.filter((r, i) => {
    if (r.closed || isAnchor(r.l) || isCode(r.row[0]) || r.row.some(isUnit)) return true;
    const far = (k: number) => Math.abs(merged[k].l.y - r.l.y);
    const to = [i - 2, i - 1, i + 1, i + 2].filter((k) => merged[k] && !merged[k].closed && isAnchor(merged[k].l) && merged[k].l.page === r.l.page && far(k) <= r.l.h * 1.2).sort((p, q) => far(p) - far(q))[0];
    if (to === undefined) return true;
    const own = merged[to].row;
    r.row.forEach((c, k) => {
      // só o que falta ao artigo: um "Total" por baixo não se mistura com ele
      if (!c || k === text || k === 0 || !(!own[k] || currency(c) || currency(own[k]))) return;
      own[k] = to > i ? join(c, own[k]) : join(own[k], c);
      r.row[k] = '';
    });
    return r.row.some(Boolean);
  });
  const start = rows.findIndex((r) => isHeader(r.l)) + 1;
  const alone = (r: (typeof rows)[number]) => !r.closed && r.row.every((c, i) => i === text || !c);
  const head = (r: (typeof rows)[number]) => !alone(r) && (isAnchor(r.l) || isCode(r.row[0]) || r.row.some((c, i) => i !== text && isNumeric(cell(c))));

  // linhas só com designação: de quem são, do artigo de cima ou do de baixo?
  type Run = { from: number; to: number; prev: number; next: number };
  const runs: Run[] = [];
  for (let i = start; i < rows.length; i++) {
    if (!alone(rows[i]) || upper(rows[i].row[text])) continue;
    let j = i;
    while (j + 1 < rows.length && alone(rows[j + 1]) && !upper(rows[j + 1].row[text]) && rows[j + 1].l.page === rows[i].l.page) j++;
    runs.push({ from: i, to: j, prev: i > start && !rows[i - 1].closed && head(rows[i - 1]) ? i - 1 : -1, next: j + 1 < rows.length && !rows[j + 1].closed && head(rows[j + 1]) && rows[j + 1].l.page === rows[j].l.page ? j + 1 : -1 });
    i = j;
  }
  const gap = (a: number, b: number) => (rows[a].l.page === rows[b].l.page ? rows[b].l.y - rows[a].l.y : 0);
  /** Onde se vê a separação entre os dois artigos; null = as linhas estão todas à mesma distância. */
  const cut = (r: Run): number | null => {
    const g: number[] = [];
    for (let k = r.prev; k < r.next; k++) g.push(gap(k, k + 1));
    const max = Math.max(...g);
    const rest = g.filter((x) => x !== max);
    return rest.length && max >= Math.min(...rest) * 1.18 ? r.prev + g.indexOf(max) + 1 : null; // primeira linha que já é do de baixo
  };
  let above = 0;
  let below = 0;
  for (const r of runs) {
    if (r.prev < 0 || r.next < 0) continue;
    const c = cut(r);
    if (c === null) continue;
    below += c - r.from;
    above += r.to + 1 - c;
  }
  const owner = new Map<number, number>();
  for (const r of runs) {
    const h = median([rows[r.from].l.h]);
    let split: number;
    if (r.prev >= 0 && r.next >= 0) {
      const n = r.to - r.from + 1;
      split = cut(r) ?? (above > 0 && below > 0 && Math.abs(above - below) <= Math.max(above, below) * 0.5 ? r.from + Math.floor(n / 2) : above > below ? r.from : r.to + 1);
    } else split = r.prev >= 0 ? r.to + 1 : r.from;
    // uma linha afastada (rodapé, nota, título) não pertence a ninguém
    for (let k = r.from; k < split && r.prev >= 0 && gap(k - 1, k) <= h * 2.2; k++) owner.set(k, r.prev);
    for (let k = r.to; k >= split && r.next >= 0 && gap(k, k + 1) <= h * 2.2; k--) owner.set(k, r.next);
  }
  const out: Cell[][] = [];
  for (let i = 0; i < rows.length; i++) {
    if (owner.has(i)) continue;
    const row = [...rows[i].row];
    let t = '';
    for (let k = i - 1; owner.get(k) === i; k--) t = join(rows[k].row[text], t);
    t = join(t, row[text]);
    for (let k = i + 1; owner.get(k) === i; k++) t = join(t, rows[k].row[text]);
    row[text] = t;
    out.push(row.map((c) => (c ? cell(c) : EMPTY)));
  }
  return out;
}
