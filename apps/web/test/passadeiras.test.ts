/** Passadeiras e barras de paragem: quantidade × comprimento × 0,50 m, sempre separadas. Dados FICTÍCIOS. */
import './browser-env';
import { beforeEach, describe, expect, it } from 'vitest';
import { measureDb } from '../src/features/measure/db';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { addToSheet, updateLine } from '../src/features/producao/docRepo';
import { BAR_WIDTH, barsQty, byGroup, calcText, categoryOf, choosable, hasBars, lineArea, newLine, qtyText, type Bars } from '../src/features/producao/model';
import { buildProdPdf, buildProdXlsx, type ExportInput } from '../src/features/producao/prodExport';
import { useToolMark } from '../src/features/producao/toolMark';
import { winAnsi } from '../src/features/report/pdfDoc';
import { unzipStore } from '../src/features/report/zip';

const item = (id: string) => CATALOG_SEED.find((c) => c.id === id)!;
const bars = (n: number, length: number, width = BAR_WIDTH): Bars => ({ n, length, width });
const line = (id: string, b: Bars) => newLine(item(id), { qty: 0, by: 'X', bars: b });

describe('conta', () => {
  it('6 marcas de 4 m com 0,50 m de largura são 12 m²', () => {
    const l = line('man-passadeiras', bars(6, 4));
    expect([l.qty, l.unit, lineArea(l), qtyText(l), calcText(l)]).toEqual([12, 'm²', 12, '6 × 4,00 m × 0,50 m', '6 × 4,00 m × 0,50 m']);
    expect(barsQty(bars(1, 3.35))).toBe(1.675);
    expect(barsQty(bars(2, 3.5, 0.6))).toBe(4.2);
  });

  it('só passadeiras e barras de paragem se medem assim, cada uma no seu grupo', () => {
    expect(CATALOG_SEED.filter(hasBars).map((c) => c.id)).toEqual(['man-stop-barra', 'man-passadeiras']);
    const ls = [line('man-passadeiras', bars(6, 4)), line('man-stop-barra', bars(1, 3.5)), line('man-passadeiras', bars(7, 3))];
    expect(byGroup(ls).map((g) => [g.group, g.lines.length, g.area])).toEqual([['Passadeiras', 2, 22.5], ['Paragem', 1, 1.75]]);
    expect(ls.map(categoryOf)).toEqual(['transversais', 'transversais', 'transversais']);
  });

  it('a passadeira de barras fixas de 3 m deixa de se poder escolher; as outras marcações não mudam', () => {
    expect(choosable({ id: 'man-passadeiras-barra', active: true })).toBe(false);
    expect(CATALOG_SEED.every(choosable)).toBe(true);
  });
});

describe('na folha', () => {
  beforeEach(async () => {
    await Promise.all([measureDb.prodDocs.clear(), measureDb.prodLog.clear(), measureDb.paintCatalog.clear()]);
    localStorage.clear();
  });
  const saved = async (id: string) => (await measureDb.prodDocs.get(id))!.data.lines[0];

  it('corrigir a quantidade ou o comprimento refaz a conta; escrever a área tira as barras', async () => {
    const l = line('man-passadeiras', bars(6, 4));
    const { docId } = await addToSheet('local', l);
    await updateLine(docId, l.id, { bars: bars(8, 4) });
    expect(await saved(docId)).toMatchObject({ qty: 16, bars: { n: 8, length: 4, width: 0.5 } });
    // mesma área com outras medidas: fica no histórico na mesma
    await updateLine(docId, l.id, { bars: bars(4, 8) });
    expect((await measureDb.prodLog.toArray()).some((e) => JSON.stringify(e).includes('8 × 4,00 m × 0,50 m → 4 × 8,00 m × 0,50 m'))).toBe(true);
    await updateLine(docId, l.id, { zone: 'EN1' });
    expect(await saved(docId)).toMatchObject({ qty: 16, zone: 'EN1', bars: { n: 4 } });
    await updateLine(docId, l.id, { qty: 5 });
    expect((await saved(docId)).bars).toBeUndefined();
    expect((await saved(docId)).qty).toBe(5);
  });

  it('a ferramenta Área não volta a propor a última passadeira contornada', async () => {
    await measureDb.paintCatalog.bulkAdd([item('man-passadeiras'), item('man-yellow-box')]);
    useToolMark.getState().setArea({ item: item('man-passadeiras'), variant: '' });
    useToolMark.setState({ area: undefined });
    await useToolMark.getState().load();
    expect(useToolMark.getState().area).toBeUndefined();
  });

  it('o PDF e o Excel mostram a conta', async () => {
    const { docId } = await addToSheet('local', line('man-passadeiras', bars(6, 4)));
    await addToSheet('local', line('man-stop-barra', bars(1, 3.5)));
    const doc = (await measureDb.prodDocs.get(docId))!;
    const input: ExportInput = { doc, linked: [], projectName: 'Obra fictícia', generatedBy: 'X', generatedAt: new Date('2026-12-20T12:00:00Z'), appVersion: 'v0', images: new Map(), photos: new Map() };
    const hex = (s: string) => winAnsi(s).map((c) => c.toString(16).padStart(2, '0')).join('');
    const pdf = Buffer.from(buildProdPdf(input)).toString('latin1');
    for (const s of ['6 × 4,00 m × 0,50 m', '1 × 3,50 m × 0,50 m', 'Subtotal Passadeiras', 'Subtotal Paragem']) expect(pdf.includes(hex(s)), s).toBe(true);
    const xml = new TextDecoder().decode(unzipStore(buildProdXlsx(input)).get('xl/worksheets/sheet2.xml')!);
    expect(xml).toContain('6 × 4,00 m × 0,50 m');
    expect(xml).toContain('<v>12</v>');
  });
});
