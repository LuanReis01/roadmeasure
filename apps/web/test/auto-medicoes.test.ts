/** Auto de medições: contas, unidades, períodos e sugestões. Lista e medições FICTÍCIAS. */
import './browser-env';
import { describe, expect, it } from 'vitest';
import { computeAuto, monthRange, monthsOf, projectLines, quantityIn } from '../src/features/documentos/auto';
import { buildAutoXlsx } from '../src/features/documentos/autoExport';
import { markKey, type LpuData, type LpuItem } from '../src/features/documentos/lpuModel';
import { candidates, marksOf, measuresIn, suggestLinks, suggestion } from '../src/features/documentos/suggest';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { newLine, type DocStatus, type ProdLine } from '../src/features/producao/model';
import type { ProdDoc } from '../src/features/producao/types';
import { unzipStore } from '../src/features/report/zip';

const cat = (id: string) => CATALOG_SEED.find((c) => c.id === id)!;
const line = (id: string, qty: number, o: Partial<Parameters<typeof newLine>[1]> = {}) => newLine(cat(id), { qty, by: 'x', ...o });
const doc = (date: string, lines: ProdLine[], o: Partial<ProdDoc> = {}) =>
  ({ id: crypto.randomUUID(), projectId: 'p', kind: 'folha', status: 'rascunho' as DocStatus, deletedAt: null, opId: null, data: { date, lines }, ...o }) as unknown as ProdDoc;
let n = 0;
const art = (code: string, text: string, unit: string, price: number | null = 1, qty: number | null = null): LpuItem => ({ id: `a${++n}`, kind: 'artigo', code, text, unit, qty, price });
const cap = (code: string, text: string): LpuItem => ({ id: `a${++n}`, kind: 'capitulo', code, text, unit: '', qty: null, price: null });
const lpu = (items: LpuItem[], links: Record<string, string[]> = {}, o: Partial<LpuData> = {}): LpuData => ({ v: 1, file: { hash: '', name: '', mime: '', size: 0 }, importedAt: '', importedBy: '', items, links, ignored: [], entries: [], ...o });

describe('quantidade na unidade do artigo', () => {
  it('ml, m² e un, com as guias a dobrar e as passadeiras por barras', () => {
    const g = line('guia-cont-020', 50, { position: 'guias' });
    expect([quantityIn('ml', g), quantityIn('m²', g), quantityIn('un', g)]).toEqual([100, 20, null]);
    const s = line('man-seta6-simples', 3);
    expect([quantityIn('un', s), quantityIn('m²', s), quantityIn('ml', s)]).toEqual([3, 4.2, null]);
    const p = line('man-passadeiras', 0, { bars: { n: 6, length: 4, width: 0.5 } });
    expect([quantityIn('m²', p), quantityIn('ml', p), quantityIn('un', p)]).toEqual([12, 24, 1]);
    const b = line('man-stop-barra', 0, { bars: { n: 2, length: 3.5, width: 0.5 } });
    expect([quantityIn('m²', b), quantityIn('un', b)]).toEqual([3.5, 2]);
    expect(quantityIn(null, s)).toBeNull();
    expect(quantityIn('m²', { ...s, factor: null })).toBeNull();
  });
});

describe('o auto', () => {
  const lbc = art('1.1', 'Linha branca contínua 0,12 m', 'ml', 0.45, 1000);
  const setas = art('1.2', 'Setas simples', 'un', 22.335);
  const estaleiro = art('2.1', 'Estaleiro', 'vg', 1500, 1);
  const semPreco = art('2.2', 'Passadeiras', 'm²', null);
  const d = lpu([lbc, setas, estaleiro, semPreco], { [lbc.id]: ['lbc-012|'], [setas.id]: ['man-seta6-simples|'], [semPreco.id]: ['man-passadeiras|'] }, { entries: [{ id: 'e1', itemId: estaleiro.id, date: '2026-12-05', qty: 0.4, notes: '', by: 'x', at: '' }] });
  const shared = line('lbc-012', 10);
  const docs = [
    doc('2026-11-20', [line('lbc-012', 100.004), line('man-seta6-simples', 1)], { status: 'aprovado' }),
    doc('2026-12-03', [line('lbc-012', 50.25), line('man-seta6-simples', 2), shared]),
    doc('2026-12-04', [line('man-passadeiras', 0, { bars: { n: 6, length: 4, width: 0.5 } }), line('man-bus', 1), shared]),
    doc('2026-12-05', [line('lbc-012', 999)], { status: 'cancelado' }),
    doc('2026-12-05', [line('lbc-012', 999)], { status: 'rejeitado' }),
    doc('2026-12-05', [line('lbc-012', 999)], { deletedAt: '2026-12-06' }),
    doc('2026-12-05', [line('lbc-012', 999)], { projectId: 'outro' }),
  ];
  const lines = projectLines(docs, 'p');

  it('as medições do projeto preenchem os artigos: anterior, período e acumulado', () => {
    const a = computeAuto(d, lines, monthRange('2026-12'));
    const [r1, r2, r3, r4] = a.rows;
    expect(r1.qty).toEqual({ before: 100, period: 60.25, total: 160.25 }); // canceladas, eliminadas e de outro projeto não contam
    expect(r1.value).toEqual({ before: 45, period: 27.11, total: 72.11 });
    expect(r1.planned).toBe(450);
    expect(r2.value).toEqual({ before: 22.34, period: 44.67, total: 67.01 }); // 3 × 22,335 = 67,005
    expect(r3.qty.period).toBe(0.4);
    expect(r3.value!.period).toBe(600);
    expect(r4.value).toBeNull();
    expect(a.noPrice).toBe(1);
    expect(a.value).toEqual({ before: 67.34, period: 671.78, total: 739.12 });
    expect(a.planned).toBe(1950);
    expect([a.counted, a.approved]).toEqual([6, 2]);
  });

  it('a soma dos meses dá sempre o acumulado, ao cêntimo', () => {
    const nov = computeAuto(d, lines, monthRange('2026-11'));
    const dez = computeAuto(d, lines, monthRange('2026-12'));
    expect(Math.round((nov.value.period + dez.value.period) * 100) / 100).toBe(dez.value.total);
    expect(nov.value.total).toBe(dez.value.before);
    expect(computeAuto(d, lines).value.total).toBe(dez.value.total);
    expect(monthsOf(d, lines)).toEqual(['2026-12', '2026-11']);
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('uma medição nova entra sozinha; o que não tem artigo fica à vista, nunca se perde', () => {
    const more = projectLines([...docs, doc('2026-12-20', [line('lbc-012', 39.75)])], 'p');
    expect(computeAuto(d, more, monthRange('2026-12')).rows[0].qty.total).toBe(200);
    const a = computeAuto(d, more);
    expect(a.unlinked.map((u) => u.name)).toEqual(['Inscrição BUS']);
    const b = computeAuto({ ...d, ignored: ['man-bus|'] }, more);
    expect([b.unlinked.length, b.ignored.length]).toEqual([0, 1]);
  });

  it('a mesma marcação em dois artigos conta nos dois e avisa; unidade errada não conta', () => {
    const pre = art('3', 'Pré-marcação', 'ml', 0.1);
    const errado = art('4', 'Setas ao metro', 'ml', 1);
    const a = computeAuto(lpu([lbc, pre, errado], { [lbc.id]: ['lbc-012|'], [pre.id]: ['lbc-012|', 'lbc-012|'], [errado.id]: ['man-seta6-simples|'] }), lines);
    expect(a.rows.map((r) => r.qty.total)).toEqual([160.25, 160.25, 0]);
    expect([...a.shared]).toEqual(['lbc-012|']);
    expect(a.rows[2].unconverted).toBe(2);
    expect(a.counted).toBe(3);
  });
});

describe('Excel do auto', () => {
  it('leva fórmulas, os mesmos valores do ecrã, as medições e o que falta associar', () => {
    const c = cap('1', 'Marcas & sinais');
    const lbc = art('1.1', 'LBC 0,12', 'ml', 0.45, 1000);
    const vazio = art('1.2', 'Sem preço', 'm²', null);
    const d = lpu([c, lbc, vazio], { [lbc.id]: ['lbc-012|'] }, { entries: [{ id: 'e', itemId: lbc.id, date: '2026-12-09', qty: 5, notes: 'acerto', by: 'Ana', at: '' }] });
    const folha = (date: string, l: ProdLine[]) => ({ ...doc(date, l), no: 7, data: { date, number: '', lines: l } }) as unknown as ProdDoc;
    const ls = projectLines([folha('2026-11-20', [line('lbc-012', 100)]), folha('2026-12-03', [line('lbc-012', 50.25), line('man-bus', 1)])], 'p');
    const range = monthRange('2026-12');
    const a = computeAuto(d, ls, range);
    const zip = unzipStore(buildAutoXlsx(d, a, { project: 'Obra <1>', period: 'Dezembro', range, by: 'Ana', at: new Date('2026-12-23T10:00:00Z') }));
    const xml = (n: string) => new TextDecoder().decode(zip.get(n)!);
    const s1 = xml('xl/worksheets/sheet1.xml');
    // artigo na linha 9: 7 de cabeçalho e o capítulo
    for (const f of ['F9+G9', 'ROUND(F9*E9,2)', 'K9-I9', 'ROUND(H9*E9,2)', '100*H9/D9', 'D9-H9', 'SUM(J8:J10)', 'SUM(K8:K10)']) expect(s1).toContain(`<f>${f}</f>`);
    expect(s1).toContain(`<f>SUM(K8:K10)</f><v>${a.value.total}</v>`);
    expect(s1).toContain('Marcas &amp; sinais');
    expect(s1).toContain('Obra &lt;1&gt;');
    const s2 = xml('xl/worksheets/sheet2.xml');
    for (const t of ['FM-0007', 'Anterior', 'Do período', 'Quantidade escrita à mão', 'acerto']) expect(s2).toContain(t);
    expect(xml('xl/worksheets/sheet3.xml')).toContain('Inscrição BUS');
    expect(a.value.total).toBe(69.86); // 155,25 × 0,45 = 69,8625
  });
});

describe('sugestões', () => {
  const marks = marksOf(CATALOG_SEED);
  const mark = (key: string) => marks.find((m) => m.key === key)!;

  it('lê larguras e traço/espaço da designação', () => {
    expect(measuresIn('Linha com 0,12 m de largura e 3 mm de espessura')).toEqual({ widths: [0.12], ratios: [] });
    expect(measuresIn('Linha de 15 cm, traço/espaço 3/4')).toEqual({ widths: [0.15], ratios: ['3/4'] });
    expect(measuresIn('0,10/0,12 m').widths).toEqual([0.1, 0.12]);
    expect(measuresIn('traço de 3,00 m e espaço de 4,00 m, com 0.10 m')).toEqual({ widths: [0.1], ratios: ['3/4'] });
    expect(measuresIn('altura 1,60 m')).toEqual({ widths: [], ratios: [] });
  });

  it('associa pelo tipo, pela largura e pelo traço; o que inclui não conta', () => {
    const items = [
      cap('1', 'SINALIZAÇÃO HORIZONTAL'),
      cap('1.1', 'Marcas longitudinais'),
      art('1.1.1', 'Linha branca contínua (LBC) com 0,12 m, incluindo pré-marcação', 'ml'),
      art('1.1.2', 'Linha branca contínua (LBC) com 0,15 m', 'ml'),
      art('1.1.3', 'Linha branca descontínua com 0,12 m, relação 3/4', 'ml'),
      art('1.1.4', 'Linha tracejada com 0,12 m, outras relações', 'ml'),
      art('1.1.5', 'Guias com 0,20 m', 'ml'),
      cap('1.2', 'Marcas transversais'),
      art('1.2.1', 'Passagens para peões (M11)', 'm²'),
      art('1.2.2', 'Barras de paragem, incluindo a inscrição STOP', 'm²'),
      art('1.2.3', 'Setas de seleção simples com 6,00 m', 'un'),
      art('1.2.4', 'Setas de seleção duplas', 'un'),
      art('1.3', 'Remoção de linha branca contínua', 'ml'),
      art('2', 'Estaleiro', 'vg'),
    ];
    const code = (k: string) => suggestion(mark(k), items)?.code;
    expect(code('lbc-012|')).toBe('1.1.1');
    expect(code('lbc-015|')).toBe('1.1.2');
    expect(code('lbc-010|')).toBeUndefined(); // não há artigo com 0,10 m
    expect(code('lbt-012-3-4|')).toBe('1.1.3');
    expect(code('lbt-012-1-1|')).toBe('1.1.4');
    expect(code('lbt-012-1.5-2|')).toBe('1.1.4'); // a mesma proporção, mas não é 3/4
    expect(code('guia-cont-020|')).toBe('1.1.5');
    expect(code('guia-cont-010|')).toBeUndefined();
    expect(code('man-passadeiras|')).toBe('1.2.1');
    expect(code('man-stop-barra|')).toBe('1.2.2');
    expect(code('man-stop-160|')).toBeUndefined();
    expect(code('man-seta6-simples|')).toBe('1.2.3');
    expect(mark('man-seta6-simples|').name).toMatch(/^Setas/);
    expect(code('man-seta75-simples|')).toBeUndefined();
    expect(code('man-seta6-dupla|')).toBe('1.2.4');
    expect(candidates(mark('lbc-012|'), items).map((c) => c.item.code)).not.toContain('2'); // vg não se mede no mapa
  });

  it('uma lista genérica, em m², recebe tudo; dois artigos iguais não se adivinham', () => {
    const items = [art('1', 'Marcas longitudinais em tinta', 'm2'), art('2', 'Marcas transversais, setas, símbolos e inscrições', 'm2')];
    const l = suggestLinks(items, marks);
    expect(l[items[0].id]).toEqual(expect.arrayContaining(['lbc-010|', 'lbt-012-3-4|', 'guia-cont-020|']));
    expect(l[items[1].id]).toEqual(expect.arrayContaining(['man-passadeiras|', 'man-stop-barra|', 'man-seta6-simples|', 'man-bus|', markKey({ elementId: 'man-simbolos', variant: 'Idosos' })]));
    const twice = [art('1', 'Linha branca contínua 0,12 m em tinta', 'ml'), art('2', 'Linha branca contínua 0,12 m em termoplástico', 'ml')];
    expect(suggestion(mark('lbc-012|'), twice)).toBeUndefined();
    expect(candidates(mark('lbc-012|'), twice)).toHaveLength(2);
  });

  it('uma lista com milhares de artigos não prende o telemóvel', () => {
    const big = Array.from({ length: 3000 }, (_, i) => art(`${i}`, `Linha branca contínua com 0,${10 + (i % 40)} m de largura, incluindo pré-marcação e limpeza`, 'ml'));
    const t = performance.now();
    suggestLinks(big, marks);
    expect(performance.now() - t).toBeLessThan(3000);
  });

  it('a inscrição STOP não é a barra de paragem', () => {
    const items = [art('1', 'Inscrição STOP (M8a), h = 1,60 m', 'un'), art('2', 'Barra de paragem (M8)', 'un')];
    expect(suggestion(mark('man-stop-160|'), items)?.code).toBe('1');
    expect(suggestion(mark('man-stop-400|'), items)).toBeUndefined();
    expect(suggestion(mark('man-stop-barra|'), items)?.code).toBe('2');
  });

  it('amarelo não é branco', () => {
    expect(suggestion(mark('lbc-012|'), [art('1', 'Linha amarela contínua 0,12 m', 'ml')])).toBeUndefined();
  });
});
