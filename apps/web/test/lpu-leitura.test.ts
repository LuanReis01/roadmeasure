/** Leitura da lista de preços unitários (Excel, CSV e PDF). Listas FICTÍCIAS, com as formas habituais. */
import './browser-env';
import { describe, expect, it } from 'vitest';
import { articles, bestTable, detect, headerRole, parseTable, review } from '../src/features/documentos/lpuParse';
import { carryOver, contexts, type LpuData, type LpuItem } from '../src/features/documentos/lpuModel';
import { pdfRows, type Page } from '../src/features/documentos/pdfTable';
import { cell, readCsv, readTables, readXlsx, type Table } from '../src/features/documentos/table';
import { dotDecimals, isUnit, parseNumber, unitKind } from '../src/features/documentos/units';
import { packWorkbook, num, str, type Cell as XCell } from '../src/features/report/xlsx';
import { zipStore } from '../src/features/report/zip';
import { PdfDoc } from '../src/features/report/pdfDoc';

const enc = (s: string) => new TextEncoder().encode(s);
const table = (rows: (string | number)[][]): Table => ({ name: '', rows: rows.map((r) => r.map((v) => (typeof v === 'number' ? cell(String(v), v) : cell(v)))) });
const short = (l: LpuItem[]) => l.map((i) => (i.kind === 'capitulo' ? `# ${i.code} ${i.text}` : [i.code, i.text, i.unit, i.qty, i.price].join(' | ')));
const book = (sheets: { name: string; rows: (XCell | null)[][] }[]) => packWorkbook(sheets.map((s) => ({ ...s, widths: [10] })), { title: 'x', creator: 'x', created: new Date('2026-12-01') });

describe('unidades e números', () => {
  it('reconhece as formas habituais de escrever as unidades', () => {
    for (const u of ['m', 'ml', 'ML', 'm.l.', 'm. l.', 'Metro linear', 'metros']) expect(unitKind(u), u).toBe('ml');
    for (const u of ['m2', 'm²', 'M2', 'metro quadrado']) expect(unitKind(u), u).toBe('m²');
    for (const u of ['un', 'Un.', 'und', 'uni', 'unid.', 'unidade', 'nº']) expect(unitKind(u), u).toBe('un');
    for (const u of ['vg', 'h', 'dia', 'kg', 'cj', 'mês']) {
      expect(unitKind(u), u).toBeNull();
      expect(isUnit(u), u).toBe(true);
    }
    expect(isUnit('Marcação')).toBe(false);
  });

  it('lê preços em português e com ponto decimal, sem trocar milhares por decimais', () => {
    const p = (t: string, dot?: boolean) => parseNumber(cell(t), dot);
    expect(p('1.234,56 €')).toBe(1234.56);
    expect(p('€ 0,45')).toBe(0.45);
    expect(p('1.234')).toBe(1234);
    expect(p('0.125')).toBe(0.125);
    expect(p('1 250,00')).toBe(1250);
    expect(p('12.50')).toBe(12.5);
    expect(p('1.250', true)).toBe(1.25);
    expect(p('1,234.50')).toBe(1234.5);
    expect(p('0,00')).toBeNull();
    expect(p('a definir')).toBeNull();
    expect(dotDecimals(['1.250', '3.75'].map((t) => cell(t)))).toBe(true);
    expect(dotDecimals(['1.250', '3,75'].map((t) => cell(t)))).toBe(false);
    expect(parseNumber(cell('1.25', 1.25))).toBe(1.25);
  });

  it('reconhece os títulos das colunas', () => {
    const r = (s: string) => headerRole(s);
    expect(['Art.º', 'Artigo', 'Item', 'Nº', 'Código', 'Ref.ª'].map(r)).toEqual(Array(6).fill('codigo'));
    expect(['Designação', 'DESIGNAÇÃO DOS TRABALHOS', 'Descrição', 'Descrição dos trabalhos'].map(r)).toEqual(Array(4).fill('texto'));
    expect(['Un.', 'Unid.', 'Unidade', 'UN'].map(r)).toEqual(Array(4).fill('unidade'));
    expect(['Quant.', 'Quantidade', 'Qtd', 'Quantidades previstas'].map(r)).toEqual(Array(4).fill('quantidade'));
    expect(['Preço unitário', 'Preço Unit. (€)', 'P. Unit.', 'Valor unitário', 'P.U.', 'Preço'].map(r)).toEqual(Array(6).fill('preco'));
    expect(['Total', 'Preço total (€)', 'Valor total', 'Importância'].map(r)).toEqual(Array(4).fill('total'));
    expect(r('Linha branca contínua com 0,12 m')).toBeNull();
  });
});

describe('Excel', () => {
  it('encontra a folha da lista, os capítulos e os artigos', async () => {
    const f = book([
      { name: 'Capa', rows: [[str('Obra fictícia')]] },
      {
        name: 'LPU',
        rows: [
          [str('LISTA DE PREÇOS UNITÁRIOS')],
          [str('Obra: exemplo')],
          [],
          [str('Art.º'), str('Designação dos trabalhos'), str('Un.'), str('Quant.'), str('Preço unitário (€)'), str('Total (€)')],
          [str('1'), str('SINALIZAÇÃO HORIZONTAL')],
          [str('1.1'), str('Marcas longitudinais')],
          [str('1.1.1'), str('Linha branca contínua com 0,12 m de largura'), str('ml'), num(1000), num(0.45), num(450)],
          [str('1.1.2'), str('Linha branca tracejada 0,12 m, traço 3 m e espaço 4 m'), str('m'), num(2500.5), num(0.3), num(750.15)],
          [str('1.2'), str('Passadeiras'), str('m²'), num(120), num(12.5), num(1500)],
          [null, str('Total'), null, null, null, num(2700.15)],
        ],
      },
    ]);
    const { source, tables } = await readTables(f);
    expect(source).toBe('excel');
    expect(tables.map((t) => t.name)).toEqual(['Capa', 'LPU']);
    const all = tables.map(parseTable);
    expect(bestTable(all)).toBe(1);
    expect(short(all[1].items)).toEqual([
      '# 1 SINALIZAÇÃO HORIZONTAL',
      '# 1.1 Marcas longitudinais',
      '1.1.1 | Linha branca contínua com 0,12 m de largura | ml | 1000 | 0.45',
      '1.1.2 | Linha branca tracejada 0,12 m, traço 3 m e espaço 4 m | m | 2500.5 | 0.3',
      '1.2 | Passadeiras | m² | 120 | 12.5',
    ]);
    expect(review(all[1].items)).toEqual([]);
    expect([...contexts(all[1].items).values()]).toEqual([['Marcas longitudinais', 'SINALIZAÇÃO HORIZONTAL'], ['Marcas longitudinais', 'SINALIZAÇÃO HORIZONTAL'], ['SINALIZAÇÃO HORIZONTAL']]);
  });

  it('lê textos com formatação, células escondidas, prefixos e artigos guardados como número', async () => {
    const xml = (s: string) => enc(`<?xml version="1.0"?>${s}`);
    const f = zipStore(
      [
        { name: 'xl/workbook.xml', data: xml('<x:workbook xmlns:r="r"><x:sheets><x:sheet name="Velha" state="hidden" r:id="rId1"/><x:sheet name="Pre&#231;os &amp; mais" sheetId="2" r:id="rId2"/></x:sheets></x:workbook>') },
        { name: 'xl/_rels/workbook.xml.rels', data: xml('<Relationships><Relationship Id="rId1" Target="worksheets/a.xml"/><Relationship Target="/xl/worksheets/b.xml" Id="rId2"/></Relationships>') },
        { name: 'xl/sharedStrings.xml', data: xml('<x:sst><x:si><x:t>Artigo</x:t></x:si><x:si><x:r><x:t>Desig</x:t></x:r><x:r><x:rPr><x:b/></x:rPr><x:t xml:space="preserve">nação </x:t></x:r><x:rPh><x:t>zzz</x:t></x:rPh></x:si><x:si/><x:si><x:t>Un</x:t></x:si></x:sst>') },
        { name: 'xl/styles.xml', data: xml('<x:styleSheet><x:cellXfs count="2"><x:xf numFmtId="0"/><x:xf numFmtId="2"/></x:cellXfs></x:styleSheet>') },
        { name: 'xl/worksheets/a.xml', data: xml('<worksheet><sheetData/></worksheet>') },
        {
          name: 'xl/worksheets/b.xml',
          data: xml(
            '<x:worksheet><x:cols><x:col min="1"/></x:cols><x:sheetData><x:row r="2" spans="1:9"><x:c r="A2" t="s"><x:v>0</x:v></x:c><x:c r="B2" t="s"><x:v>1</x:v></x:c><x:c r="C2" t="s"><x:v>3</x:v></x:c><x:c r="E2" t="inlineStr"><x:is><x:t>Preço unitário</x:t></x:is></x:c></x:row>' +
              '<x:row r="4"><x:c r="A4" s="1"><x:v>1.1000000000000001</x:v></x:c><x:c r="B4" t="str"><x:f>A1&amp;"x"</x:f><x:v>Setas &lt;simples&gt;</x:v></x:c><x:c r="C4" s="0" t="s"><x:v>2</x:v></x:c><x:c r="D4" s="1"/><x:c r="E4" s="1"><x:f>1+1</x:f><x:v>25.5</x:v></x:c><x:c r="F4" t="e"><x:v>#REF!</x:v></x:c></x:row></x:sheetData></x:worksheet>',
          ),
        },
      ],
      new Date('2026-12-01'),
    );
    const t = await readXlsx(f);
    expect(t.map((x) => x.name)).toEqual(['Preços & mais']);
    expect(t[0].rows.length).toBe(4);
    expect(t[0].rows[1].map((c) => c.t)).toEqual(['Artigo', 'Designação', 'Un', '', 'Preço unitário']);
    // 1.10 não passa a 1.1: são artigos diferentes
    expect(short(parseTable(t[0]).items)).toEqual(['1.10 | Setas <simples> |  |  | 25.5']);
  });

  it('explica o que fazer com um .xls antigo ou com um ficheiro que não serve', async () => {
    await expect(readTables(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2]))).rejects.toThrow(/\.xlsx/);
    await expect(readTables(new Uint8Array([0x89, 0x50, 0, 1, 2]))).rejects.toThrow(/não é aceite/);
    await expect(readTables(new Uint8Array())).rejects.toThrow(/vazio/);
    await expect(readTables(new Uint8Array(5_000_001))).rejects.toThrow(/5 MB/);
  });
});

describe('formas habituais das listas', () => {
  it('cabeçalho em duas linhas, com “Preços” por cima de unitário e total', () => {
    const t = table([['Artigo', 'Descrição', 'Unid.', 'Quant.', 'Preços', ''], ['', '', '', '', 'Unitário', 'Total'], ['1', 'Setas', 'un', 4, 20, 80]]);
    expect(detect(t)).toEqual({ header: 1, cols: { codigo: 0, texto: 1, unidade: 2, quantidade: 3, preco: 4, total: 5 } });
    expect(short(parseTable(t).items)).toEqual(['1 | Setas | un | 4 | 20']);
  });

  it('sem cabeçalho: descobre as colunas pelo conteúdo', () => {
    const t = table([['1.1', 'Linha contínua', 'ml', '100,00', '0,45', '45,00'], ['1.2', 'Linha tracejada', 'ml', '200,00', '0,30', '60,00'], ['1.3', 'Passadeiras', 'm2', '10,00', '12,00', '120,00']]);
    expect(detect(t)).toEqual({ header: -1, cols: { codigo: 0, texto: 1, unidade: 2, quantidade: 3, preco: 4, total: 5 } });
  });

  it('unidade, quantidade e preço na linha de baixo do texto completam o artigo', () => {
    const t = table([['Art.', 'Designação', 'Un', 'Preço unitário'], ['2.1', 'Fornecimento e aplicação de tinta,'], ['', 'incluindo pré-marcação e limpeza:'], ['', '', 'm2', '7,50'], ['2.2', 'Remoção de marcas', 'm2', '4,00']]);
    expect(short(parseTable(t).items)).toEqual(['2.1 | Fornecimento e aplicação de tinta, incluindo pré-marcação e limpeza: | m2 |  | 7.5', '2.2 | Remoção de marcas | m2 |  | 4']);
  });

  it('alíneas sem número ficam ligadas ao capítulo; totais e transportes não são artigos', () => {
    const t = table([
      ['Art.', 'Designação', 'Un', 'Quant.', 'Preço unitário'],
      ['3', 'MARCAS TRANSVERSAIS'],
      ['', 'a) Barras de paragem', 'm2', '10', '9,00'],
      ['', 'b) Passadeiras', 'm2', '20', '9,50'],
      ['', 'A transportar', '', '', '280,00'],
      ['', 'Subtotal', '', '', '280,00'],
      ['4', 'Estaleiro', 'vg', '1', '500,00'],
    ]);
    const { items } = parseTable(t);
    expect(short(items)).toEqual(['# 3 MARCAS TRANSVERSAIS', ' | a) Barras de paragem | m2 | 10 | 9', ' | b) Passadeiras | m2 | 20 | 9.5', '4 | Estaleiro | vg | 1 | 500']);
    const c = contexts(items);
    expect(c.get(items[1].id)).toEqual(['MARCAS TRANSVERSAIS']);
    expect(c.get(items[3].id)).toEqual([]);
  });

  it('células unidas: a designação dos artigos pode estar numa coluna ao lado da do título', () => {
    const t = table([['Item', 'Designação', '', '', 'Un', 'Preço unitário'], ['1', 'Marcas', '', '', '', ''], ['1.1', '', 'Linha contínua', '0,10 m', 'ml', '0,40']]);
    expect(short(parseTable(t).items)).toEqual(['# 1 Marcas', '1.1 | Linha contínua 0,10 m | ml |  | 0.4']);
  });

  it('avisa do que falta, sem inventar', () => {
    const t = table([['Art.', 'Designação', 'Un', 'Preço unitário'], ['1', 'Linha', 'ml', '0,00'], ['1', 'Outra', '', '2,00']]);
    expect(review(parseTable(t).items)).toEqual(['1 artigo(s) sem preço: 1', '1 artigo(s) sem unidade: 1', '1 artigo(s) com o número repetido: 1']);
    expect(articles(parseTable(t).items)[0].price).toBeNull();
  });

  it('CSV do Excel português (ponto e vírgula, aspas, acentos antigos)', async () => {
    const latin = new Uint8Array([...'Artigo;Designação;Un;Preço unitário\r\n1.1;"Linha ""contínua""; 0,12 m";ml;0,45\r\n'].map((c) => c.charCodeAt(0)));
    expect(short(parseTable(readCsv(latin)).items)).toEqual(['1.1 | Linha "contínua"; 0,12 m | ml |  | 0.45']);
    const utf = enc('\uFEFFitem\tdescrição\tunidade\tpreço\n1\tSetas\tun\t10\n');
    const r = await readTables(utf);
    expect(r.source).toBe('csv');
    expect(short(parseTable(r.tables[0]).items)).toEqual(['1 | Setas | un |  | 10']);
  });
});

describe('PDF', () => {
  /** Uma página com colunas fixas; cada linha: [y, artigo, designação, unidade, quantidade, preço, total]. */
  const page = (lines: [number, ...string[]][], rules: number[] = []): Page => ({
    rules: rules.map((y) => ({ y, a: 38, b: 575 })),
    words: lines.flatMap(([y, ...cells]) =>
      cells.flatMap((s, i) => {
        if (!s) return [];
        const w = s.length * 4.5;
        const x = [40, 80, 350, 400, 460, 520][i];
        return [{ x: i > 2 ? x + 45 - w : x, y, w, h: 9, s }];
      }),
    ),
  });
  const HEAD: string[] = ['Art.', 'Designação', 'Un.', 'Quant.', 'P. Unit.', 'Total'];
  const parse = (pages: Page[]) => short(parseTable({ name: '', rows: pdfRows(pages) }).items);

  it('junta a designação partida em várias linhas, com o artigo em cima', () => {
    expect(
      parse([
        page([
          [100, ...HEAD],
          [120, '1', 'SINALIZAÇÃO HORIZONTAL'],
          [140, '1.1', 'Linha branca contínua com 0,12 m', 'ml', '1.000,00', '0,45', '450,00'],
          [151, '', 'de largura, incluindo pré-'],
          [162, '', 'marcação'],
          [180, '1.2', 'Passadeiras', 'm²', '20,00', '12,50', '250,00'],
        ]),
      ]),
    ).toEqual(['# 1 SINALIZAÇÃO HORIZONTAL', '1.1 | Linha branca contínua com 0,12 m de largura, incluindo pré-marcação | ml | 1000 | 0.45', '1.2 | Passadeiras | m² | 20 | 12.5']);
  });

  it('também com os números ao centro ou em baixo, como o Excel imprime', () => {
    expect(
      parse([
        page([
          [100, ...HEAD],
          [120, '', 'Linha branca contínua'],
          [131, '1.1', 'com 0,12 m de largura', 'ml', '1.000,00', '0,45', '450,00'],
          [142, '', 'em tinta branca'],
          [160, '', 'Linha branca tracejada'],
          [171, '1.2', 'com 0,15 m de largura', 'ml', '500,00', '0,30', '150,00'],
          [182, '', 'em tinta branca'],
          [200, '1.3', 'Setas', 'un', '4,00', '20,00', '80,00'],
        ]),
      ]),
    ).toEqual([
      '1.1 | Linha branca contínua com 0,12 m de largura em tinta branca | ml | 1000 | 0.45',
      '1.2 | Linha branca tracejada com 0,15 m de largura em tinta branca | ml | 500 | 0.3',
      '1.3 | Setas | un | 4 | 20',
    ]);
  });

  it('com moldura: o que está entre dois traços é um artigo, mesmo com o preço partido em duas linhas', () => {
    expect(
      parse([
        page(
          [
            [100, ...HEAD],
            [120, '1', 'Marcas longitudinais'],
            [140, '', 'Linha branca contínua'],
            [144, '', '', '', '', '', '4.500,00'],
            [150, '1.1', 'com 0,12 m de largura', 'ml', '1.000,00', '4,50 €'],
            [155, '', '', '', '', '', '€'],
            [160, '', 'em tinta branca'],
            [172, '', 'Linha tracejada'],
            [177, '1.2', '', 'ml', '500,00', '0,30 €', '150,00 €'],
            [182, '', 'com 0,15 m'],
          ],
          [90, 105, 125, 164, 186],
        ),
      ]),
    ).toEqual(['# 1 Marcas longitudinais', '1.1 | Linha branca contínua com 0,12 m de largura em tinta branca | ml | 1000 | 4.5', '1.2 | Linha tracejada com 0,15 m | ml | 500 | 0.3']);
  });

  it('sem moldura: o valor partido em duas linhas volta ao seu artigo e não separa a designação', () => {
    expect(
      parse([
        page([
          [100, ...HEAD],
          [120, '1.1', 'Marcas longitudinais'],
          [133.5, '', 'Linha branca contínua'],
          [137.5, '', '', '', '', '', '4.500,00'],
          [141.7, '1.1.1', 'com 0,12 m de largura', 'ml', '1.000,00', '4,50 €'],
          [145.8, '', '', '', '', '', '€'],
          [150, '', 'em tinta branca'],
          [163.5, '1.1.2', 'Linha tracejada', 'ml', '500,00', '0,30 €', '150,00 €'],
          [177, '2', 'DIVERSOS'],
          [190.5, '', 'Estaleiro, incluindo', '', '', '', '1.500,00'],
          [194.6, '2.1', '', 'vg', '1,00', '1.500,00 €'],
          [198.7, '', 'sinalização temporária', '', '', '', '€'],
          [212, '', 'Total', '', '', '', '6.150,00 €'],
        ]),
      ]),
    ).toEqual(['# 1.1 Marcas longitudinais', '1.1.1 | Linha branca contínua com 0,12 m de largura em tinta branca | ml | 1000 | 4.5', '1.1.2 | Linha tracejada | ml | 500 | 0.3', '# 2 DIVERSOS', '2.1 | Estaleiro, incluindo sinalização temporária | vg | 1 | 1500']);
  });

  it('várias páginas: tira cabeçalhos e rodapés repetidos e mantém as colunas', () => {
    const p = (n: number, ...l: [number, ...string[]][]) => page([[30, '', 'Empresa Fictícia, Lda.'], [100, ...HEAD], ...l, [800, '', `Página ${n} de 2`]]);
    expect(parse([p(1, [120, '1.1', 'Linha contínua', 'ml', '10,00', '0,45', '4,50'], [135, '1.2', 'Linha tracejada', 'ml', '10,00', '0,30', '3,00']), p(2, [120, '1.3', 'Setas', 'un', '4,00', '20,00', '80,00'], [135, '1.4', 'Passadeiras', 'm2', '5,00', '9,00', '45,00'])])).toEqual([
      '1.1 | Linha contínua | ml | 10 | 0.45',
      '1.2 | Linha tracejada | ml | 10 | 0.3',
      '1.3 | Setas | un | 4 | 20',
      '1.4 | Passadeiras | m2 | 5 | 9',
    ]);
  });

  it('lista por preencher: a coluna do preço existe, mesmo vazia', () => {
    const rows = pdfRows([page([[100, ...HEAD], [120, '1.1', 'Linha contínua', 'ml', '10,00'], [135, '1.2', 'Setas', 'un', '4,00']])]);
    const { layout, items } = parseTable({ name: '', rows });
    expect(layout.cols.preco).toBe(4);
    expect(review(items)).toEqual(['2 artigo(s) sem preço: 1.1, 1.2']);
  });

  it('lê um PDF verdadeiro (criado aqui) e recusa um sem texto', async () => {
    const pdf = (draw: (d: PdfDoc) => void) => {
      const d = new PdfDoc({ w: 841.89, h: 595.28 });
      d.addPage();
      draw(d);
      return d.build({ title: 'Ensaio', author: 'x', created: new Date('2026-12-01') });
    };
    const f = pdf((d) => {
      const row = (y: number, a: string, t: string, u = '', q = '', p = '', v = '') => {
        d.text(40, y, a, { size: 9 });
        d.text(90, y, t, { size: 9 });
        d.text(500, y, u, { size: 9 });
        d.text(600, y, q, { size: 9, align: 'right' });
        d.text(680, y, p, { size: 9, align: 'right' });
        d.text(780, y, v, { size: 9, align: 'right' });
      };
      d.text(40, 40, 'LISTA DE PREÇOS UNITÁRIOS', { size: 14, bold: true });
      row(80, 'Art.º', 'Designação dos trabalhos', 'Un.', 'Quant.', 'Preço unit. (€)', 'Total (€)');
      row(100, '1', 'SINALIZAÇÃO HORIZONTAL');
      row(120, '1.1', 'Marcação de linha branca contínua com 0,12 m de largura, incluindo', 'ml', '1.250,00', '0,45', '562,50');
      row(131, '', 'pré-marcação e limpeza do pavimento');
      row(150, '1.2', 'Passagens para peões', 'm²', '80,00', '12,50 €', '1.000,00');
      row(170, '', 'Total', '', '', '', '1.562,50');
    });
    const { source, tables } = await readTables(f);
    expect(source).toBe('pdf');
    expect(short(parseTable(tables[0]).items)).toEqual(['# 1 SINALIZAÇÃO HORIZONTAL', '1.1 | Marcação de linha branca contínua com 0,12 m de largura, incluindo pré-marcação e limpeza do pavimento | ml | 1250 | 0.45', '1.2 | Passagens para peões | m² | 80 | 12.5']);
    await expect(readTables(pdf((d) => d.rect(10, 10, 100, 100, { fill: [0, 0, 0] })))).rejects.toThrow(/digitalização/);
    await expect(readTables(enc('%PDF-1.4 lixo'))).rejects.toThrow(/danificado|Invalid/);
  });
});

describe('lista nova no lugar da anterior', () => {
  it('os mesmos artigos mantêm as marcações e as quantidades à mão; o resto fica à vista', () => {
    const it0 = (id: string, code: string, text: string, unit = 'ml'): LpuItem => ({ id, kind: 'artigo', code, text, unit, qty: null, price: 1 });
    const entry = (itemId: string) => ({ id: itemId, itemId, date: '2026-12-01', qty: 1, notes: '', by: 'x', at: '' });
    const old: LpuData = { v: 1, file: { hash: '', name: '', mime: '', size: 0 }, importedAt: '', importedBy: '', items: [it0('a1', '1.1', 'Linha A'), it0('a2', '1.2', 'Linha B'), it0('a3', '1.3', 'Linha C')], links: { a1: ['x|'], a2: ['y|'], a3: ['z|'] }, ignored: [], entries: [entry('a1'), entry('a3')] };
    const r = carryOver(old, [it0('a1', '9.9', 'Nova'), it0('a2', '1.1.', 'Linha A corrigida'), it0('a3', '2.5', 'linha b')]);
    expect(r.items.map((i) => i.id)).toEqual(['a4', 'a1', 'a2']);
    expect(r.links).toEqual({ a1: ['x|'], a2: ['y|'] });
    expect(r.entries.map((e) => e.itemId)).toEqual(['a1']);
    expect(r.lost.map((e) => e.itemId)).toEqual(['a3']);
  });
});
