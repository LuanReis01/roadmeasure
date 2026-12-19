/**
 * O que representa uma medida linear da estrada: só medir (null), eixo, guias, ou as duas coisas.
 *
 * As guias pintam-se dos dois lados da mesma estrada, por isso contam × 2 (decisão do utilizador).
 * Guarda-se na coluna jsonb `route` (campo `posicao`), que a base central já aceita: sem migração.
 */
import type { MeasureKind } from '@roadmeasure/geo';
import type { ProdLine } from '../producao/model';
import type { Measurement } from './db';

export type LineRole = 'eixo' | 'guias' | 'ambos';
export const ROLE_LABEL: Record<LineRole, string> = { eixo: 'Eixo', guias: 'Guias', ambos: 'Eixo + guias' };
const FACTOR: Record<LineRole, number> = { eixo: 1, guias: 2, ambos: 3 };

export const canHaveRole = (kind: MeasureKind) => kind === 'linha' || kind === 'distancia' || kind === 'percurso';
export function roleOf(m: { kind: MeasureKind; route?: Measurement['route'] }): LineRole | null {
  const p = m.route?.posicao;
  return canHaveRole(m.kind) && (p === 'eixo' || p === 'guias' || p === 'ambos') ? p : null;
}
export const roleFactor = (r: LineRole | null) => (r ? FACTOR[r] : 1);
/** Junta (ou tira) a posição aos metadados que a medida já tem. */
export function withRole(route: Measurement['route'], role: LineRole | null, eixoM?: number): Measurement['route'] {
  const { posicao: _, eixoM: __, ...rest } = (route ?? {}) as { posicao?: LineRole; eixoM?: number };
  const next = { ...rest, ...(role ? { posicao: role } : {}), ...(role && eixoM !== undefined ? { eixoM } : {}) };
  return Object.keys(next).length ? (next as Measurement['route']) : null;
}
export const hasEixo = (r: LineRole | null) => r === 'eixo' || r === 'ambos';
export const hasGuias = (r: LineRole | null) => r === 'guias' || r === 'ambos';
/** Junta o que já se sabia com uma posição nova. */
export const unionRole = (a: LineRole | null, b: LineRole | null): LineRole | null => (!a || a === b ? b : !b ? a : 'ambos');
/** O que mostrar no mapa: a posição da medida mais a das marcações de pintura feitas com ela. */
export const drawnRole = (m: Parameters<typeof roleOf>[0], lines: Pick<ProdLine, 'position'>[]) => lines.reduce<LineRole | null>((r, l) => (l.position ? unionRole(r, l.position) : r), roleOf(m));
