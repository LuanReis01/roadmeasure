/** Junta à folha do dia, sem mais passos, uma medida acabada de fazer no mapa. */
import type { Measurement } from '../measure/db';
import { measureDb } from '../measure/db';
import { hasEixo, hasGuias, type LineRole } from '../measure/lineRole';
import { userName } from '../pk/identity';
import { addAllToSheet } from './docRepo';
import { newLine, roundQty, type ProdLine } from './model';
import type { Choice } from './paintFlow';
import { measuredQty, placeText } from './paintTools';

/** Marcações a juntar; null = falta escolher um tipo. */
export function picksFor(role: LineRole | null, t: { eixo?: Choice['item']; guias?: Choice['item'] }): Choice[] | null {
  const out: Choice[] = [];
  for (const [on, position] of [[hasGuias(role), 'guias'], [hasEixo(role), 'eixo']] as const) {
    if (!on) continue;
    const item = t[position];
    if (!item) return null;
    out.push({ item, variant: '', position });
  }
  return out;
}

/** Entram todas as marcações ou nenhuma. O fator é o do catálogo deste momento. */
export async function autoAdd(m: Measurement, picks: Choice[]): Promise<{ docId: string; lines: ProdLine[] }> {
  const q = measuredQty(m);
  const qty = roundQty(q.value);
  if (!(qty > 0) || picks.some((p) => p.item.unit !== q.unit)) throw new Error('A medida não serve para esta marcação.');
  const lines: ProdLine[] = [];
  for (const p of picks) {
    const item = (await measureDb.paintCatalog.get(p.item.id)) ?? p.item;
    lines.push(newLine(item, { qty, variant: p.variant, position: p.position, zone: placeText(m), by: userName() || '—', measurementId: m.id }));
  }
  const { docId } = await addAllToSheet(m.projectId, lines);
  return { docId, lines };
}
