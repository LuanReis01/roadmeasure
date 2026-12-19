import { formatLength } from '@roadmeasure/geo';
import type { LineRole } from './lineRole';

/** "Guias: 2 × 500,00 m = 1 000,00 m" */
export function roleText(length: number, role: LineRole): string {
  const f = formatLength;
  if (role === 'guias') return `Guias: 2 × ${f(length)} = ${f(length * 2)}`;
  if (role === 'ambos') return `Eixo ${f(length)} + guias 2 × ${f(length)} = ${f(length * 3)}`;
  return `Eixo: ${f(length)}`;
}
