/** PDF e Excel das folhas e diários: fórmulas, imagens incorporadas, proporções e avisos. Dados FICTÍCIOS. */
import { describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { needsImage, newLine, type DocData, type ProdLine } from '../src/features/producao/model';
import { encodeGrayPng, placeholderPng } from '../src/features/producao/placeholderPng';
import { buildProdPdf, buildProdXlsx, type ExportInput } from '../src/features/producao/prodExport';
import type { ProdDoc } from '../src/features/producao/types';
import { winAnsi } from '../src/features/report/pdfDoc';
import { unzipStore } from '../src/features/report/zip';

const HASH = 'a'.repeat(64);
const png = encodeGrayPng(new Uint8Array(100 * 50).fill(120), 100, 50); // 2:1
const line = (id: string, qty: number, o: Partial<ProdLine> = {}): ProdLine => ({ ...newLine(CATALOG_SEED.find((c) => c.id === id)!, { qty, by: 'Ana' }), ...o });
const doc = (o: Partial<ProdDoc>, d: Partial<DocData>): ProdDoc => ({
  id: crypto.randomUUID(), projectId: 'p', kind: 'folha', no: 1, status: 'rascunho', version: 1, workflow: null, step: null, deletedAt: null, createdAt: '2026-12-18T10:00:00Z', updatedAt: '2026-12-18T10:00:00Z',
  createdById: null, createdBy: 'Ana', updatedBy: 'Ana', events: [], syncRev: 1, opId: null, sent: [], reason: '', pendingSubmit: null, conflict: null, syncError: null,
  data: { number: '', date: '2026-12-18', cliente: 'Cliente & Filhos', local: '', centroCusto: '', chefe: 'Ana', responsavel: '', notes: '', lines: [], photos: [], folhas: [], equipa: [], meios: [], materiais: [], textos: {}, ...d },
  ...o,
});
const folha = doc({}, { lines: [line('lbc-010', 100), line('lbc-012', 50), line('man-seta6-simples', 2, { imageHash: HASH }), line('man-deficiencia', 3)] });
const input = (o: Partial<ExportInput> = {}): ExportInput => ({
  doc: folha, linked: [], projectName: 'Empreitada fictícia', generatedBy: 'Ana', generatedAt: new Date('2026-12-18T12:00:00Z'), appVersion: 'v0', images: new Map([[HASH, { png, width: 100, height: 50 }]]), photos: new Map(), ...o,
});
const open = (b: Uint8Array) => unzipStore(b);
const text = (m: Map<string, Uint8Array>, n: string) => new TextDecoder().decode(m.get(n)!);
const pdfHas = (b: Uint8Array, s: string) => Buffer.from(b).toString('latin1').includes(winAnsi(s).map((c) => c.toString(16).padStart(2, '0')).join(''));

describe('Excel', () => {
  it('área por fórmula, somas por fórmula e valores certos', () => {
    const f = open(buildProdXlsx(input()));
    const med = text(f, 'xl/worksheets/sheet2.xml');
    expect(med).toContain('<f>F2*G2</f><v>10</v>');
    expect(med).toContain('<f>F5*G5</f><v>1.152</v>');
    const sum = text(f, 'xl/worksheets/sheet3.xml');
    expect(sum).toContain(`SUMIFS('Medições'!$I$2:$I$5,'Medições'!$A$2:$A$5,&quot;Spray&quot;,'Medições'!$B$2:$B$5,&quot;LBC&quot;)</f><v>16</v>`);
    // 16 (Spray) + 2,8 + 1,152 (Manual): as linhas somadas são mesmo as dos dois totais
    const total = /<c r="D(\d+)"[^>]*><f>SUM\(D(\d+):D(\d+)\)<\/f><v>19\.952<\/v>/.exec(sum)!;
    expect(Number(total[1]) - 1).toBe(Number(total[3]));
    expect(sum).toContain(`<c r="A${total[2]}" t="inlineStr" s="1"><is><t xml:space="preserve">Total Spray`);
    expect(text(f, 'xl/worksheets/sheet1.xml')).toContain('Cliente &amp; Filhos');
  });

  it('imagens incorporadas, na proporção original, sem ligações externas; a pendente é identificada', () => {
    const f = open(buildProdXlsx(input()));
    const media = [...f.keys()].filter((n) => n.startsWith('xl/media/'));
    expect(media).toHaveLength(2); // a pendente (uma vez só) e o desenho
    expect(media.some((n) => Buffer.from(f.get(n)!).equals(Buffer.from(png)))).toBe(true);
    expect(media.some((n) => Buffer.from(f.get(n)!).equals(Buffer.from(placeholderPng())))).toBe(true);
    const dr = text(f, 'xl/drawings/drawing1.xml');
    expect(dr.match(/<xdr:pic>/g)).toHaveLength(2); // as duas linhas não levam imagem
    expect(dr).toContain('Imagem pendente: Símbolo Pessoas Portadoras de Deficiência');
    expect(dr).not.toContain('Linha branca');
    const ext = [...dr.matchAll(/<xdr:ext cx="(\d+)" cy="(\d+)"/g)].map((m) => Number(m[1]) / Number(m[2]));
    expect(ext[0]).toBeCloseTo(2, 2);
    expect(ext[1]).toBeCloseTo(160 / 120, 2);
    expect(text(f, 'xl/drawings/_rels/drawing1.xml.rels')).not.toContain('External');
    expect(text(f, '[Content_Types].xml')).toContain('Extension="png"');
    expect(text(f, 'xl/worksheets/sheet2.xml')).toContain('<drawing r:id="rId1"/>');
  });

  it('diário com folha associada: cada medição uma vez, horas somadas, secções preenchidas', () => {
    const d = doc({ kind: 'diario' }, {
      lines: [line('lbc-010', 10)], folhas: [folha.id],
      equipa: [{ id: '1', nome: 'Rui', funcao: 'Pintor', entrada: '08:00', saida: '17:00', pausaMin: 60 }, { id: '2', nome: 'Eva', funcao: '', entrada: '08:00', saida: '12:00', pausaMin: 0 }],
      textos: { seguranca: { epi: 'Coletes e botas' } },
    });
    const f = open(buildProdXlsx(input({ doc: d, linked: [folha, folha] })));
    const s1 = text(f, 'xl/worksheets/sheet1.xml');
    expect(s1).toContain('Coletes e botas');
    const t = /<f>SUM\(F(\d+):F(\d+)\)<\/f><v>12<\/v>/.exec(s1)!;
    expect(s1).toContain(`<c r="A${t[1]}" t="inlineStr"><is><t xml:space="preserve">Rui`);
    expect(s1).toContain(`<c r="A${t[2]}" t="inlineStr"><is><t xml:space="preserve">Eva`);
    expect(text(f, 'xl/worksheets/sheet2.xml').match(/<f>F/g)).toHaveLength(5);
  });

  it('fator por confirmar: sem área nem zero inventado', () => {
    const d = doc({}, { lines: [line('lbc-010', 10, { factor: null })] });
    const med = text(open(buildProdXlsx(input({ doc: d }))), 'xl/worksheets/sheet2.xml');
    expect(med).toContain('por confirmar');
    expect(med).not.toContain('<f>');
  });
});

describe('PDF', () => {
  it('folha: secções, subtotais, total e aviso de não aprovada', () => {
    const b = buildProdPdf(input());
    for (const s of ['Folha de medições FM-0001', 'Marcação Spray', 'Marcação Manual', 'Subtotal LBC', 'Área total Spray', 'Total geral', '16,00 m²', 'Estado: Rascunho. Documento não aprovado.', 'M15 / A / B']) expect(pdfHas(b, s), s).toBe(true);
    expect(Buffer.from(b).toString('latin1')).toContain('/Width 160 /Height 120 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 19200');
  });

  it('só com linhas: nenhum desenho nem aviso de imagem pendente, no PDF e no Excel', () => {
    const d = doc({}, { lines: [line('lbc-010', 10), line('man-cedencia', 2), line('man-guia-m18', 5)] });
    expect(pdfHas(buildProdPdf(input({ doc: d })), 'Imagens')).toBe(false);
    const f = open(buildProdXlsx(input({ doc: d })));
    expect([...f.keys()].some((n) => n.startsWith('xl/media/') || n.startsWith('xl/drawings/'))).toBe(false);
    const missing = CATALOG_SEED.filter(needsImage);
    expect(missing.some((c) => c.type === 'spray')).toBe(false);
    expect(missing).toHaveLength(CATALOG_SEED.filter((c) => c.type === 'manual').length - 3);
  });

  it('aprovado só se não houver nada por enviar', () => {
    expect(pdfHas(buildProdPdf(input({ doc: { ...folha, status: 'aprovado' } })), 'Aprovado.')).toBe(true);
    expect(pdfHas(buildProdPdf(input({ doc: { ...folha, status: 'aprovado', opId: 'x' } })), 'sem valor de aprovação')).toBe(true);
  });

  it('diário grande: cabe em várias páginas, com equipa, validações e numeração', () => {
    const d = doc({ kind: 'diario', events: [{ id: 'e', at: '2026-12-18T12:00:00Z', action: 'devolver', from: 'submetido', to: 'devolvido', userId: 'u', user: 'Rui', func: 'encarregado', notes: '', reason: 'falta a zona', version: 1 }] }, {
      lines: Array.from({ length: 120 }, (_, k) => line('lbc-010', k + 1)),
      equipa: [{ id: '1', nome: 'Rui', funcao: 'Pintor', entrada: '22:00', saida: '06:00', pausaMin: 0 }],
      textos: { qualidade: { superficie: 'Seca e limpa' } },
      photos: [{ id: 'f', sha256: '', lineId: null, caption: 'Antes', by: 'Ana', at: '2026-12-18T10:00:00Z' }],
    });
    const b = buildProdPdf(input({ doc: d }));
    for (const s of ['Seca e limpa', 'falta a zona', 'Encarregado', 'Fotografia não disponível neste aparelho', 'página 1 de']) expect(pdfHas(b, s), s).toBe(true);
    expect((Buffer.from(b).toString('latin1').match(/\/Type \/Page /g) ?? []).length).toBeGreaterThan(3); // as linhas, sem imagem, ocupam menos altura
  });
});
