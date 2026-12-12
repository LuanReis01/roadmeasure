import { describe, expect, it } from 'vitest';
import type { LonLat } from '@roadmeasure/geo';
import { quantities, type Measurement } from '../src/features/measure/db';
import { buildReport, describeFilters, filterMeasurements, reportFileName, type ReportMeta } from '../src/features/report/reportModel';
import { MEASURE_COLUMNS, buildXlsx, colName, excelSerial } from '../src/features/report/xlsx';
import { buildPdf } from '../src/features/report/reportPdf';
import { fit, hexUtf16, textWidth, winAnsi } from '../src/features/report/pdfDoc';
import { crc32, unzipStore, zipStore } from '../src/features/report/zip';

let seq = 0;
const mk = (p: Partial<Measurement>): Measurement => ({
  id: `m${++seq}`,
  name: `Medição ${seq}`,
  kind: 'linha',
  coords: [],
  origin: 'desenho',
  width: null,
  multiplier: 1,
  notes: '',
  road: null,
  pkStart: null,
  pkEnd: null,
  pkQuality: null,
  pkSource: null,
  gpsAccuracy: null,
  createdAt: '2026-12-10T09:00:00Z',
  updatedAt: '2026-12-10T09:00:00Z',
  projectId: 'p1',
  rev: 1,
  deviceId: 'd',
  createdBy: 'ana',
  updatedBy: 'ana',
  deletedAt: null,
  calcVersion: 1,
  breaks: null,
  trackId: null,
  ...p,
});

const L1: LonLat[] = [[-8.43, 40.2], [-8.42, 40.2], [-8.415, 40.205]];
const L2: LonLat[] = [[-8.5, 40.1], [-8.49, 40.1]];
const AREA: LonLat[] = [[-8.43, 40.21], [-8.429, 40.21], [-8.429, 40.2105], [-8.43, 40.2105]];
const PTS: LonLat[] = [[-8.44, 40.2], [-8.441, 40.2], [-8.442, 40.2]];
const TRACK: LonLat[] = [[-8.45, 40.19], [-8.449, 40.19], [-8.448, 40.191], [-8.447, 40.191]];

const DATA: Measurement[] = [
  mk({ name: 'Linha contínua A25', kind: 'linha', coords: L1, width: 0.15, multiplier: 2, road: 'A25', pkStart: 12_000, pkEnd: 13_350, pkQuality: 'observado', pkSource: 'Referências observadas', origin: 'pk' }),
  mk({ name: 'Guia EN1', kind: 'linha', coords: L2, width: 0.12, road: 'EN1', createdAt: '2026-12-11T10:00:00Z', notes: 'Junto à rotunda' }),
  mk({ name: 'Zebrado', kind: 'area', coords: AREA, multiplier: 3, road: 'A25' }),
  mk({ name: 'Sinais verticais', kind: 'pontos', coords: PTS, multiplier: 2 }),
  mk({ name: 'Percurso de carro', kind: 'percurso', coords: TRACK, breaks: [1], gpsAccuracy: 6, origin: 'gps', createdAt: '2026-12-12T08:00:00Z' }),
  mk({ name: 'Distância de visibilidade', kind: 'distancia', coords: [L2[0], L1[0]] }),
  mk({ name: '=HYPERLINK("http://x")', kind: 'linha', coords: L2 }), // texto que parece fórmula
  mk({ name: 'Apagada', kind: 'linha', coords: L1, deletedAt: '2026-12-11T00:00:00Z' }),
];

const meta = (over: Partial<ReportMeta> = {}): ReportMeta => ({
  title: 'Relatório de medições',
  projectName: 'Conservação A25 — Lote 2',
  generatedBy: 'ana@empresa.pt',
  generatedAt: new Date(2026, 11, 12, 15, 30),
  filters: {},
  appVersion: 'v0.8.0',
  ...over,
});

/** Totais recalculados de forma independente com `quantities` (o mesmo cálculo do painel). */
function expected(list: Measurement[]) {
  const t = { lengthM: 0, areaM2: 0, paintedM2: 0, units: 0, count: list.length };
  for (const m of list) {
    const q = quantities(m);
    if (q.main.unit === 'm') t.lengthM += q.main.value;
    else if (q.main.unit === 'm²') t.areaM2 += q.main.value;
    else t.units += q.main.value;
    if (q.extra) t.paintedM2 += q.extra.value;
  }
  return t;
}

describe('relatório — conteúdo e totais', () => {
  const rep = buildReport(DATA, meta());
  const live = DATA.filter((m) => !m.deletedAt);

  it('totais do relatório = totais calculados (apagadas não entram)', () => {
    const e = expected(live);
    expect(rep.rows).toHaveLength(7);
    expect(rep.totals.count).toBe(7);
    expect(rep.totals.lengthM).toBeCloseTo(e.lengthM, 9);
    expect(rep.totals.areaM2).toBeCloseTo(e.areaM2, 9);
    expect(rep.totals.paintedM2).toBeCloseTo(e.paintedM2, 9);
    expect(rep.totals.units).toBe(6); // 3 pontos × 2
  });

  it('totais por tipo e por estrada somam o total geral', () => {
    for (const groups of [rep.byKind, rep.byRoad]) {
      const sum = (k: 'lengthM' | 'areaM2' | 'paintedM2' | 'units' | 'count') => groups.reduce((s, g) => s + g[k], 0);
      expect(sum('count')).toBe(rep.totals.count);
      expect(sum('lengthM')).toBeCloseTo(rep.totals.lengthM, 9);
      expect(sum('areaM2')).toBeCloseTo(rep.totals.areaM2, 9);
      expect(sum('paintedM2')).toBeCloseTo(rep.totals.paintedM2, 9);
      expect(sum('units')).toBe(rep.totals.units);
    }
    expect(rep.byRoad.map((g) => g.key)).toEqual(['A25', 'EN1', 'Sem estrada associada']);
    expect(rep.byKind[0].key).toBe('linha');
  });

  it('ordenado por estrada e PK; numeração contínua', () => {
    expect(rep.rows.map((r) => r.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(rep.rows[0].road).toBe('A25');
    expect(rep.rows[0].pkStart).toBe('12+000');
  });

  it('PK apresentados como calculados, nunca como oficiais', () => {
    const r = rep.rows.find((x) => x.road === 'A25' && x.pkStart)!;
    expect(r.pkNote).toMatch(/^PK calculado a partir de referências observadas/);
    expect(rep.notes.join(' ')).toMatch(/não são PK oficiais/);
    const ofc = buildReport([mk({ kind: 'linha', coords: L1, road: 'A1', pkStart: 0, pkEnd: 100, pkQuality: 'oficial', pkSource: 'IP — marcos' })], meta()).rows[0];
    expect(ofc.pkNote).toBe('PK calculado a partir de PK com fonte oficial declarada (IP — marcos)');
  });

  it('filtros: tipo, estrada e datas (inclusivas)', () => {
    expect(filterMeasurements(DATA, { kinds: ['area', 'pontos'] }).map((m) => m.name)).toEqual(['Zebrado', 'Sinais verticais']);
    expect(filterMeasurements(DATA, { road: 'a25' })).toHaveLength(2);
    expect(filterMeasurements(DATA, { from: '2026-12-11', to: '2026-12-11' }).map((m) => m.name)).toEqual(['Guia EN1']);
    expect(filterMeasurements(DATA, { from: '2026-12-12' }).map((m) => m.name)).toEqual(['Percurso de carro']);
    expect(describeFilters({})).toBe('todas as medições do projeto');
    expect(describeFilters({ road: 'a25', from: '2026-12-01', to: '2026-12-31' })).toBe('estrada A25 · criadas de 01/12/2026 até 31/12/2026');
  });

  it('nome do ficheiro sem acentos nem caracteres especiais', () => {
    expect(reportFileName(meta(), 'pdf')).toBe('Relatorio_Conservacao_A25_Lote_2_20261212.pdf');
  });
});

// —— Excel ——
const attr = (xml: string, re: RegExp) => [...xml.matchAll(re)];
function sheetCells(xml: string): Map<string, { v?: string; f?: string; t?: string; text?: string }> {
  const out = new Map();
  for (const m of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*)>(.*?)<\/c>/g)) {
    const t = /t="(\w+)"/.exec(m[2])?.[1];
    out.set(m[1], {
      t,
      v: /<v>(.*?)<\/v>/.exec(m[3])?.[1],
      f: /<f>(.*?)<\/f>/.exec(m[3])?.[1],
      text: /<t[^>]*>(.*?)<\/t>/.exec(m[3])?.[1],
    });
  }
  return out;
}
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

describe('relatório Excel (.xlsx)', () => {
  const rep = buildReport(DATA, meta());
  const files = unzipStore(buildXlsx(rep));
  const dec = new TextDecoder();
  const read = (n: string) => dec.decode(files.get(n)!);

  it('pacote completo e válido (CRC verificados), 3 folhas', () => {
    for (const f of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'docProps/core.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml']) {
      expect(files.has(f), f).toBe(true);
    }
    expect(attr(read('xl/workbook.xml'), /<sheet name="([^"]+)"/g).map((m) => m[1])).toEqual(['Resumo', 'Medições', 'Por estrada']);
    // XML bem formado (aberturas/fechos equilibrados nas folhas)
    for (const i of [1, 2, 3]) {
      const x = read(`xl/worksheets/sheet${i}.xml`);
      expect((x.match(/<row /g) ?? []).length).toBe((x.match(/<\/row>/g) ?? []).length);
      expect((x.match(/<c /g) ?? []).length).toBe((x.match(/<\/c>/g) ?? []).length);
    }
  });

  it('folha Medições: uma linha por medição; quantidades = cálculo da aplicação', () => {
    const cells = sheetCells(read('xl/worksheets/sheet2.xml'));
    const qCol = colName(MEASURE_COLUMNS.indexOf('Quantidade'));
    const uCol = colName(MEASURE_COLUMNS.indexOf('Unidade'));
    expect(cells.get('A1')!.text).toBe('Nº');
    rep.rows.forEach((r, i) => {
      expect(Number(cells.get(`${qCol}${i + 2}`)!.v)).toBeCloseTo(r.quantity, 9);
      expect(cells.get(`${uCol}${i + 2}`)!.text).toBe(r.unit);
    });
    expect(cells.has(`A${rep.rows.length + 2}`)).toBe(false);
    // nome que parece fórmula fica como texto
    const inj = [...cells.values()].find((c) => c.text && unesc(c.text).startsWith('=HYPERLINK'));
    expect(inj?.t).toBe('inlineStr');
    expect(inj?.f).toBeUndefined();
  });

  it('resumo: identificação e totais como fórmulas com o valor calculado', () => {
    const x = read('xl/worksheets/sheet1.xml');
    const cells = sheetCells(x);
    const texts = [...cells.values()].map((c) => (c.text ? unesc(c.text) : ''));
    for (const t of ['Projeto', 'Conservação A25 — Lote 2', 'Gerado por', 'ana@empresa.pt', 'Data', 'Unidades', 'todas as medições do projeto']) expect(texts).toContain(t);
    expect(Number(cells.get('B5')!.v)).toBeCloseTo(excelSerial(new Date(2026, 11, 12, 15, 30)), 6);
    // linha "Total" (12): contagem, m, m², m² pintados, un
    expect(cells.get('A12')!.text).toBe('Total');
    expect(unesc(cells.get('C12')!.f!)).toBe(`SUMIF('Medições'!$L$2:$L$8,"m",'Medições'!$K$2:$K$8)`);
    expect(Number(cells.get('B12')!.v)).toBe(7);
    expect(Number(cells.get('C12')!.v)).toBeCloseTo(rep.totals.lengthM, 9);
    expect(Number(cells.get('D12')!.v)).toBeCloseTo(rep.totals.areaM2, 9);
    expect(Number(cells.get('E12')!.v)).toBeCloseTo(rep.totals.paintedM2, 9);
    expect(Number(cells.get('F12')!.v)).toBe(6);
  });

  it('por estrada: SOMA.SE.S por estrada e linha para medições sem estrada', () => {
    const cells = sheetCells(read('xl/worksheets/sheet3.xml'));
    expect(cells.get('A2')!.text).toBe('A25');
    expect(unesc(cells.get('C2')!.f!)).toContain(`'Medições'!$D$2:$D$8,"A25"`);
    expect(cells.get('A4')!.text).toBe('Sem estrada associada');
    expect(unesc(cells.get('B4')!.f!)).toBe(`COUNTIF('Medições'!$D$2:$D$8,"")`);
    expect(Number(cells.get('B4')!.v)).toBe(4);
  });

  it('relatório sem medições também é gerado', () => {
    const f = unzipStore(buildXlsx(buildReport([], meta())));
    expect(f.size).toBe(9);
  });
});

describe('ZIP', () => {
  it('CRC-32 conhecido e ida-e-volta', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const z = zipStore([{ name: 'a/ç.txt', data: new TextEncoder().encode('olá') }]);
    expect(new TextDecoder().decode(unzipStore(z).get('a/ç.txt')!)).toBe('olá');
  });
});

// —— PDF ——
const pdfHex = (s: string) => '<' + winAnsi(s).map((c) => c.toString(16).padStart(2, '0')).join('') + '>';
const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

describe('relatório PDF', () => {
  const rep = buildReport(DATA, meta());
  const pdf = latin1(buildPdf(rep, { background: [[[-8.46, 40.2], [-8.41, 40.2]]], backgroundAttribution: 'Eixos: RRN' }));

  it('estrutura PDF válida: cabeçalho, tabela xref com posições corretas, fim', () => {
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    const xrefAt = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xrefAt, xrefAt + 4)).toBe('xref');
    const entries = [...pdf.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    entries.forEach((off, i) => expect(pdf.slice(off, off + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
    // comprimento declarado de cada stream = comprimento real
    for (const m of pdf.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
      const start = m.index! + m[0].length;
      expect(pdf.slice(start + Number(m[1]), start + Number(m[1]) + 10)).toBe('\nendstream');
    }
  });

  it('identifica projeto, utilizador, data, unidades e totais', () => {
    for (const t of ['Relatório de medições', 'Conservação A25 — Lote 2', 'ana@empresa.pt', '12/12/2026 15:30', 'metros (m), metros quadrados (m²), unidades (un)', 'Linha contínua A25', 'A25 12+000–13+350']) {
      expect(pdf, t).toContain(pdfHex(t));
    }
    const nf = (v: number) => v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    expect(pdf).toContain(pdfHex(nf(rep.totals.lengthM)));
    expect(pdf).toContain(pdfHex(nf(rep.totals.paintedM2)));
  });

  it('metadados (título/autor) em UTF-16, com acentos e travessão corretos', () => {
    expect(pdf).toContain(`/Title ${hexUtf16('Relatório de medições — Conservação A25 — Lote 2')}`);
    expect(hexUtf16('ó—')).toBe('<FEFF00F32014>');
  });

  it('várias páginas com rodapé "Página i de N" em todas', () => {
    const many = Array.from({ length: 60 }, (_, i) => mk({ name: `Linha ${i + 1}`, kind: 'linha', coords: L1, width: 0.1, notes: 'Observação longa '.repeat(i % 4) }));
    const p = latin1(buildPdf(buildReport(many, meta())));
    const count = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(p)![1]);
    expect(count).toBeGreaterThan(2);
    for (let i = 1; i <= count; i++) expect(p).toContain(pdfHex(`Página ${i} de ${count}`));
    expect((p.match(/\/Type \/Page /g) ?? []).length).toBe(count);
  });

  it('relatório vazio gera PDF com aviso', () => {
    const p = latin1(buildPdf(buildReport([], meta())));
    expect(p).toContain(pdfHex('Sem medições para a seleção indicada.'));
  });

  it('ficheiros de exemplo para verificação manual (só com RM_REPORT_OUT)', async () => {
    const out = process.env.RM_REPORT_OUT;
    if (!out) return;
    const { writeFileSync } = await import('node:fs');
    const bg: LonLat[][] = [[[-8.46, 40.2], [-8.41, 40.2]], [[-8.43, 40.18], [-8.43, 40.22]]];
    writeFileSync(`${out}/exemplo.pdf`, buildPdf(rep, { background: bg, backgroundAttribution: 'Eixos: exemplo' }));
    writeFileSync(`${out}/exemplo.xlsx`, buildXlsx(rep));
  });

  it('texto em português na codificação WinAnsi; larguras e cortes', () => {
    expect(winAnsi('ção–²€→')).toEqual([0xe7, 0xe3, 0x6f, 0x96, 0xb2, 0x80, 0x2d, 0x3e]);
    expect(winAnsi('漢')).toEqual([63]);
    expect(textWidth('AAAA', 10)).toBeCloseTo(26.68, 2);
    const cut = fit('Uma designação muito comprida para a coluna', 60, 8.5);
    expect(cut.endsWith('…')).toBe(true);
    expect(textWidth(cut, 8.5)).toBeLessThanOrEqual(60);
  });
});
