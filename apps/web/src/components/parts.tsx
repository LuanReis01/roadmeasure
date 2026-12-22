/** Listas longas por partes: desenhar milhares de linhas de uma vez deixa o telemóvel parado. */
import { useEffect, useState, type ReactNode } from 'react';

export const PART = 50;

/** Os primeiros `limit` de `all` e quantos ficam por mostrar. */
export function part<T>(all: T[], limit: number): { shown: T[]; left: number } {
  return all.length > limit ? { shown: all.slice(0, limit), left: all.length - limit } : { shown: all, left: 0 };
}

/** `reset`: quando muda (projeto, filtros…), a lista volta ao princípio. */
export function useParts<T>(all: T[], reset: string, step = PART): { shown: T[]; more: ReactNode } {
  const [limit, setLimit] = useState(step);
  useEffect(() => setLimit(step), [reset, step]);
  const { shown, left } = part(all, limit);
  return {
    shown,
    more: left > 0 && (
      <button className="mt-1 w-full rounded border border-slate-700 px-2 py-1.5 text-xs text-sky-300 hover:bg-slate-800 pointer-coarse:min-h-11" onClick={() => setLimit((l) => l + step)}>
        Mostrar mais {Math.min(step, left)} (faltam {left.toLocaleString('pt-PT')})
      </button>
    ),
  };
}
