/**
 * Leitura de um documento em tabela (Excel .xlsx, CSV ou PDF) → linhas e células, tudo no aparelho.
 * Não interpreta nada: quem decide o que é cada coluna é `lpuParse.ts`, e a pessoa confere antes de guardar.
 */
import { unzip } from '../pk/unzip';

/** `t`: o texto como se vê no documento; `n`: o valor exato, só nas células numéricas do Excel. */
export interface Cell {
  t: string;
  n: number | null;
}
export interface Table {
  name: string;
  rows: Cell[][];
}
export type Source = 'excel' | 'csv' | 'pdf';

export const MAX_FILE = 5_000_000;
export const ACCEPT = '.xlsx,.xlsm,.csv,.txt,.pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,application/pdf';
export const cell = (t: string, n: number | null = null): Cell => ({ t: t.replace(/\s+/g, ' ').trim(), n });
export const EMPTY: Cell = { t: '', n: null };
const MAX_ROWS = 20_000;
const MAX_COLS = 60;

// ───────────────────────────── Excel ─────────────────────────────

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = (s: string) =>
  s
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, h: string, d: string, n: string) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : (ENT[n] ?? all)))
    .replace(/_x000D_/gi, '');
const attr = (tag: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1];
/** Texto de <si>/<is>: junta os troços com formatação e ignora a leitura fonética. */
const richText = (xml: string) => unesc([...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
/** Alguns programas escrevem <x:row> em vez de <row>. */
const plain = (xml: string) => xml.replace(/<(\/?)[A-Za-z][\w.-]*:(?=[A-Za-z])/g, '<$1');

const colIndex = (ref: string) => {
  let n = 0;
  for (const c of ref) {
    const k = c.charCodeAt(0) - 64;
    if (k < 1 || k > 26) break;
    n = n * 26 + k;
  }
  return n - 1;
};

/** Casas decimais de um formato simples ("0.00" → 2): um artigo "1.10" guardado como número lê-se "1.10", não "1.1". */
function decimalsOf(code: string | undefined): number | null {
  const m = /^[#0,\s]*0(?:\.(0+))?(?:_[^;]|"[^"]*"|\s|€)*(?:;.*)?$/.exec(code ?? '');
  return m ? (m[1]?.length ?? 0) : null;
}
const BUILTIN: Record<string, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00' };

function styleDecimals(xml: string): (number | null)[] {
  const formats = new Map<string, string>();
  for (const m of xml.matchAll(/<numFmt\b([^>]*)>/g)) formats.set(attr(m[1], 'numFmtId') ?? '', unesc(attr(m[1], 'formatCode') ?? ''));
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? '';
  return [...xfs.matchAll(/<xf\b([^>]*)>/g)].map((m) => {
    const id = attr(m[1], 'numFmtId') ?? '0';
    return decimalsOf(formats.get(id) ?? BUILTIN[id]);
  });
}

export async function readXlsx(bytes: Uint8Array): Promise<Table[]> {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('Este ficheiro está no formato antigo do Excel (.xls) ou tem palavra-passe. Abra-o no Excel e guarde-o como “Livro do Excel (.xlsx)”, sem palavra-passe.');
  const zip = await unzip(bytes.slice().buffer);
  const dec = new TextDecoder();
  const xml = (path: string) => {
    const f = zip.get(path) ?? zip.get([...zip.keys()].find((k) => k.toLowerCase() === path.toLowerCase()) ?? '');
    return f ? plain(dec.decode(f)) : '';
  };
  const book = xml('xl/workbook.xml');
  if (!book) throw new Error('O ficheiro não é um livro do Excel (.xlsx).');
  const rels = new Map([...xml('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*)>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target') ?? '']));
  const strings = [...xml('xl/sharedStrings.xml').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => richText(m[1] ?? ''));
  const decimals = styleDecimals(xml('xl/styles.xml'));
  const out: Table[] = [];
  for (const m of book.matchAll(/<sheet\b([^>]*)>/g)) {
    if (/hidden/i.test(attr(m[1], 'state') ?? '')) continue;
    const target = rels.get(attr(m[1], 'r:id') ?? attr(m[1], 'id')) ?? '';
    const src = xml(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    if (!src) continue;
    out.push({ name: unesc(attr(m[1], 'name') ?? ''), rows: sheetRows(src, strings, decimals) });
  }
  return out;
}

function sheetRows(xml: string, strings: string[], decimals: (number | null)[]): Cell[][] {
  const rows: Cell[][] = [];
  let next = 0;
  for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const at = Number(attr(r[1], 'r') ?? next + 1) - 1;
    next = at + 1;
    if (at >= MAX_ROWS) break;
    const row: Cell[] = [];
    let col = -1;
    for (const c of (r[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1], 'r');
      col = ref ? colIndex(ref) : col + 1;
      if (col < 0 || col >= MAX_COLS || c[2] === undefined) continue;
      const type = attr(c[1], 't');
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(c[2])?.[1];
      if (type === 'inlineStr') row[col] = cell(richText(c[2]));
      else if (v === undefined || type === 'e') continue;
      else if (type === 's') row[col] = cell(strings[Number(v)] ?? '');
      else if (type === 'str') row[col] = cell(unesc(v));
      else if (type === 'b' || type === 'd') row[col] = cell(v);
      else {
        const n = Number(v);
        if (!Number.isFinite(n)) continue;
        const d = decimals[Number(attr(c[1], 's') ?? 0)];
        row[col] = cell(d != null && d > 0 ? n.toFixed(d) : String(Math.round(n * 1e10) / 1e10), n);
      }
    }
    rows[at] = Array.from(row, (x) => x ?? EMPTY);
  }
  return Array.from(rows, (x) => x ?? []);
}

// ───────────────────────────── CSV ─────────────────────────────

export function readCsv(bytes: Uint8Array): Table {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes); // o Excel em português guarda assim
  }
  text = text.replace(/^\uFEFF/, '');
  const head = text.split(/\r?\n/, 30).join('\n').replace(/"[^"]*"/g, '');
  const count = (c: string) => head.split(c).length;
  const sep = [';', '\t', ','].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cur = '';
  let quoted = false;
  const endCell = () => {
    row.push(cell(cur));
    cur = '';
  };
  for (let i = 0; i < text.length && rows.length < MAX_ROWS; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cur += c;
      else if (text[i + 1] === '"') cur += text[++i];
      else quoted = false;
    } else if (c === '"' && !cur.trim()) {
      quoted = true;
      cur = '';
    } else if (c === sep) endCell();
    else if (c === '\n') {
      endCell();
      rows.push(row);
      row = [];
    } else if (c !== '\r') cur += c;
  }
  if (cur || row.length) {
    endCell();
    rows.push(row);
  }
  return { name: '', rows };
}

// ───────────────────────────── qualquer dos três ─────────────────────────────

/** O conteúdo decide o tipo, não a extensão (há ficheiros com o nome trocado). */
export async function readTables(bytes: Uint8Array): Promise<{ source: Source; tables: Table[] }> {
  if (!bytes.length) throw new Error('O ficheiro está vazio.');
  if (bytes.length > MAX_FILE) throw new Error(`O ficheiro tem mais de ${MAX_FILE / 1e6} MB. Guarde só a lista de preços num ficheiro mais pequeno.`);
  const magic = String.fromCharCode(...bytes.slice(0, 1024));
  if (magic.includes('%PDF-')) {
    // o leitor de PDF é grande: só se carrega quando faz falta
    const { readPdf } = await import('./pdfText');
    return { source: 'pdf', tables: [await readPdf(bytes)] };
  }
  if (magic.startsWith('PK') || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) return { source: 'excel', tables: await readXlsx(bytes) };
  if (bytes.slice(0, 4096).includes(0)) throw new Error('Este tipo de ficheiro não é aceite. Use Excel (.xlsx), CSV ou PDF.');
  return { source: 'csv', tables: [readCsv(bytes)] };
}
