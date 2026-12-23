/** Memória de cálculo do projeto: as contas por extenso, iguais às do auto e sem preços. Lista e medições FICTÍCIAS. */
import './browser-env';
import { describe, expect, it } from 'vitest';
import { ALL, computeAuto, monthRange, projectLines } from '../src/features/documentos/auto';
import type { LpuData, LpuItem } from '../src/features/documentos/lpuModel';
import { calcIn, computeMemory, whyNot } from '../src/features/documentos/memory';
import { buildMemoryXlsx } from '../src/features/documentos/memoryExport';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { newLine, type DocStatus, type ProdLine } from '../src/features/producao/model';
import type { ProdDoc } from '../src/features/producao/types';
import { unzipStore } from '../src/features/report/zip';

const cat = (id: string) => CATALOG_SEED.find((c) => c.id === id)!;
const line = (id: string, qty: number, o: Partial<Parameters<typeof newLine>[1]> = {}) => newLine(cat(id), { qty, by: 'Mede', ...o });
let no = 0;
const doc = (date: string, lines: ProdLine[], o: Partial<ProdDoc> = {}) =>
  ({ id: crypto.randomUUID(), projectId: 'p', kind: 'folha', no: ++no, status: 'rascunho' as DocStatus, deletedAt: null, opId: null, data: { date, number: '', local: 'EN 0', lines }, ...o }) as unknown as ProdDoc;
const art = (id: string, code: string, unit: string, price: number | null): LpuItem => ({ id, kind: 'artigo', code, text: `Artigo ${code}`, unit, qty: null, price });
const bars = { n: 6, length: 4, width: 0.5 };

const guias = line('guia-cont-020', 125.3, { position: 'guias' });
const pass = line('man-passadeiras', 0, { bars });
const d: LpuData = {
  v: 1, file: { hash: '', name: 'lpu.xlsx', mime: '', size: 0 }, importedAt: '', importedBy: '', ignored: ['man-bus|'],
  items: [{ ...art('c', '1', '', null), kind: 'capitulo' }, art('g', '1.1', 'ml', 7.77), art('p', '1.2', 'un', 88.88), art('v', '1.3', 'vg', 999.99), art('z', '1.4', 'ml', 1)],
  links: { g: ['guia-cont-020|'], p: ['man-passadeiras|'] },
  entries: [{ id: 'e1', itemId: 'v', date: '2026-12-05', qty: 0.4, notes: 'Montagem', by: 'Chefia', at: '' }],
};
const docs = [
  doc('2026-11-20', [line('guia-cont-020', 100, { position: 'guias' })]),
  doc('2026-12-03', [guias, line('man-seta6-simples', 2)]),
  doc('2026-12-04', [pass, line('man-bus', 1)]),
  doc('2026-12-05', [line('guia-cont-020', 999, { position: 'guias' })], { status: 'cancelado' }),
];
const lines = projectLines(docs, 'p');

describe('memória de cálculo', () => {
  it('a conta por extenso, na unidade do artigo', () => {
    expect(calcIn('ml', guias)).toBe('2 × 125,3 ml');
    expect(calcIn('m²', guias)).toMatch(/^2 × 125,3 ml × 0,2/);
    expect(calcIn('ml', pass)).toBe('6 × 4,00 m');
    expect(calcIn('un', pass)).toBe('1 un');
    expect(calcIn('un', line('man-stop-barra', 0, { bars: { n: 2, length: 3.5, width: 0.5 } }))).toBe('2 un');
    expect(whyNot({ ...guias, factor: null })).toBe('fator por confirmar');
    expect(whyNot(guias)).toBe('medida em ml');
  });

  it('por artigo, com as mesmas quantidades do auto; o que está por associar também se vê', () => {
    const m = computeMemory(d, lines);
    expect(m.map((g) => [g.kind, g.key])).toEqual([['artigo', 'g'], ['artigo', 'p'], ['artigo', 'v'], ['por-associar', 'man-seta6-simples|'], ['fora', 'man-bus|']]);
    const auto = new Map(computeAuto(d, lines, ALL).rows.map((r) => [r.item.id, r.qty]));
    for (const g of m.slice(0, 3)) expect(g.qty).toEqual(auto.get(g.key));
    expect(m[0].rows.map((r) => [r.calc, r.qty])).toEqual([['2 × 100 ml', 200], ['2 × 125,3 ml', 250.6]]);
    expect(m[2].rows).toMatchObject([{ calc: '', qty: 0.4, entry: { notes: 'Montagem' } }]);
    expect(m[3]).toMatchObject({ unit: 'm²', code: '', title: expect.stringMatching(/M15/), qty: { total: 2.8 } });
  });

  it('num mês, só as linhas desse mês, com o anterior e o acumulado', () => {
    const g = computeMemory(d, lines, monthRange('2026-12'))[0];
    expect(g.rows.map((r) => r.date)).toEqual(['2026-12-03']);
    expect(g.qty).toEqual({ before: 200, period: 250.6, total: 450.6 });
    expect(computeMemory(d, lines, monthRange('2026-10'))).toEqual([]);
  });

  it('sem lista de preços vai por marcação, em área pintada', () => {
    const m = computeMemory(null, lines);
    expect(m.every((g) => g.unit === 'm²' && g.kind === 'marcacao')).toBe(true);
    expect(m.find((g) => g.key === 'man-passadeiras|')).toMatchObject({ qty: { total: 12 }, rows: [{ calc: '6 × 4,00 m × 0,50 m' }] });
    expect(m.flatMap((g) => g.rows)).toHaveLength(5);
  });

  it('medição que não dá para contar: aparece, sem quantidade e fora da soma', () => {
    const [g] = computeMemory({ ...d, links: { p: ['guia-cont-020|'] } }, lines);
    expect(g).toMatchObject({ key: 'p', qty: { total: 0 }, rows: [{ qty: null }, { qty: null }] });
  });

  it('Excel: contas, subtotais e nenhum preço', async () => {
    const info = { project: 'Empreitada fictícia', by: 'Mede', at: new Date('2026-12-23T10:00:00Z') };
    const text = async (b: Uint8Array) => {
      const dec = new TextDecoder();
      return [...(await unzipStore(b))].map(([, x]) => dec.decode(x)).join('');
    };
    const all = await text(buildMemoryXlsx(computeMemory(d, lines), { ...info, period: 'Desde o início', range: ALL }));
    for (const s of ['2 × 125,3 ml', 'ROUND(SUM(E', '<v>450.6</v>', 'Ainda sem artigo no auto', 'Fora do auto', 'Montagem', 'EN 0']) expect(all).toContain(s);
    for (const s of ['7.77', '88.88', '999.99', '€']) expect(all).not.toContain(s);
    const month = await text(buildMemoryXlsx(computeMemory(d, lines, monthRange('2026-12')), { ...info, period: 'Dezembro', range: monthRange('2026-12') }));
    for (const s of ['Neste período', 'Anterior', 'Acumulado']) expect(month).toContain(s);
  });
});
