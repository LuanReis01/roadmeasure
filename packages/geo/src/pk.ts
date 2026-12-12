/**
 * Pontos quilométricos (PK). Internamente o PK é guardado em METROS (ex.: PK 100+250 = 100250).
 */
import { normalizeRoadRef } from './roads';

/** Formata metros como "100+250". */
export function formatPk(meters: number, decimals = 0): string {
  const neg = meters < 0;
  const abs = Math.abs(meters);
  const factor = 10 ** decimals;
  const rounded = Math.round(abs * factor) / factor;
  let km = Math.floor(rounded / 1000);
  let m = rounded - km * 1000;
  if (m >= 1000 - 0.5 / factor) {
    km += 1;
    m = 0;
  }
  const mStr = m.toFixed(decimals).padStart(decimals ? 4 + decimals : 3, '0');
  return `${neg ? '-' : ''}${km}+${mStr}`;
}

export type PkUnit = 'km' | 'm';

/**
 * Interpreta um valor de PK:
 *  "100+250" / "100 + 250,5" → 100250 / 100250.5 (sempre km+m)
 *  "100,25" / "100.25" → 100250 se unit = 'km'; 100.25 se unit = 'm'
 */
export function parsePkValue(input: string | number, unit: PkUnit = 'km'): number | null {
  if (typeof input === 'number') return Number.isFinite(input) ? (unit === 'km' ? input * 1000 : input) : null;
  const s = input.trim().replace(/^(pk|km)\s*/i, '');
  const plus = s.match(/^(-?)(\d+)\s*\+\s*(\d{1,3}(?:[.,]\d+)?)$/);
  if (plus) {
    const m = Number(plus[3].replace(',', '.'));
    if (m >= 1000) return null;
    const v = Number(plus[2]) * 1000 + m;
    return plus[1] ? -v : v;
  }
  if (!/^-?\d+(?:[.,]\d+)?$/.test(s)) return null;
  const v = Number(s.replace(',', '.'));
  return unit === 'km' ? Math.round(v * 1000 * 1000) / 1000 : v;
}

export interface PkQuery {
  road: string;
  pk: number;
}

/**
 * Pesquisa de PK: "A1 PK 100+250", "A1 100+250", "EN125 km 12,5", "a1 pk100".
 * Valores sem "+" são interpretados em km.
 */
export function parsePkQuery(input: string): PkQuery | null {
  const m = input.trim().match(/^(.+?)\s*(?:,|\s)\s*(?:pk|km)?\s*(-?\d+(?:\s*\+\s*\d{1,3}(?:[.,]\d+)?|[.,]\d+)?)$/i);
  if (!m) return null;
  const road = normalizeRoadRef(m[1]);
  if (!road) return null;
  const pk = parsePkValue(m[2].replace(/\s+/g, ''), 'km');
  return pk === null ? null : { road, pk };
}
