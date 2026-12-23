/** Unidades e números tal como aparecem nas listas de preços. */
import type { MarkUnit } from '../producao/model';
import type { Cell } from './table';

export const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const flat = (u: string) => norm(u.replace(/²/g, '2').replace(/³/g, '3')).replace(/[.\s()º°]/g, '');

const KNOWN: Record<MarkUnit, RegExp> = {
  ml: /^(m|ml|mt|mts|mlin|metros?|metros?lineare?s?|mlineare?s?)$/,
  'm²': /^(m2|mq|m\^2|metros?quadrados?|mts?2)$/,
  un: /^(un|und|uni|unid|unids|unidades?|u|uns|n|nr|pc|pcs|pecas?)$/,
};
const OTHER = /^(m3|vg|gl|glb|global|cj|conj|conjunto|h|hr|hora|horas|d|dia|dias|sem|semana|mes|meses|noite|noites|turno|km|kg|t|ton|l|lt|lts|litro|litros|par|pares|%|ha|dm3|cm|verba|eq|equipa)$/;

/** Unidade do artigo → a unidade em que o mapa mede; null = quantidade só à mão (vg, h, dia, kg…). */
export function unitKind(u: string): MarkUnit | null {
  const f = flat(u);
  return (Object.keys(KNOWN) as MarkUnit[]).find((k) => KNOWN[k].test(f)) ?? null;
}
/** Texto que é uma unidade conhecida (para descobrir a coluna das unidades). */
export const isUnit = (u: string) => !!u && u.length <= 18 && (unitKind(u) !== null || OTHER.test(flat(u)));

const bare = (s: string) => s.replace(/€|eur(os?)?\b/gi, '').replace(/[\s\u00a0']/g, '');
export const isNumeric = (c: Cell) => c.n !== null || /^-?\d[\d.,]*$/.test(bare(c.t));

/** Nesta coluna, o ponto separa os decimais? ("12.50" e nunca "1.234,56") */
export function dotDecimals(cells: Cell[]): boolean {
  const t = cells.filter((c) => c.n === null).map((c) => bare(c.t));
  if (t.some((x) => /,\d{1,2}$/.test(x) || /\.\d{3},/.test(x))) return false;
  return t.some((x) => /^\d+\.(\d{1,2}|\d{4,})$/.test(x) || /,\d{3}\./.test(x) || /^0\.\d+$/.test(x));
}

/** "1.234,56 €", "0,45", "12.50" → número; null se não for um número positivo. */
export function parseNumber(c: Cell | undefined, dot = false): number | null {
  if (!c) return null;
  if (c.n !== null) return c.n > 0 ? Math.round(c.n * 1e6) / 1e6 : null;
  let t = bare(c.t);
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const comma = t.lastIndexOf(',');
  const point = t.lastIndexOf('.');
  if (comma >= 0 && point >= 0) t = comma > point ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (comma >= 0) t = dot && /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  else if (point >= 0 && !dot && /^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ''); // 1.234 = mil duzentos e trinta e quatro
  const v = Number(t);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 1e6) / 1e6 : null;
}
