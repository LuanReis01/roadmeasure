/** Folha de medições no modelo Excel da empresa: linhas, fórmulas, partes diárias e totais. Dados FICTÍCIOS. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { buildFolha, factorValue } from '../src/features/producao/folhaModelo';
import { ADDED_ROWS, MODEL_ROWS } from '../src/features/producao/folhaModelo/linhas';
import { newLine, totals, type CatalogItem, type ProdLine } from '../src/features/producao/model';
import type { XlsxRow } from '../src/features/producao/prodExport';
import type { ProdDoc } from '../src/features/producao/types';

const DIR = join(__dirname, '../src/features/producao/folhaModelo');
const assets = { styles: readFileSync(join(DIR, 'styles.xml'), 'utf8'), theme: readFileSync(join(DIR, 'theme.xml'), 'utf8'), logo: new Uint8Array(readFileSync(join(DIR, 'logo.png'))) };
const el = (id: string, o: Partial<CatalogItem> = {}): CatalogItem => ({ ...CATALOG_SEED.find((c) => c.id === id)!, ...o });
const line = (c: CatalogItem, qty: number, position?: 'eixo' | 'guias') => newLine(c, { qty, by: 'X', ...(position ? { position } : {}) });
const row = (l: ProdLine, date = '2026-12-19'): XlsxRow => ({ line: l, project: 'Obra fictícia', doc: { id: date, data: { date } } as ProdDoc });
const HEAD = { number: 'FM-0001', date: '19/12/2026', centroCusto: 'CC 1', empreitada: 'Obra fictícia', cliente: 'Cliente', note: 'Documento não aprovado.' };
const make = (rows: XlsxRow[]) => buildFolha(rows, HEAD, assets, { generatedBy: 'X', generatedAt: new Date('2026-12-19T10:00:00Z') });

/** Valor guardado e fórmula de cada célula. */
function cells(bytes: Uint8Array) {
  const all = new TextDecoder().decode(bytes);
  const xml = all.slice(all.indexOf('<worksheet'), all.indexOf('</worksheet>'));
  const out = new Map<string, { v: string; f?: string }>();
  for (const m of xml.matchAll(/<c r="([A-Z]+\d+)"[^>]*?(?:\/>|>(.*?)<\/c>)/g))
    if (m[2]) out.set(m[1], { v: /<(?:v|t)[^>]*>([^<]*)</.exec(m[2])![1], f: /<f>([^<]*)</.exec(m[2])?.[1] });
  const at = (b: string | null, c: string) => {
    let block = '';
    for (let r = 1; r < 140; r++) {
      block = out.get(`B${r}`)?.v ?? block;
      if ((b === null || block === b) && out.get(`C${r}`)?.v === c) return r;
    }
    return 0;
  };
  return { out, xml, at, n: (ref: string) => Number(out.get(ref)?.v) };
}
const raias = el('man-raias-030', { version: 2, factor: 0.2222222222 });
const dash = el('lbt-010-2.5-1', { version: 2, factor: 0.0714285714 });

describe('folha no modelo da empresa', () => {
  it('cada elemento do catálogo tem uma linha, e uma só', () => {
    const ids = [...MODEL_ROWS, ...ADDED_ROWS].map((r) => r.id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    const seed = new Set(CATALOG_SEED.map((c) => c.id));
    expect(ids.filter((i) => seed.has(i)).sort()).toEqual([...seed].sort());
    // os que as migrações 0019 e 0020 acrescentam são comparados com a base em db/test/fatores-folha.test.ts
    expect(ids.filter((i) => !seed.has(i))).toHaveLength(29);
    for (const r of [...MODEL_ROWS, ...ADDED_ROWS].filter((x) => seed.has(x.id))) {
      const c = el(r.id);
      expect(c.unit, r.id).toBe(r.unit);
      // a carga inicial tem outro fator; mudam com as migrações 0018 e 0019
      if (['man-bandas', 'man-inscricao-160', 'man-stop-400'].includes(r.id)) continue;
      expect(Math.abs(factorValue(r.f)! - c.factor!), r.id).toBeLessThan(0.0006);
    }
  });

  it('metros × área pintada, guias a dobrar, raias a dividir; os totais são os da aplicação', () => {
    const ls = [line(el('lbc-010'), 500), line(dash, 1000, 'eixo'), line(el('lbc-015'), 600, 'guias'), line(raias, 90), line(el('man-stop-160'), 3), line(el('man-cedencia'), 2)];
    const { out, n, at } = cells(make(ls.map((l) => row(l))));
    const r1 = at('LBC', '0.10');
    expect([n(`E${r1}`), n(`G${r1}`), out.get(`G${r1}`)!.f]).toEqual([500, 50, `E${r1}*D${r1}`]);
    const r2 = at('LBT', '0.10  2.5/1');
    expect(out.get(`D${r2}`)!.f).toBe('0.1*2.5/3.5');
    expect(n(`G${r2}`)).toBeCloseTo(71.428571, 5);
    const r3 = at('Guias', '0.15');
    expect([n(`E${r3}`), n(`G${r3}`)]).toEqual([1200, 180]);
    const r4 = at('Raias Obliquas', 'Área Envolvente (0,30)');
    expect([n(`D${r4}`), n(`G${r4}`), out.get(`G${r4}`)!.f]).toEqual([4.5, 20, `E${r4}/D${r4}`]);
    expect(n(`E${at('Cedência', 'Linha de cedência 0,50/0,50')}`)).toBe(2);
    const t = totals(ls);
    expect([n('D7'), n('D8'), n('D9')]).toEqual([t.spray, t.manual, t.total]);
    expect([n(out.get('D7')!.f!), n(out.get('D8')!.f!)].map((v) => v.toFixed(4))).toEqual([t.spray, t.manual].map((v) => v.toFixed(4)));
  });

  it('partes diárias: uma coluna por dia, e mais colunas quando há mais de 12 dias', () => {
    const c = el('lbc-010');
    const a = cells(make([row(line(c, 10), '2026-12-18'), row(line(c, 5), '2026-12-19'), row(line(c, 7), '2026-12-19')]));
    const r = a.at('LBC', '0.10');
    expect([a.out.get('I13')!.v, a.out.get('J13')!.v, a.n(`I${r}`), a.n(`J${r}`), a.out.get(`E${r}`)!.f]).toEqual(['18/12/2026', '19/12/2026', 10, 12, `SUM(I${r}:T${r})`]);
    const many = cells(make(Array.from({ length: 14 }, (_, i) => row(line(c, 1), `2026-12-${String(i + 1).padStart(2, '0')}`))));
    expect([many.n('E14'), many.out.get('E14')!.f, many.out.get('V13')!.v]).toEqual([14, 'SUM(I14:V14)', '14/12/2026']);
  });

  it('um fator antigo fica na sua linha; elemento novo e guia tracejada são acrescentados', () => {
    const ls = [line(raias, 45), line(el('man-raias-030'), 10), line(dash, 100, 'guias'), line(el('lbc-010', { id: 'novo', name: 'Linha nova', group: 'Nova', factor: 0.4 }), 10), line(el('lbc-012', { factor: null }), 8)];
    const a = cells(make(ls.map((l) => row(l))));
    const old = a.at('Raias Obliquas', 'Área Envolvente (0,30) (outro fator)');
    expect([a.n(`G${old - 1}`).toFixed(4), a.n(`G${old}`), a.out.get(`G${old}`)!.f]).toEqual(['10.0000', 45, `E${old}*D${old}`]);
    expect(a.n(`E${a.at('Guias', '0.10  2.5/1')}`)).toBe(200);
    expect(a.n(`G${a.at('Nova', 'Linha nova')}`)).toBe(4);
    const p = a.at('LBC', '0.12 (fator por confirmar)');
    expect([a.out.has(`D${p}`), a.n(`G${p}`)]).toEqual([false, 0]);
    expect(a.n('D9')).toBeCloseTo(totals(ls).total, 5);
  });

  it('bandas cromáticas contam a dobrar; uma medição antiga mantém o fator que tinha', () => {
    const area = (factor: number) => {
      const a = cells(make([row(line(el('man-bandas', { version: factor, factor }), 10))]));
      const r = a.at('Barras Transversais', 'Bandas Cromáticas');
      return [a.n(`D${r}`), a.n(`G${r}`), a.n('D8')];
    };
    expect(area(2)).toEqual([2, 20, 20]);
    expect(area(1)).toEqual([1, 10, 10]);
  });

  it('tipos por largura: só aparecem quando usados, com a fórmula e o nome do bloco uma vez', () => {
    const novo = (id: string, factor: number) => el('lbm', { id, factor, group: 'LBM', name: id });
    const none = cells(make([row(line(el('lbc-010'), 1))]));
    expect(none.at('LBM', '0.12  contínua + 5/2')).toBe(0);
    const ls = [line(novo('lbm-012-5-2', 0.2057142857), 100, 'eixo'), line(novo('lbm-015-4-10', 0.1928571429), 100, 'eixo')];
    const a = cells(make(ls.map((l) => row(l))));
    const r = a.at('LBM', '0.12  contínua + 5/2');
    expect([a.out.get(`B${r}`)!.v, a.out.get(`D${r}`)!.f, a.out.has(`B${r + 1}`), a.at('LBM', '0.15  contínua + 4/10')]).toEqual(['LBM', '0.12+0.12*5/7', false, r + 1]);
    expect(a.n(`G${r}`)).toBeCloseTo(20.571429, 5);
    expect(a.n('D9')).toBeCloseTo(totals(ls).total, 5);
  });

  it('passadeira por barras: 1,50 m² cada, ao lado da área realmente pintada', () => {
    const barra = el('man-passadeiras', { id: 'man-passadeiras-barra', factor: 1.5, unit: 'un', name: 'Passadeira por barras' });
    const ls = [line(el('man-passadeiras'), 10), line(barra, 7)];
    const a = cells(make(ls.map((l) => row(l))));
    const r = a.at('Barras Transversais', 'Passadeiras');
    expect([a.at('Barras Transversais', 'Passadeiras - barras 0.50 x 3.00m'), a.n(`G${r}`), a.out.get(`D${r + 1}`)!.f, a.n(`E${r + 1}`), a.n(`G${r + 1}`)]).toEqual([r + 1, 10, '0.5*3', 7, 10.5]);
    expect(a.n('D8')).toBe(totals(ls).manual);
    expect(cells(make([row(ls[0])])).at(null, 'Passadeiras - barras 0.50 x 3.00m')).toBe(0);
  });

  it('o ficheiro não leva nomes de pessoas do modelo', () => {
    const all = new TextDecoder().decode(make([row(line(el('lbc-010'), 1))]));
    expect(all).not.toMatch(/Liliana|Utilizador/);
    if (process.env.FOLHA_OUT) writeFileSync(process.env.FOLHA_OUT, make([row(line(el('lbc-010'), 500), '2026-12-18'), row(line(dash, 1000, 'eixo')), row(line(el('lbc-015'), 600, 'guias')), row(line(dash, 100, 'guias')), row(line(raias, 90)), row(line(el('man-raias-030'), 10)), row(line(el('man-stop-160'), 3)), row(line(el('man-cedencia'), 2)), row(line(el('man-simbolos'), 4))]));
  });
});
