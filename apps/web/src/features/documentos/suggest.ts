/**
 * Sugestões: que marcações do catálogo preenchem cada artigo da lista, pela designação (tipo de marcação,
 * largura e traço/espaço). Só sugere quando há UM artigo claramente melhor; a pessoa confirma sempre.
 */
import { choosable, familyOf, type CatalogItem, type MarkUnit, type ProdLine } from '../producao/model';
import { fits } from './auto';
import { contexts, markKey, type LpuItem } from './lpuModel';
import { norm, unitKind } from './units';

/** Marcação que se pode associar: elemento do catálogo e, se a houver, a variante. */
export interface Mark {
  key: string;
  name: string;
  item: Pick<CatalogItem, 'id' | 'type' | 'unit' | 'group' | 'name' | 'width' | 'ratio'>;
}
/** "Simples (M15 / A / B)" só se percebe com o grupo: "Setas 6m — Simples (M15 / A / B)". */
const nameOf = (c: { group: string; name: string }, variant: string) => [/^(setas|triângulos)/i.test(c.group) && !/^(setas?|triângulos?)/i.test(c.name) ? c.group : '', c.name, variant].filter(Boolean).join(' — ');
export const marksOf = (catalog: CatalogItem[]): Mark[] =>
  catalog.filter(choosable).flatMap((c) => c.images.map((i) => ({ key: markKey({ elementId: c.id, variant: i.label }), name: nameOf(c, i.label), item: c })));
/** Marcação já medida (mesmo que tenha saído do catálogo, ou medida sem escolher a variante). */
export const markOfLine = (l: ProdLine, catalog: CatalogItem[]): Mark => {
  const c = catalog.find((x) => x.id === l.elementId);
  return { key: markKey(l), name: nameOf(l, l.variant), item: { id: l.elementId, type: l.type, unit: l.unit, group: l.group, name: l.name, width: c?.width ?? null, ratio: c?.ratio ?? '' } };
};

const num = (s: string) => Number(s.replace(',', '.'));
const N = String.raw`(\d+(?:[.,]\d+)?)`;
const RATIO = new RegExp(String.raw`${N}\s*(?:m\b|cm\b)?\s*\/\s*${N}`, 'g');
const SPACED = new RegExp(String.raw`traco\D{0,12}${N}\s*(?:c?m)?\b\D{0,25}espaco\D{0,12}${N}`);

/** Larguras (m) e relações traço/espaço ("3/4") escritas numa designação. */
export function measuresIn(text: string): { widths: number[]; ratios: string[] } {
  let t = norm(text);
  const ratios: string[] = [];
  const spaced = SPACED.exec(t);
  if (spaced) {
    ratios.push(`${num(spaced[1])}/${num(spaced[2])}`);
    t = t.replace(spaced[0], ' ');
  }
  t = t.replace(RATIO, (all, a: string, b: string) => {
    if (num(a) < 0.35 && num(b) < 0.35) return all.replace('/', ' '); // "0,10/0,12 m" são duas larguras
    if (num(b) > 0) ratios.push(`${num(a)}/${num(b)}`);
    return ' ';
  });
  const widths = [...t.matchAll(new RegExp(String.raw`(?:^|[^\d.,])${N}\s*(mm|cm|m2|m)?(?![\d.,]*\d)`, 'g'))].flatMap((m) => {
    if (m[2] === 'mm' || m[2] === 'm2') return [];
    const v = m[2] === 'cm' ? num(m[1]) / 100 : num(m[1]);
    return v >= 0.05 && v <= 0.6 ? [Math.round(v * 1000) / 1000] : [];
  });
  return { widths, ratios };
}

/** Trabalhos que não são pintar a marcação, mesmo que falem dela. */
const OTHER_WORK = /pre ?-?marcac|remoc|remover|eliminac|decapag|fresag|apagament|limpeza|estaleiro|sinalizacao (vertical|temporaria)|mobilizac|levantamento topog/;
const GENERIC_LINES = /(marcas?|linhas?) longitudina/;
const GENERIC_MANUAL = /marcas? transversa|outras marcas|marcas? diversas/;

/** Palavras (e códigos RST que só querem dizer uma coisa) que identificam cada marcação: [é esta marcação?, o que a designação tem de dizer, o que não pode dizer]. */
const WORDS: [(m: Mark['item']) => boolean, RegExp, RegExp?][] = [
  [(m) => familyOf(m) === 'lbc', /\blbc\b|continu/, /\bguias?\b|\bbermas?\b|\bbordos?\b|mista|corredor|amarel|dentad/],
  [(m) => familyOf(m) === 'lbt', /\blbt\b|tracej/, /mista|corredor|amarel|reversivel/],
  [(m) => familyOf(m) === 'guias', /\bguias?\b|\bbermas?\b|\bbordos?\b/, /dentad|sonor|amarel/],
  [(m) => /^guia dentada/i.test(m.name), /dentad|sonor|\bm6a\b/],
  [(m) => m.group === 'LBM', /mista|\blbm\b/],
  [(m) => m.group === 'LBTd', /reversivel|\blbtd\b/],
  [(m) => m.group === 'LBTa', /abrandamento|aceleracao|\blbta\b/],
  [(m) => m.group === 'BUS', /corredor/],
  [(m) => /linhas de guia/i.test(m.name), /linhas? de guia\b/],
  [(m) => /^passadeiras/i.test(m.group), /passadeira|passage(m|ns) (de|para) p(ao|eo|ed)|zebra|\bm11a?\b/],
  [(m) => /^paragem/i.test(m.group), /(barras?|linhas?) de paragem|\bm8\b/],
  [(m) => /^cedência/i.test(m.group), /cedencia/, /triang/],
  [(m) => /^ciclistas/i.test(m.group), /ciclist|ciclov|\bm10a?\b/],
  [(m) => /^bandas/i.test(m.group), /bandas? (cromatic|sonor)/],
  [(m) => /^raias/i.test(m.group), /\braias?\b|obliqu|\bm17a?\b/],
  [(m) => /^yellow/i.test(m.group), /yellow|quadricul/],
  [(m) => /^triângulos/i.test(m.group), /triang/],
  [(m) => /^stop\b|inscrição stop/i.test(m.name), /\bstop\b/],
  [(m) => /inscrição bus/i.test(m.name), /\bbus\b/],
  [(m) => /^outras inscrições/i.test(m.name), /inscric/],
  [(m) => /deficiência/i.test(m.name), /simbolo|deficien|mobilidade reduzida/],
  [(m) => /grávidas/i.test(m.name), /simbolo|gravidas|idosos|criancas|eletric/],
  [(m) => /^símbolos/i.test(m.group), /simbolo|pictogram/],
  [(m) => /^numeração/i.test(m.group), /numerac/],
  [(m) => /^setas/i.test(m.group), /\bsetas?\b/],
  [(m) => /parques/i.test(m.name), /parques?\b|estacionamento/],
];

/** Pormenores que, se a designação os disser, têm de bater certo com a marcação. */
const DETAILS: [RegExp, [RegExp, RegExp][]][] = [
  [/^setas/i, [[/simples/, /simples/i], [/dupla/, /duplas/i], [/tripla/, /triplas/i]]],
  [/^setas/i, [[/desvio|m16/, /desvio/i], [/selec|m15/, /sel\./i]]],
  [/^setas/i, [[/\b6([.,]0+)? ?m/, /6m/i], [/7[.,]50? ?m/, /7,5m/i]]],
  [/stop/i, [[/1[.,]60?\b/, /1,60/], [/\b4([.,]0+)? ?m/, /4,00/]]],
  [/^triângulos/i, [[/\b2([.,]0+)? ?m/, /2,00 m/], [/\b4([.,]0+)? ?m/, /4,00 m/]]],
  [/^raias/i, [[/0[.,]30?\b/, /0,30/], [/0[.,]50?\b/, /0,50/], [/realmente|efetiv/, /realmente/i]]],
];

const prepare = (s: string) => norm(s).replace(/descontinu\w*/g, 'tracejada');
/** O que o artigo é, sem o que "inclui" (a pré-marcação incluída não faz dele uma pré-marcação). */
const subject = (s: string) => prepare(s).split(/,?\s*\b(?:incluindo|inclui|compreendendo|com fornecimento)\b/)[0];

interface Ready {
  item: LpuItem;
  kind: MarkUnit | null;
  /** designação do artigo e as dos capítulos, do mais próximo para o mais geral */
  texts: string[];
  blocked: boolean;
  /** por texto, as regras de WORDS que lá estão escritas */
  hits: boolean[][];
  widths?: number[];
  ratios?: string[];
}
/** O que se lê uma vez por artigo: com listas de milhares de artigos, o telemóvel não pode repetir isto por marcação. */
const cache = new WeakMap<LpuItem[], Ready[]>();
function ready(items: LpuItem[]): Ready[] {
  const known = cache.get(items);
  if (known) return known;
  const ctx = contexts(items);
  const out = items
    .filter((i) => i.kind === 'artigo')
    .map((item): Ready => {
      const texts = [item.text, ...(ctx.get(item.id) ?? [])].map(subject);
      const said = texts.map(measuresIn);
      return {
        item,
        kind: unitKind(item.unit),
        texts,
        blocked: texts.slice(0, 2).some((t) => OTHER_WORK.test(t)),
        hits: texts.map((t) => WORDS.map(([, re]) => re.test(t))),
        widths: said.find((m) => m.widths.length)?.widths,
        ratios: said.find((m) => m.ratios.length)?.ratios,
      };
    });
  cache.set(items, out);
  return out;
}

/** 0 = não serve; quanto maior, mais certo. */
function score(m: Mark, r: Ready): number {
  if (r.blocked || !fits(r.kind, m.item)) return 0;
  const own = r.texts[0];
  const rule = WORDS.findIndex(([is]) => is(m.item));
  if (WORDS[rule]?.[2]?.test(own)) return 0;
  let at = rule < 0 ? -1 : r.hits.findIndex((h) => h[rule]);
  // o artigo diz que é outra marcação: o capítulo já não conta
  if (at > 0 && r.hits[0].some((h, i) => h && !WORDS[i][0](m.item))) return 0;
  let points = at === 0 ? 6 : at > 0 ? 4 : 0;
  if (at < 0) {
    // "Marcas transversais: passadeiras" é só passadeiras; "…, setas, símbolos e inscrições" é tudo
    if (r.hits[0].filter(Boolean).length === 1) return 0;
    const generic = m.item.type === 'spray' || m.item.unit === 'ml' ? GENERIC_LINES : GENERIC_MANUAL;
    at = r.texts.findIndex((t) => generic.test(t));
    if (at < 0) return 0;
    points = at === 0 ? 2 : 1;
  }
  const what = `${m.item.group} ${m.item.name}`;
  for (const [is, options] of DETAILS) {
    if (!is.test(m.item.group) && !is.test(m.item.name)) continue;
    const said = options.filter(([re]) => re.test(own));
    if (!said.length) continue;
    if (!said.some(([, re]) => re.test(what))) return 0;
    points += 1;
  }
  if (m.item.width !== null && r.widths) {
    if (!r.widths.some((x) => Math.abs(x - m.item.width!) < 0.004)) return 0;
    points += 2;
  }
  if (m.item.ratio && r.ratios) {
    const want = measuresIn(m.item.ratio).ratios[0];
    if (want && !r.ratios.includes(want)) return 0;
    points += 2;
  }
  return points;
}

/** Artigos em que a marcação pode entrar, do mais para o menos provável (sem os que não servem pela unidade). */
export function candidates(m: Mark, items: LpuItem[]): { item: LpuItem; score: number }[] {
  return ready(items)
    .filter((r) => fits(r.kind, m.item))
    .map((r) => ({ item: r.item, score: score(m, r) }))
    .sort((a, b) => b.score - a.score);
}

/** O artigo sugerido para a marcação; undefined quando não há um claramente melhor. */
export function suggestion(m: Mark, items: LpuItem[]): LpuItem | undefined {
  const [a, b] = candidates(m, items);
  return a && a.score > 0 && a.score > (b?.score ?? 0) ? a.item : undefined;
}

/** Associações sugeridas para a lista toda. */
export function suggestLinks(items: LpuItem[], marks: Mark[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const m of marks) {
    const it = suggestion(m, items);
    if (it) (out[it.id] ??= []).push(m.key);
  }
  return out;
}
