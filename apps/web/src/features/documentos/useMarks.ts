/** Marcações do catálogo e as já medidas no projeto, por chave. */
import { useMemo } from 'react';
import { listCatalog } from '../producao/catalogRepo';
import type { CatalogItem } from '../producao/model';
import { useLive } from '../producao/ui';
import type { DatedLine } from './auto';
import { markOfLine, marksOf, type Mark } from './suggest';

const NONE: CatalogItem[] = [];
export function useMarks(lines: DatedLine[]): Mark[] {
  const catalog = useLive(listCatalog, []) ?? NONE;
  return useMemo(() => {
    const marks = marksOf(catalog);
    const known = new Set(marks.map((m) => m.key));
    // medidas que já não estão no catálogo, ou sem a variante escolhida
    for (const { line } of lines) {
      const m = markOfLine(line, catalog);
      if (!known.has(m.key)) marks.push(m);
      known.add(m.key);
    }
    return marks;
  }, [catalog, lines]);
}
