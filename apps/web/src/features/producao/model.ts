/**
 * Produção de sinalização horizontal (Fase 2): tipos e regras puras.
 *
 * Um "registo" é uma folha de medições ou um diário de produção; os dois têm a mesma estrutura de
 * linhas. Cada linha pertence a UM registo (id único) e guarda uma cópia do elemento do catálogo
 * (código, fator, unidade, versão e imagem) no momento em que foi criada. Associar uma folha a um
 * diário é uma ligação: nunca copia linhas, por isso a produção não é contada duas vezes.
 */
export type MarkType = 'spray' | 'manual';
export type MarkUnit = 'ml' | 'm²' | 'un';
export const UNITS: MarkUnit[] = ['ml', 'm²', 'un'];
export const TYPE_LABEL: Record<MarkType, string> = { spray: 'Spray', manual: 'Manual' };

export interface CatalogImage {
  /** '' quando o elemento tem uma só imagem; senão a variante (ex.: "Idosos") */
  label: string;
  /** SHA-256 do ficheiro; null = imagem pendente */
  hash: string | null;
}

export interface CatalogItem {
  id: string;
  version: number;
  type: MarkType;
  /** código RST; vazio quando não foi indicado */
  code: string;
  group: string;
  name: string;
  width: number | null;
  ratio: string;
  /** null = fator por confirmar: a linha pode ser registada, mas não submetida */
  factor: number | null;
  unit: MarkUnit;
  source: string;
  active: boolean;
  images: CatalogImage[];
  order?: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ProdLine {
  id: string;
  elementId: string;
  catalogVersion: number;
  type: MarkType;
  code: string;
  group: string;
  name: string;
  variant: string;
  factor: number | null;
  unit: MarkUnit;
  imageHash: string | null;
  qty: number;
  zone: string;
  notes: string;
  at: string;
  by: string;
  /** largura e traço/espaço, tal como estavam no catálogo (ausente em medições antigas) */
  config?: string;
  /** medida feita no mapa que deu esta quantidade; ausente = quantidade escrita à mão */
  measurementId?: string;
  /** só em linhas (ml): nas guias, `qty` JÁ é o dobro do comprimento medido; ausente = não indicado (conta uma vez) */
  position?: LinePosition;
  /** esta medição é só parte da medida do mapa (um tipo de eixo num percurso): comprimento total dessa medida */
  partOf?: number;
  /** passadeiras e barras de paragem: quantas, comprimento e largura (m); `qty` é o produto, em m² */
  bars?: Bars;
}

export interface Bars {
  n: number;
  length: number;
  width: number;
}
/** Largura habitual das passadeiras e das barras de paragem (decisão do utilizador, 2026-12-20). */
export const BAR_WIDTH = 0.5;
/** Medem-se por quantidade × comprimento × largura, sem contornar no mapa. */
export const hasBars = (c: Pick<CatalogItem, 'unit' | 'group'>) => c.unit === 'm²' && /^(passadeiras|paragem)$/i.test(c.group.trim());
export const barsQty = (b: Bars) => clean(b.n * b.length * b.width);
/** "6 × 4,00 m × 0,50 m" */
export const barsText = (b: Bars) => `${fmt(b.n, 0)} × ${fmt(b.length)} m × ${fmt(b.width)} m`;
/** Ficou sem uso antes de ser medida (migração 0020): as passadeiras medem-se por quantidade × comprimento. */
const RETIRED = new Set(['man-passadeiras-barra']);
/** Pode escolher-se para medir. */
export const choosable = (c: Pick<CatalogItem, 'id' | 'active'>) => c.active && !RETIRED.has(c.id);

/** Onde a linha foi pintada. Decisão do utilizador (2026-12-19): as guias contam sempre a dobrar. */
export type LinePosition = 'eixo' | 'guias';
export const POSITION_LABEL: Record<LinePosition, string> = { eixo: 'Eixo', guias: 'Guias' };
/** Quantas vezes se conta o comprimento medido. */
export const passes = (p: LinePosition | undefined) => (p === 'guias' ? 2 : 1);
export const hasPosition = (c: Pick<CatalogItem, 'unit'>) => c.unit === 'ml';
/** "Guia contínua" e "Guia dentada" só podem ser guias (a M18, linhas de guia em cruzamentos, não é deste tipo). */
export const fixedPosition = (c: Pick<CatalogItem, 'unit' | 'name'>): LinePosition | undefined => (hasPosition(c) && /^guia\b/i.test(c.name.trim()) ? 'guias' : undefined);

/**
 * Guias, LBC e LBT são categorias independentes (pedido do utilizador, 2026-12-21). As guias são sempre
 * contínuas e não são linhas brancas contínuas, mesmo com as mesmas espessuras.
 */
export type LineFamily = 'guias' | 'lbc' | 'lbt';
export const LINE_FAMILIES: Record<LineFamily, { label: string; hint: string }> = {
  guias: { label: 'Guias', hint: 'Sempre contínuas' },
  lbc: { label: 'LBC', hint: 'Linha branca contínua' },
  lbt: { label: 'LBT', hint: 'Linha branca tracejada' },
};
export function familyOf(c: Pick<CatalogItem, 'unit' | 'name'>): LineFamily | null {
  if (c.unit !== 'ml') return null;
  const n = c.name.trim();
  return /^guia contínua\b/i.test(n) ? 'guias' : /^linha branca contínua\b/i.test(n) ? 'lbc' : /^linha branca tracejada\b/i.test(n) ? 'lbt' : null;
}
/** Posição de uma linha nova: as "Guia…" só nas guias (× 2); as outras linhas não são guias e contam uma vez. */
export const positionFor = (c: Pick<CatalogItem, 'unit' | 'name'>): LinePosition | undefined => (hasPosition(c) ? (fixedPosition(c) ?? 'eixo') : undefined);
/**
 * A linha lembrada para uma posição (último tipo usado), se ainda servir. Antes podia escolher-se LBC para as
 * guias: passa para a guia da mesma espessura.
 */
export function lineFor(all: CatalogItem[], id: string | undefined, p: LinePosition): CatalogItem | undefined {
  const c = all.find((x) => x.id === id && x.active && x.unit === 'ml');
  if (!c) return undefined;
  if (positionFor(c) === p) return c;
  return p === 'guias' && familyOf(c) === 'lbc' ? all.find((x) => x.active && familyOf(x) === 'guias' && x.width === c.width) : undefined;
}
/** Comprimento medido, antes de contar as duas guias. */
export const measuredOf = (l: Pick<ProdLine, 'qty' | 'position'>) => clean(l.qty / passes(l.position));
/** "2 × 500 ml" nas guias; "6 × 4,00 m × 0,50 m" nas passadeiras; "500 ml" no resto. */
export const qtyText = (l: Pick<ProdLine, 'qty' | 'position' | 'unit' | 'bars'>) =>
  l.bars ? barsText(l.bars) : `${l.position === 'guias' ? '2 × ' : ''}${fmt(measuredOf(l), 0)} ${l.unit}`;
/** A conta por extenso, com o fator; nas passadeiras o fator é 1 e não se mostra. */
export const calcText = (l: Pick<ProdLine, 'qty' | 'position' | 'unit' | 'bars' | 'factor'>) => (l.bars && l.factor === 1 ? qtyText(l) : `${qtyText(l)} × ${fmtFactor(l.factor)}`);

/** Categorias da opção Medir, pela ordem em que aparecem. */
export const CATEGORIES = {
  linhas: 'Linhas longitudinais',
  transversais: 'Marcas transversais',
  simbolos: 'Símbolos',
  setas: 'Setas',
  inscricoes: 'Inscrições',
  outras: 'Outras marcações',
} as const;
export type Category = keyof typeof CATEGORIES;

/** Categoria de um elemento do catálogo, pelo grupo e pela designação da tabela da empresa. */
export function categoryOf(c: Pick<CatalogItem, 'type' | 'unit' | 'group' | 'name'>): Category {
  if (c.type === 'spray' || c.unit === 'ml' || /^linha contínua/i.test(c.name)) return 'linhas';
  if (/^(paragem|cedência|passadeiras|ciclistas|bandas)/i.test(c.group) || /^marcas transversais/i.test(c.name)) return 'transversais';
  if (/^setas/i.test(c.group)) return 'setas';
  if (/^(símbolos|triângulos)/i.test(c.group)) return 'simbolos';
  if (/inscriç|numeração|^stop/i.test(`${c.group} ${c.name}`) || /^stop/i.test(c.name)) return 'inscricoes';
  return 'outras';
}

/** "0,10 m · traço/espaço 2/5"; vazio quando a tabela não separa estes dados da designação. */
export const configOf = (c: Pick<CatalogItem, 'width' | 'ratio'>) =>
  [c.width === null ? '' : `${c.width.toFixed(2).replace('.', ',')} m`, c.ratio && `traço/espaço ${c.ratio}`].filter(Boolean).join(' · ');

/** Quantidade medida no mapa, ao centímetro: é a que se mostra e a que entra na conta. */
export const roundQty = (v: number) => Math.round(v * 100) / 100;

/**
 * As linhas não precisam de imagem (decisão do utilizador, 2026-12-18): o que se mede em metros
 * lineares ou se chama "Linha…". Se alguma já tiver um desenho, continua a ser mostrado.
 */
export const needsImage = (x: { unit: MarkUnit; name: string }) => x.unit !== 'ml' && !/^linhas?\b/i.test(x.name.trim());

export interface ProdPhoto {
  id: string;
  /** SHA-256 do original: prova de qual era a fotografia quando o registo foi aprovado */
  sha256: string;
  lineId: string | null;
  caption: string;
  by: string;
  at: string;
}

export type DocKind = 'folha' | 'diario';
export const KIND_LABEL: Record<DocKind, string> = { folha: 'Folha de Medição', diario: 'Registo Diário de Produção' };

export type DocStatus = 'rascunho' | 'submetido' | 'em-validacao' | 'devolvido' | 'validado' | 'aprovado' | 'rejeitado' | 'cancelado';
export const STATUS_LABEL: Record<DocStatus, string> = {
  rascunho: 'Rascunho',
  submetido: 'Submetido',
  'em-validacao': 'Em validação',
  devolvido: 'Devolvido para correção',
  validado: 'Validado',
  aprovado: 'Aprovado',
  rejeitado: 'Rejeitado',
  cancelado: 'Cancelado',
};
export const STATUSES = Object.keys(STATUS_LABEL) as DocStatus[];

/** Funções por empreitada (independentes do papel dono/editor/leitor, que dá o acesso aos dados). */
export type ProdFunc = 'operador' | 'chefe_equipa' | 'encarregado' | 'administrativo' | 'responsavel_obra' | 'direcao_producao' | 'fiscalizacao';
export const FUNC_LABEL: Record<ProdFunc, string> = {
  operador: 'Operador',
  chefe_equipa: 'Chefe de equipa',
  encarregado: 'Encarregado',
  administrativo: 'Administrativo',
  responsavel_obra: 'Responsável de obra',
  direcao_producao: 'Direção de produção',
  fiscalizacao: 'Fiscalização',
};
export const FUNCS = Object.keys(FUNC_LABEL) as ProdFunc[];

/** Passos de validação possíveis, pela ordem em que se fazem; cada empreitada escolhe os seus. */
export const STEPS = ['encarregado', 'responsavel_obra', 'direcao_producao', 'fiscalizacao'] as const satisfies readonly ProdFunc[];
export type Step = (typeof STEPS)[number];
export const STEP_LABEL: Record<Step, string> = {
  encarregado: 'Validação do encarregado / responsável de equipa',
  responsavel_obra: 'Validação técnica do responsável de obra',
  direcao_producao: 'Aprovação da direção de produção',
  fiscalizacao: 'Fiscalização',
};
export const DEFAULT_WORKFLOW: Step[] = ['encarregado', 'responsavel_obra', 'direcao_producao'];

export interface CrewRow { id: string; nome: string; funcao: string; entrada: string; saida: string; pausaMin: number; obs?: string }
export type EquipKind = 'viatura' | 'pintura' | 'maquina' | 'ferramenta';
export const EQUIP_LABEL: Record<EquipKind, string> = { viatura: 'Viatura', pintura: 'Equipamento de pintura', maquina: 'Máquina', ferramenta: 'Ferramenta' };
export interface EquipRow { id: string; tipo: EquipKind; nome: string; horas: number | null; avaria: string; obs?: string }
export interface MaterialRow { id: string; tipo: string; cor: string; lote: string; qtd: number | null; unidade: string; obs: string }

/** Secções de texto do diário: a interface, o PDF e o Excel leem daqui. */
export const TEXT_SECTIONS = {
  qualidade: {
    title: 'Qualidade',
    fields: [['verificacoes', 'Verificações realizadas'], ['superficie', 'Estado da superfície'], ['meteorologia', 'Condições meteorológicas'], ['conformidade', 'Conformidade dos trabalhos'], ['naoConformidades', 'Não conformidades'], ['acoes', 'Ações corretivas']],
  },
  seguranca: {
    title: 'Segurança',
    fields: [['condicoes', 'Condições de segurança'], ['sinalizacao', 'Sinalização temporária'], ['epi', 'Equipamentos de proteção individual'], ['ocorrencias', 'Ocorrências'], ['acidentes', 'Acidentes ou incidentes'], ['observacoes', 'Observações']],
  },
  alteracoes: {
    title: 'Observações e alterações',
    fields: [['naoExecutados', 'Trabalhos não executados'], ['interrompidos', 'Trabalhos interrompidos'], ['planeamento', 'Alterações ao planeamento'], ['condicionantes', 'Condicionantes'], ['ocorrencias', 'Ocorrências'], ['adicionais', 'Trabalhos adicionais']],
  },
} as const satisfies Record<string, { title: string; fields: readonly (readonly [string, string])[] }>;
export type TextSection = keyof typeof TEXT_SECTIONS;
/** Respostas rápidas para a conformidade (o campo aceita qualquer texto). */
export const CONFORMITY = ['Conforme', 'Não conforme', 'Por verificar'] as const;

export type PaintKind = MarkType | 'ambos';
export const PAINT_KIND_LABEL: Record<PaintKind, string> = { ...TYPE_LABEL, ambos: 'Spray e Manual' };
/** Tipo de pintura do dia: o indicado ou, se não houver, o das medições. */
export function paintKind(d: Pick<DocData, 'tipoPintura'>, lines: ProdLine[]): PaintKind | null {
  if (d.tipoPintura) return d.tipoPintura;
  const t = new Set(lines.map((l) => l.type));
  return t.size === 2 ? 'ambos' : ([...t][0] ?? null);
}

/** Conteúdo editável de um registo: é isto que se envia e que fica em cada revisão. */
export interface DocData {
  number: string;
  date: string;
  cliente: string;
  local: string;
  centroCusto: string;
  chefe: string;
  responsavel: string;
  notes: string;
  lines: ProdLine[];
  photos: ProdPhoto[];
  /** só no diário: o que se pintou; ausente = deduz-se das medições */
  tipoPintura?: PaintKind;
  /** só no diário: folhas associadas */
  folhas: string[];
  equipa: CrewRow[];
  meios: EquipRow[];
  materiais: MaterialRow[];
  textos: Partial<Record<TextSection, Record<string, string>>>;
}

export interface DocEvent {
  id: string;
  at: string;
  action: string;
  from: DocStatus | null;
  to: DocStatus;
  userId: string;
  user: string;
  func: string;
  notes: string;
  reason: string;
  version: number;
}
export const ACTION_LABEL: Record<string, string> = {
  criar: 'Criado',
  submeter: 'Submetido',
  validar: 'Validado',
  aprovar: 'Aprovado',
  devolver: 'Devolvido para correção',
  rejeitar: 'Rejeitado',
  cancelar: 'Cancelado',
  revisao: 'Aberta uma revisão',
  corrigir: 'Corrigido durante a validação',
};

// ───────────────────────────── cálculo ─────────────────────────────

/** Tira o ruído da vírgula flutuante (3 × 0,384 = 1,152) sem arredondar o resultado. */
const clean = (v: number) => Math.round(v * 1e6) / 1e6;

/** Área efetiva = fator configurado × quantidade. Sem fator confirmado não há área. */
export function lineArea(l: Pick<ProdLine, 'factor' | 'qty'>): number | null {
  if (l.factor === null || !Number.isFinite(l.factor) || !Number.isFinite(l.qty)) return null;
  return clean(l.factor * l.qty);
}

/** "12,5", "1 234,5" ou "1.234,5" → número; null se não for uma quantidade positiva. */
export function parseQty(s: string): number | null {
  let t = s.trim().replace(/\s/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const v = Number(t);
  return v > 0 && v <= 1e7 ? clean(v) : null;
}

export const fmt = (v: number | null, min = 2, max = 3) =>
  v === null ? '—' : v.toLocaleString('pt-PT', { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: true });
export const fmtFactor = (v: number | null) => (v === null ? 'por confirmar' : v.toLocaleString('pt-PT', { minimumFractionDigits: 3, maximumFractionDigits: 6 }));
export const fmtDay = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d || '—');

export interface Totals {
  spray: number;
  manual: number;
  total: number;
  /** linhas sem fator confirmado (não entram nas somas) */
  pending: number;
  lines: number;
}

/** Soma de áreas efetivas. Uma linha (id) só conta uma vez. */
export function totals(lines: ProdLine[]): Totals {
  const t: Totals = { spray: 0, manual: 0, total: 0, pending: 0, lines: 0 };
  for (const l of uniqueLines(lines)) {
    t.lines++;
    const a = lineArea(l);
    if (a === null) t.pending++;
    else t[l.type] += a;
  }
  t.spray = clean(t.spray);
  t.manual = clean(t.manual);
  t.total = clean(t.spray + t.manual);
  return t;
}

export function uniqueLines(lines: ProdLine[]): ProdLine[] {
  const seen = new Set<string>();
  return lines.filter((l) => !seen.has(l.id) && !!seen.add(l.id));
}

/** Linhas agrupadas pela ordem em que cada grupo aparece. */
export function byGroup(lines: ProdLine[]): { group: string; lines: ProdLine[]; area: number; pending: number }[] {
  const m = new Map<string, ProdLine[]>();
  for (const l of uniqueLines(lines)) m.set(l.group, [...(m.get(l.group) ?? []), l]);
  return [...m].map(([group, ls]) => {
    const t = totals(ls);
    return { group, lines: ls, area: t.total, pending: t.pending };
  });
}

export const isLocked = (s: DocStatus) => s !== 'rascunho' && s !== 'devolvido';
/** Registos cuja produção não conta nos totais da empreitada. */
export const isVoid = (s: DocStatus) => s === 'cancelado' || s === 'rejeitado';

/** O que falta para poder submeter. O servidor volta a verificar. */
export function submitProblems(kind: DocKind, d: DocData): string[] {
  const out: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) out.push('Indique a data.');
  if (!d.chefe.trim()) out.push('Indique o chefe de equipa.');
  if (kind === 'folha' && !d.lines.length) out.push('A folha ainda não tem medições.');
  const noFactor = d.lines.filter((l) => l.factor === null);
  if (noFactor.length) out.push(`${noFactor.length} medição(ões) com o fator por confirmar no catálogo: ${[...new Set(noFactor.map((l) => l.name))].join('; ')}.`);
  return out;
}

/**
 * Linhas do diário que parecem repetir uma folha associada (mesmo elemento, quantidade e zona).
 * Só avisa: podem ser dois trabalhos iguais.
 */
export function possibleDuplicates(own: ProdLine[], linked: ProdLine[]): ProdLine[] {
  const k = (l: ProdLine) => [l.elementId, l.variant, l.position ?? '', l.qty, l.zone.trim().toLowerCase()].join('|');
  const set = new Set(linked.map(k));
  return own.filter((l) => set.has(k(l)));
}

/** Horas entre entrada e saída, menos as pausas; passa da meia-noite (trabalho noturno). */
export function workedHours(r: Pick<CrewRow, 'entrada' | 'saida' | 'pausaMin'>): number | null {
  const min = (s: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(s);
    return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const a = min(r.entrada);
  const b = min(r.saida);
  if (a === null || b === null) return null;
  const span = (b > a ? b - a : b + 1440 - a) - (r.pausaMin || 0);
  return a === b || span < 0 ? null : Math.round((span / 60) * 100) / 100;
}

/** Pesquisa do catálogo: todas as palavras, em código, grupo, designação, largura ou traço/espaço. */
export function searchCatalog(list: CatalogItem[], q: string): CatalogItem[] {
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/(\d)\.(\d)/g, '$1,$2');
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((c) => {
    const hay = norm([c.code, c.group, c.name, c.ratio, c.width === null ? '' : `${c.width.toFixed(2)} ${c.width}`, ...c.images.map((i) => i.label)].join(' '));
    // com números compara-se o início de cada palavra: "5/2" não é "1,5/2"
    return words.every((w) => (/\d/.test(w) ? hay.split(/\s+/).some((t) => t.startsWith(w)) : hay.includes(w)));
  });
}

/**
 * Fotografia do elemento no momento da medição: alterações futuras do catálogo não a mudam.
 * `o.qty` é a quantidade MEDIDA; nas guias fica guardado o dobro.
 */
export function newLine(c: CatalogItem, o: { qty: number; variant?: string; zone?: string; notes?: string; by: string; at?: string; measurementId?: string; position?: LinePosition; partOf?: number; bars?: Bars }): ProdLine {
  const variant = o.variant ?? '';
  // elemento com variantes e nenhuma escolhida: sem imagem (não se adivinha qual é)
  const img = c.images.find((i) => i.label === variant);
  return {
    id: crypto.randomUUID(),
    elementId: c.id,
    catalogVersion: c.version,
    type: c.type,
    code: c.code,
    group: c.group,
    name: c.name,
    variant,
    factor: c.factor,
    unit: c.unit,
    imageHash: img?.hash ?? null,
    qty: o.bars ? barsQty(o.bars) : clean(o.qty * passes(o.position)),
    zone: o.zone ?? '',
    notes: o.notes ?? '',
    at: o.at ?? new Date().toISOString(),
    by: o.by,
    ...(configOf(c) ? { config: configOf(c) } : {}),
    ...(o.measurementId ? { measurementId: o.measurementId } : {}),
    ...(o.position ? { position: o.position } : {}),
    ...(o.partOf ? { partOf: o.partOf } : {}),
    ...(o.bars ? { bars: o.bars } : {}),
  };
}

export const lineName = (l: Pick<ProdLine, 'name' | 'variant'>) => (l.variant ? `${l.name} — ${l.variant}` : l.name);
