/**
 * Tipos de linha ao escolher, no Medir e em Pinturas: primeiro Guias, LBC e LBT, cada uma como categoria
 * própria (pedido do utilizador, 2026-12-21), depois as outras linhas do catálogo.
 */
import { LINE_FAMILIES, familyOf, type CatalogItem, type LineFamily } from './model';

export interface LineType {
  key: string;
  family: LineFamily | null;
  label: string;
  /** segunda linha do botão; vazia nos tipos que se escrevem por extenso */
  hint: string;
  items: CatalogItem[];
}

/** Designação sem a espessura e o traço/espaço, que se escolhem a seguir. */
const typeName = (name: string) => name.replace(/ \d.*$/, '');

export function typeKeyOf(c: CatalogItem): string {
  const f = familyOf(c);
  if (f) return `familia:${f}`;
  return c.type === 'spray' ? c.group : c.width === null ? c.name : typeName(c.name);
}

export function lineTypes(list: CatalogItem[]): { main: LineType[]; other: LineType[] } {
  const by = new Map<string, CatalogItem[]>();
  for (const c of list) {
    const k = typeKeyOf(c);
    by.set(k, [...(by.get(k) ?? []), c]);
  }
  const main = (Object.keys(LINE_FAMILIES) as LineFamily[]).flatMap((f): LineType[] => {
    const items = by.get(`familia:${f}`);
    return items ? [{ key: `familia:${f}`, family: f, ...LINE_FAMILIES[f], items }] : [];
  });
  const other = [...by]
    .filter(([k]) => !k.startsWith('familia:'))
    .map(([key, items]): LineType => ({ key, family: null, label: key, hint: items[0].type === 'spray' ? typeName(items[0].name) : '', items }));
  return { main, other };
}
