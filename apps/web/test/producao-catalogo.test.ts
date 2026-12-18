/** Catálogo e cálculo da sinalização horizontal, contra a tabela da empresa (escrita aqui à parte da carga inicial). */
import { describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { byGroup, lineArea, newLine, parseQty, possibleDuplicates, searchCatalog, submitProblems, totals, workedHours, type DocData } from '../src/features/producao/model';
import { placeholderPng } from '../src/features/producao/placeholderPng';

const el = (id: string) => CATALOG_SEED.find((c) => c.id === id)!;
const line = (id: string, qty: number) => newLine(el(id), { qty, by: 'X' });

const DASHED = `0,10 2,5/1 LBT/LBTA 0,071|0,10 1/1 LBT 0,050|0,10 2/5 LBT 0,029|0,10 4/10 LBT 0,029|0,10 5/2 LBT/LBTA 0,071|0,10 3/4 LBT 0,043|0,10 2/2 LBT 0,050|0,10 1,5/2 LBT 0,043
0,12 5/2 LBT/LBTA 0,086|0,12 1/1 LBT 0,060|0,12 4/10 LBT 0,034|0,12 3/4 LBT 0,051|0,12 0,5/0,5 LBT 0,060|0,12 3/3 LBT 0,060|0,12 1,5/2 LBT 0,051|0,12 2,5/1 LBT/LBTA 0,086|0,12 2/5 LBT 0,034|0,12 10/4 LBT/LBTA 0,086
0,15 1/1 LBT 0,075|0,15 10/4 LBT/LBTA 0,107|0,15 4/10 LBT 0,043|0,15 5/2 LBT/LBTA 0,107|0,15 1,5/2 LBT 0,064
0,20 1,5/2 LBT 0,086|0,20 1,5/1,5 LBT 0,100|0,20 40/30cm LBT 0,114|0,20 5/2 LBT/LBTA 0,143
0,25 1,5/2 LBT 0,107|0,25 5/2 LBT/LBTA 0,179|0,25 10/4 LBT/LBTA 0,179|0,25 40/30cm LBT 0,143
0,30 1,5/2 LBT 0,129|0,30 3/4 LBT 0,129|0,30 40/30cm LBT 0,171|0,40 40/40cm LBT 0,200`.split(/[|\n]/);

const MANUAL = `|Manual|1,000|m²
|Manual|1,000|m²
M8 / M8a|Paragem|1,000|m²
M9 / M9a|Cedência|1,000|m²
M11 / M11a|Passadeiras|1,000|m²
M10 / M10a|Ciclistas|1,000|m²
M19|Bandas Cromáticas|1,000|m²
|Manual|1,000|m²
M17 / M17a|Raias Oblíquas|4,500|m²
M17 / M17a|Raias Oblíquas|2,670|m²
M17 / M17a|Raias Oblíquas|1,000|m²
|Yellow Box|2,670|m²
M9a / M20|Triângulos|0,810|un
M9a / M20|Triângulos|2,580|un
M9a / M20|Triângulos|3,220|un
M20|Inscrições STOP|1,320|un
M20|Inscrições BUS|0,990|un
M20|Outras Inscrições|1,000|un
M21|Símbolos|0,384|un
M21|Símbolos|1,120|un
|Numeração|0,360|un
M18|Reg. Diário|0,150|ml
M20|Reg. Diário|3,220|un
M15 / A / B|Setas Sel. 6m|1,400|un
M15C / D|Setas Sel. 6m|2,400|un
M15|Setas Sel. 6m|3,400|un
M15 / A / B|Setas Sel. 7,5m|1,630|un
M15C|Setas Sel. 7,5m|2,630|un
M15|Setas Sel. 7,5m|3,630|un
M16a|Setas Desvio|3,770|un
M16a|Setas Desvio|4,190|un
M16b|Setas Desvio|1,870|un`.split('\n');
const pt = (v: number, d: number) => v.toFixed(d).replace('.', ',');

describe('catálogo de referência', () => {
  it('tracejadas: as 35 combinações, com o grupo e o fator da tabela', () => {
    const got = CATALOG_SEED.filter((c) => c.ratio).map((c) => `${pt(c.width!, 2)} ${c.ratio.replace(' ', '')} ${c.group} ${pt(c.factor!, 3)}`);
    expect(DASHED).toHaveLength(35);
    expect(got).toEqual(DASHED);
    expect(CATALOG_SEED.filter((c) => c.ratio).every((c) => c.code === '')).toBe(true); // código não indicado na origem
  });

  it('contínuas, guias e outras linhas Spray', () => {
    const g = (group: string) => CATALOG_SEED.filter((c) => c.group === group).map((c) => [c.code, c.width, c.factor]);
    expect(g('LBC')).toEqual([0.1, 0.12, 0.15, 0.2, 0.25, 0.3].map((w) => ['M1', w, w]));
    expect(g('Guia contínua')).toEqual([0.1, 0.12, 0.15, 0.2, 0.25].map((w) => ['M6', w, w]));
    expect(g('Guia dentada')).toEqual([[0.1, 0.2], [0.12, 0.24], [0.15, 0.3], [0.2, 0.4], [0.25, 0.5]].map(([w, f]) => ['M6a', w, f]));
    expect(['lbm', 'lbtd', 'lbta', 'bus'].map((i) => [el(i).code, el(i).factor])).toEqual([['M3', 0.15], ['M4', 0.12], ['M5', 0.15], ['M7 / M7a', 0.2]]);
    expect(CATALOG_SEED.filter((c) => c.type === 'spray').every((c) => c.unit === 'ml')).toBe(true);
  });

  it('marcação manual: 32 elementos individuais, com grupo, fator e unidade da tabela', () => {
    expect(CATALOG_SEED.filter((c) => c.type === 'manual').map((c) => `${c.code}|${c.group}|${pt(c.factor!, 3)}|${c.unit}`)).toEqual(MANUAL);
  });

  it('ids e designações únicos; nenhuma imagem dada como validada', () => {
    expect(new Set(CATALOG_SEED.map((c) => c.id)).size).toBe(87);
    expect(new Set(CATALOG_SEED.map((c) => `${c.group}|${c.name}`)).size).toBe(87);
    expect(CATALOG_SEED.every((c) => c.images.length && c.images.every((i) => i.hash === null))).toBe(true);
    expect(el('man-simbolos').images.map((i) => i.label)).toEqual(['Grávidas', 'Idosos', 'Crianças de colo', 'Carros elétricos']);
    expect(Buffer.from(placeholderPng()).subarray(1, 4).toString()).toBe('PNG');
  });

  it('pesquisa por código, grupo, largura e traço/espaço, sem acentos', () => {
    const ids = (q: string) => searchCatalog(CATALOG_SEED, q).map((c) => c.id);
    expect(ids('m1 0,10')).toContain('lbc-010');
    expect(ids('5/2 0.15')).toEqual(['lbt-015-5-2']);
    expect(ids('gravidas')).toEqual(['man-simbolos']);
    expect(ids('setas sel 7,5')).toHaveLength(3);
    expect(ids('xpto')).toEqual([]);
  });
});

describe('cálculo', () => {
  it('os cinco exemplos da especificação', () => {
    expect(lineArea(line('lbc-010', 100))).toBe(10);
    expect(lineArea(line('lbt-010-2-5', 100))).toBe(2.9);
    expect(lineArea(line('guia-dent-010', 100))).toBe(20);
    expect(lineArea(line('man-seta6-simples', 2))).toBe(2.8);
    expect(lineArea(line('man-deficiencia', 3))).toBe(1.152);
  });

  it('soma áreas efetivas (não quantidades), uma vez por linha; sem fator fica de fora e assinalada', () => {
    const a = line('lbc-010', 100);
    const b = line('man-deficiencia', 3);
    const c = { ...line('lbc-012', 50), factor: null };
    expect(totals([a, b, a, c])).toEqual({ spray: 10, manual: 1.152, total: 11.152, pending: 1, lines: 3 });
    expect(byGroup([a, b, line('lbc-012', 100)]).map((g) => [g.group, g.area])).toEqual([['LBC', 22], ['Símbolos', 1.152]]);
  });

  it('a linha guarda o fator e a imagem do momento', () => {
    const c = { ...el('man-bus'), images: [{ label: '', hash: 'a'.repeat(64) }] };
    const l = newLine(c, { qty: 1, by: 'X' });
    c.factor = 9;
    c.images = [{ label: '', hash: 'b'.repeat(64) }];
    expect([l.factor, l.imageHash, l.catalogVersion]).toEqual([0.99, 'a'.repeat(64), 1]);
    // variante por escolher: sem imagem, em vez da primeira
    const s = { ...el('man-simbolos'), images: [{ label: 'Idosos', hash: 'c'.repeat(64) }, { label: 'Grávidas', hash: null }] };
    expect(newLine(s, { qty: 1, by: 'X' }).imageHash).toBeNull();
    expect(newLine(s, { qty: 1, by: 'X', variant: 'Idosos' }).imageHash).toBe('c'.repeat(64));
  });

  it('quantidades escritas à portuguesa', () => {
    expect(['12,5', '1 234,5', '1.234,5', '3', '0.5'].map(parseQty)).toEqual([12.5, 1234.5, 1234.5, 3, 0.5]);
    expect(['', '0', '-1', 'abc', '1,2,3', '99999999'].map(parseQty)).toEqual([null, null, null, null, null, null]);
  });

  it('horas: pausas e trabalho noturno', () => {
    const h = (entrada: string, saida: string, pausaMin = 0) => workedHours({ entrada, saida, pausaMin });
    expect([h('08:00', '17:00', 60), h('22:00', '06:00', 30), h('08:00', ''), h('08:00', '08:00'), h('08:00', '08:30', 60), h('25:00', '08:00')]).toEqual([8, 7.5, null, null, null, null]);
  });

  it('o que falta para submeter e avisos de repetição', () => {
    const d = (o: Partial<DocData>) => ({ date: '2026-12-18', chefe: 'Ana', lines: [], ...o }) as unknown as DocData;
    expect(submitProblems('folha', d({}))).toEqual(['A folha ainda não tem medições.']);
    expect(submitProblems('diario', d({}))).toEqual([]);
    expect(submitProblems('folha', d({ chefe: ' ', lines: [{ ...line('lbc-010', 1), factor: null }] }))).toHaveLength(2);
    const x = line('lbc-010', 100);
    expect(possibleDuplicates([line('lbc-010', 100), line('lbc-010', 90)], [x])).toHaveLength(1);
  });
});
