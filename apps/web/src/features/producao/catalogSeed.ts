/**
 * Catálogo de referência da sinalização horizontal (v1), fornecido pela empresa (Fase 2).
 *
 * É só a carga inicial: a aplicação lê sempre o catálogo guardado (aparelho/base central), que é
 * versionado e editável por quem tiver essa permissão. Os FATORES são os da tabela da empresa e
 * nunca se recalculam a partir da largura, do traço/espaço ou da geometria.
 * Código RST vazio = não indicado na tabela de origem (não é inventado).
 *
 * Alterar este ficheiro obriga a uma migração nova: a 0015 leva exatamente estes valores
 * (db/test/producao.test.ts compara os dois).
 */
import type { CatalogItem, MarkType, MarkUnit } from './model';

export const SEED_SOURCE = 'Tabela de medições da empresa (Fase 2)';

const item = (id: string, type: MarkType, code: string, group: string, name: string, factor: number, unit: MarkUnit, o: { width?: number; ratio?: string; variants?: string[] } = {}): CatalogItem => ({
  id,
  version: 1,
  type,
  code,
  group,
  name,
  width: o.width ?? null,
  ratio: o.ratio ?? '',
  factor,
  unit,
  source: SEED_SOURCE,
  active: true,
  images: (o.variants ?? ['']).map((label) => ({ label, hash: null })),
});

const w2 = (w: number) => w.toFixed(2).replace('.', ',');
const key = (w: number) => String(Math.round(w * 100)).padStart(3, '0');

const series = (prefix: string, code: string, group: string, name: string, rows: [number, number][]) =>
  rows.map(([w, f]) => item(`${prefix}-${key(w)}`, 'spray', code, group, `${name} ${w2(w)} m`, f, 'ml', { width: w }));

/** Linha branca tracejada: largura → [traço/espaço, grupo, fator]. B = LBT/LBTA. */
const B = 'LBT/LBTA';
const DASHED: [number, [string, string, number][]][] = [
  [0.1, [['2,5/1', B, 0.071], ['1/1', 'LBT', 0.05], ['2/5', 'LBT', 0.029], ['4/10', 'LBT', 0.029], ['5/2', B, 0.071], ['3/4', 'LBT', 0.043], ['2/2', 'LBT', 0.05], ['1,5/2', 'LBT', 0.043]]],
  [0.12, [['5/2', B, 0.086], ['1/1', 'LBT', 0.06], ['4/10', 'LBT', 0.034], ['3/4', 'LBT', 0.051], ['0,5/0,5', 'LBT', 0.06], ['3/3', 'LBT', 0.06], ['1,5/2', 'LBT', 0.051], ['2,5/1', B, 0.086], ['2/5', 'LBT', 0.034], ['10/4', B, 0.086]]],
  [0.15, [['1/1', 'LBT', 0.075], ['10/4', B, 0.107], ['4/10', 'LBT', 0.043], ['5/2', B, 0.107], ['1,5/2', 'LBT', 0.064]]],
  [0.2, [['1,5/2', 'LBT', 0.086], ['1,5/1,5', 'LBT', 0.1], ['40/30 cm', 'LBT', 0.114], ['5/2', B, 0.143]]],
  [0.25, [['1,5/2', 'LBT', 0.107], ['5/2', B, 0.179], ['10/4', B, 0.179], ['40/30 cm', 'LBT', 0.143]]],
  [0.3, [['1,5/2', 'LBT', 0.129], ['3/4', 'LBT', 0.129], ['40/30 cm', 'LBT', 0.171]]],
  [0.4, [['40/40 cm', 'LBT', 0.2]]],
];
const slug = (r: string) => r.replace(' cm', 'cm').replace(/,/g, '.').replace('/', '-');

const SPRAY: CatalogItem[] = [
  ...series('lbc', 'M1', 'LBC', 'Linha branca contínua', [[0.1, 0.1], [0.12, 0.12], [0.15, 0.15], [0.2, 0.2], [0.25, 0.25], [0.3, 0.3]]),
  ...DASHED.flatMap(([w, rows]) => rows.map(([r, g, f]) => item(`lbt-${key(w)}-${slug(r)}`, 'spray', '', g, `Linha branca tracejada ${w2(w)} m — ${r}`, f, 'ml', { width: w, ratio: r }))),
  ...series('guia-cont', 'M6', 'Guia contínua', 'Guia contínua', [[0.1, 0.1], [0.12, 0.12], [0.15, 0.15], [0.2, 0.2], [0.25, 0.25]]),
  ...series('guia-dent', 'M6a', 'Guia dentada', 'Guia dentada', [[0.1, 0.2], [0.12, 0.24], [0.15, 0.3], [0.2, 0.4], [0.25, 0.5]]),
  item('lbm', 'spray', 'M3', 'LBM', 'Linha branca mista 0,10 / 0,12 / 0,15 m (contínua + descontínua)', 0.15, 'ml'),
  item('lbtd', 'spray', 'M4', 'LBTd', 'Linha descontínua sentido reversível 0,12 / 0,15 m (dupla)', 0.12, 'ml'),
  item('lbta', 'spray', 'M5', 'LBTa', 'Linha abrandamento / aceleração 0,20 / 0,25 / 0,30 m', 0.15, 'ml'),
  item('bus', 'spray', 'M7 / M7a', 'BUS', 'Corredor de circulação 0,20 / 0,25 / 0,30 m (contínua / descontínua)', 0.2, 'ml'),
];

const m = (id: string, code: string, group: string, name: string, factor: number, unit: MarkUnit, o?: { variants?: string[] }) => item(id, 'manual', code, group, name, factor, unit, o);

const MANUAL: CatalogItem[] = [
  m('man-parques', '', 'Manual', 'Linha contínua em parques (0,10 m)', 1, 'm²'),
  m('man-transversais', '', 'Manual', 'Marcas transversais e outras marcas manual', 1, 'm²'),
  m('man-stop-barra', 'M8 / M8a', 'Paragem', 'Barras de paragem (STOP) — 0,40 a 0,60 m', 1, 'm²'),
  m('man-cedencia', 'M9 / M9a', 'Cedência', 'Linha de cedência de passagem (0,40 a 0,50 m — 0,50/0,50)', 1, 'm²'),
  m('man-passadeiras', 'M11 / M11a', 'Passadeiras', 'Passadeiras (passagem para peões)', 1, 'm²'),
  m('man-ciclistas', 'M10 / M10a', 'Ciclistas', 'Sequência de quadrados (passagem para ciclistas)', 1, 'm²'),
  m('man-bandas', 'M19', 'Bandas Cromáticas', 'Bandas cromáticas', 1, 'm²'),
  m('man-outras-inscricoes', '', 'Manual', 'Outras inscrições (área efetiva)', 1, 'm²'),
  m('man-raias-030', 'M17 / M17a', 'Raias Oblíquas', 'Raias oblíquas — Área envolvente (0,30 m)', 4.5, 'm²'),
  m('man-raias-050', 'M17 / M17a', 'Raias Oblíquas', 'Raias oblíquas — Área envolvente (0,50 m)', 2.67, 'm²'),
  m('man-raias-real', 'M17 / M17a', 'Raias Oblíquas', 'Raias oblíquas — Realmente pintada', 1, 'm²'),
  m('man-yellow-box', '', 'Yellow Box', 'Yellow Box (traço c/ largura 0,15 m)', 2.67, 'm²'),
  m('man-triangulo-2', 'M9a / M20', 'Triângulos', 'Triângulo de cedência — 2,00 m', 0.81, 'un'),
  m('man-triangulo-4', 'M9a / M20', 'Triângulos', 'Triângulo de cedência — H = 4,00 m', 2.58, 'un'),
  m('man-triangulo-322', 'M9a / M20', 'Triângulos', 'Triângulo de cedência (outro formato — 3,22 m²)', 3.22, 'un'),
  m('man-stop-160', 'M20', 'Inscrições STOP', 'Inscrição STOP — H = 1,60 m', 1.32, 'un'),
  m('man-bus', 'M20', 'Inscrições BUS', 'Inscrição BUS', 0.99, 'un'),
  m('man-inscricao-160', 'M20', 'Outras Inscrições', 'Outras inscrições — H = 1,60 m (ex.: METROBUS)', 1, 'un'),
  m('man-deficiencia', 'M21', 'Símbolos', 'Símbolo Pessoas Portadoras de Deficiência', 0.384, 'un'),
  m('man-simbolos', 'M21', 'Símbolos', 'Símbolo Grávidas / Idosos / Crianças de Colo / Carros Elétricos', 1.12, 'un', { variants: ['Grávidas', 'Idosos', 'Crianças de colo', 'Carros elétricos'] }),
  m('man-numeracao', '', 'Numeração', 'Numeração 0,60 × 0,60 m', 0.36, 'un'),
  m('man-guia-m18', 'M18', 'Reg. Diário', 'Linhas de guia (M18 — 0,10 a 0,15 m)', 0.15, 'ml'),
  m('man-stop-400', 'M20', 'Reg. Diário', 'STOP — H = 4,00 m (fora de localidades)', 3.22, 'un'),
  m('man-seta6-simples', 'M15 / A / B', 'Setas Sel. 6m', 'Simples (M15 / A / B)', 1.4, 'un'),
  m('man-seta6-dupla', 'M15C / D', 'Setas Sel. 6m', 'Duplas (M15C / D)', 2.4, 'un'),
  m('man-seta6-tripla', 'M15', 'Setas Sel. 6m', 'Triplas', 3.4, 'un'),
  m('man-seta75-simples', 'M15 / A / B', 'Setas Sel. 7,5m', 'Simples (M15 / A / B)', 1.63, 'un'),
  m('man-seta75-dupla', 'M15C', 'Setas Sel. 7,5m', 'Duplas (M15C)', 2.63, 'un'),
  m('man-seta75-tripla', 'M15', 'Setas Sel. 7,5m', 'Triplas', 3.63, 'un'),
  m('man-desvio-a-300', 'M16a', 'Setas Desvio', 'M16a Tipo I em vias 3,00 m', 3.77, 'un'),
  m('man-desvio-a-350', 'M16a', 'Setas Desvio', 'M16a Tipo I em vias 3,50 m', 4.19, 'un'),
  m('man-desvio-b-750', 'M16b', 'Setas Desvio', 'M16b Tipo II em vias 7,50 m', 1.87, 'un'),
];

/** Pela ordem da tabela da empresa (a posição é usada para ordenar as listas). */
export const CATALOG_SEED: CatalogItem[] = [...SPRAY, ...MANUAL].map((c, i) => ({ ...c, order: i + 1 }));
