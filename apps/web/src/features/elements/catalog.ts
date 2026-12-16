/**
 * Catálogo de elementos (E9). Decisão D4: categorias GENÉRICAS até haver o catálogo oficial do
 * cliente. O técnico pode acrescentar tipos e categorias neste aparelho. Os elementos guardam o
 * texto da categoria e do tipo, por isso alterar o catálogo nunca muda os dados já recolhidos.
 */
export interface CatalogCategory {
  name: string;
  color: string;
  /** Geometria habitual (o técnico pode escolher a outra). */
  geomKind: 'ponto' | 'linha';
  types: string[];
}

export const DEFAULT_CATALOG: CatalogCategory[] = [
  { name: 'Sinalização vertical', color: '#ef4444', geomKind: 'ponto', types: ['Sinal de perigo', 'Sinal de regulamentação', 'Sinal de indicação', 'Painel / placa', 'Outro'] },
  { name: 'Marcas rodoviárias', color: '#f8fafc', geomKind: 'linha', types: ['Linha contínua', 'Linha descontínua', 'Linha mista', 'Passadeira', 'Seta / símbolo', 'Outro'] },
  { name: 'Equipamento de segurança', color: '#f59e0b', geomKind: 'linha', types: ['Guarda de segurança', 'Baliza / delineador', 'Atenuador de impacto', 'Outro'] },
  { name: 'Iluminação', color: '#facc15', geomKind: 'ponto', types: ['Candeeiro', 'Outro'] },
  { name: 'Drenagem', color: '#38bdf8', geomKind: 'ponto', types: ['Sumidouro', 'Valeta', 'Passagem hidráulica', 'Outro'] },
  { name: 'Outros', color: '#a78bfa', geomKind: 'ponto', types: ['Outro'] },
];

const KEY = 'roadmeasure.elementCatalog.v1';
const PALETTE = ['#22c55e', '#14b8a6', '#e879f9', '#fb7185', '#84cc16', '#60a5fa'];

/** Acrescentos deste aparelho: tipos novos por categoria e categorias novas. */
interface Additions {
  types: Record<string, string[]>;
  categories: { name: string; geomKind: 'ponto' | 'linha' }[];
}

function readAdditions(): Additions {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Additions>;
    return { types: a.types ?? {}, categories: a.categories ?? [] };
  } catch {
    return { types: {}, categories: [] };
  }
}

export function catalog(): CatalogCategory[] {
  const a = readAdditions();
  const base = DEFAULT_CATALOG.map((c) => ({ ...c, types: [...c.types] }));
  a.categories.forEach((c, i) => {
    if (!base.some((b) => b.name === c.name)) base.push({ name: c.name, geomKind: c.geomKind, color: PALETTE[i % PALETTE.length], types: [] });
  });
  for (const c of base) for (const t of a.types[c.name] ?? []) if (!c.types.includes(t)) c.types.splice(Math.max(0, c.types.length - (c.types.at(-1) === 'Outro' ? 1 : 0)), 0, t);
  return base;
}

const clean = (s: string, label: string) => {
  const t = s.trim().replace(/\s+/g, ' ');
  if (!t) throw new Error(`Indique ${label}.`);
  if (t.length > 120) throw new Error(`${label[0].toUpperCase() + label.slice(1)}: máximo 120 caracteres.`);
  return t;
};

export function addCategory(name: string, geomKind: 'ponto' | 'linha') {
  const n = clean(name, 'o nome da categoria');
  if (catalog().some((c) => c.name.toLowerCase() === n.toLowerCase())) throw new Error(`A categoria "${n}" já existe.`);
  const a = readAdditions();
  a.categories.push({ name: n, geomKind });
  localStorage.setItem(KEY, JSON.stringify(a));
}

export function addType(category: string, type: string) {
  const t = clean(type, 'o tipo');
  const c = catalog().find((x) => x.name === category);
  if (!c) throw new Error('Categoria desconhecida.');
  if (c.types.some((x) => x.toLowerCase() === t.toLowerCase())) return;
  const a = readAdditions();
  (a.types[category] ??= []).push(t);
  localStorage.setItem(KEY, JSON.stringify(a));
}

/** Cor da categoria (categorias desconhecidas — vindas de outro aparelho — ficam cinzentas). */
export function categoryColor(name: string): string {
  return catalog().find((c) => c.name === name)?.color ?? '#94a3b8';
}

export const STATE_LABEL = { bom: 'Bom', razoavel: 'Razoável', mau: 'Mau', 'em-falta': 'Em falta', 'a-verificar': 'A verificar' } as const;
export const STATE_COLOR = { bom: '#22c55e', razoavel: '#eab308', mau: '#f97316', 'em-falta': '#ef4444', 'a-verificar': '#94a3b8' } as const;
export const SENTIDO_LABEL = { crescente: 'Crescente', decrescente: 'Decrescente', ambos: 'Ambos' } as const;
