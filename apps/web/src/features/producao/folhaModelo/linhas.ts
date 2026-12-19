/** Linhas da folha de medições da empresa, pela ordem do modelo (gerado a partir do Excel; as fórmulas do fator são as de lá; nas bandas cromáticas o × 2 estava na fórmula da área). */
export interface ModelRow {
  /** linha no modelo: dá os estilos e a altura */
  row: number;
  /** elemento do catálogo; '' = linha livre do modelo */
  id: string;
  /** primeira linha de um bloco: texto da coluna B */
  b?: string;
  c: string;
  /** "ÁREA PINTADA" do modelo */
  f: string;
  unit: string;
  /** o modelo divide a quantidade (área envolvente) por este valor, em vez de multiplicar */
  div?: boolean;
}

export const MODEL_ROWS: ModelRow[] = [
  { row: 14, id: 'lbc-010', b: 'LBC', c: '0.10', f: '0.1', unit: 'ml' },
  { row: 15, id: 'lbc-012', c: '0.12', f: '0.12', unit: 'ml' },
  { row: 16, id: 'lbc-015', c: '0.15', f: '0.15', unit: 'ml' },
  { row: 17, id: 'lbc-020', c: '0.20', f: '0.2', unit: 'ml' },
  { row: 18, id: 'lbc-025', c: '0.25', f: '0.25', unit: 'ml' },
  { row: 19, id: 'lbc-030', c: '0.30', f: '0.3', unit: 'ml' },
  { row: 20, id: 'lbt-010-2.5-1', b: 'LBT', c: '0.10  2.5/1', f: '0.1*2.5/3.5', unit: 'ml' },
  { row: 21, id: 'lbt-010-1-1', c: '0.10  1/1', f: '0.1*1/2', unit: 'ml' },
  { row: 22, id: 'lbt-010-2-5', c: '0.10  2/5', f: '0.1*2/7', unit: 'ml' },
  { row: 23, id: 'lbt-010-4-10', c: '0.10  4/10', f: '0.1*4/14', unit: 'ml' },
  { row: 24, id: 'lbt-010-5-2', c: '0.10  5/2', f: '0.1*5/7', unit: 'ml' },
  { row: 25, id: 'lbt-010-3-4', c: '0.10  3/4', f: '0.1*3/7', unit: 'ml' },
  { row: 26, id: 'lbt-010-2-2', c: '0.10  2/2', f: '0.1*2/4', unit: 'ml' },
  { row: 27, id: 'lbt-010-1.5-2', c: '0.10  1.5/2', f: '0.1*1.5/3.5', unit: 'ml' },
  { row: 28, id: 'lbt-012-5-2', c: '0.12  5/2', f: '0.12*5/7', unit: 'ml' },
  { row: 29, id: 'lbt-012-1-1', c: '0.12  1/1', f: '0.12*1/2', unit: 'ml' },
  { row: 30, id: 'lbt-012-4-10', c: '0.12  4/10', f: '0.12*4/14', unit: 'ml' },
  { row: 31, id: 'lbt-012-3-4', c: '0.12  3/4', f: '0.12*3/7', unit: 'ml' },
  { row: 32, id: 'lbt-012-0.5-0.5', c: '0.12  0.5/0.5', f: '0.12*0.5/1', unit: 'ml' },
  { row: 33, id: 'lbt-012-3-3', c: '0.12  3/3', f: '0.12*3/6', unit: 'ml' },
  { row: 34, id: 'lbt-012-1.5-2', c: '0.12  1.5/2', f: '0.12*1.5/3.5', unit: 'ml' },
  { row: 35, id: 'lbt-012-2.5-1', c: '0.12  2.5/1', f: '0.12*2.5/3.5', unit: 'ml' },
  { row: 36, id: 'lbt-012-2-5', c: '0.12  2/5', f: '0.12*2/7', unit: 'ml' },
  { row: 37, id: 'lbt-012-10-4', c: '0.12  10/4', f: '0.12*10/14', unit: 'ml' },
  { row: 38, id: 'lbt-015-1-1', c: '0.15  1/1', f: '0.15*1/2', unit: 'ml' },
  { row: 39, id: 'lbt-015-10-4', c: '0.15  10/4', f: '0.15*10/14', unit: 'ml' },
  { row: 40, id: 'lbt-015-4-10', c: '0.15  4/10', f: '0.15*4/14', unit: 'ml' },
  { row: 41, id: 'lbt-015-5-2', c: '0.15  5/2', f: '0.15*5/7', unit: 'ml' },
  { row: 42, id: 'lbt-015-1.5-2', c: '0.15  1.5/2', f: '0.15*1.5/3.5', unit: 'ml' },
  { row: 43, id: 'lbt-020-1.5-2', c: '0.20  1.5/2', f: '0.2*1.5/3.5', unit: 'ml' },
  { row: 44, id: 'lbt-020-1.5-1.5', c: '0.20  1.5/1.5', f: '0.2*1.5/3', unit: 'ml' },
  { row: 45, id: 'lbt-020-40-30cm', c: '0.20  40/30', f: '0.2*40/70', unit: 'ml' },
  { row: 46, id: 'lbt-020-5-2', c: '0.20  5/2', f: '0.2*5/7', unit: 'ml' },
  { row: 47, id: 'lbt-025-1.5-2', c: '0.25  1.5/2', f: '0.25*1.5/3.5', unit: 'ml' },
  { row: 48, id: 'lbt-025-5-2', c: '0.25  5/2', f: '0.25*5/7', unit: 'ml' },
  { row: 49, id: 'lbt-025-10-4', c: '0.25  10/4', f: '0.25*10/14', unit: 'ml' },
  { row: 50, id: 'lbt-025-40-30cm', c: '0.25  40/30', f: '0.25*40/70', unit: 'ml' },
  { row: 51, id: 'lbt-030-1.5-2', c: '0.30  1.5/2', f: '0.3*1.5/3.5', unit: 'ml' },
  { row: 52, id: 'lbt-030-3-4', c: '0.30  3/4', f: '0.3*3/7', unit: 'ml' },
  { row: 53, id: 'lbt-030-40-30cm', c: '0.30  40/30', f: '0.3*40/70', unit: 'ml' },
  { row: 54, id: 'lbt-040-40-40cm', c: '0.40  40/40', f: '0.4*40/80', unit: 'ml' },
  { row: 55, id: 'guia-cont-010', b: 'Guias', c: '0.10', f: '0.1', unit: 'ml' },
  { row: 56, id: 'guia-cont-012', c: '0.12', f: '0.12', unit: 'ml' },
  { row: 57, id: 'guia-cont-015', c: '0.15', f: '0.15', unit: 'ml' },
  { row: 58, id: 'guia-cont-020', c: '0.20', f: '0.2', unit: 'ml' },
  { row: 59, id: 'guia-cont-025', c: '0.25', f: '0.25', unit: 'ml' },
  { row: 60, id: 'guia-dent-010', b: 'Guias Dentadas', c: '0.10', f: '0.1*2', unit: 'ml' },
  { row: 61, id: 'guia-dent-012', c: '0.12', f: '0.12*2', unit: 'ml' },
  { row: 62, id: 'guia-dent-015', c: '0.15', f: '0.15*2', unit: 'ml' },
  { row: 63, id: 'guia-dent-020', c: '0.20', f: '0.2*2', unit: 'ml' },
  { row: 64, id: 'guia-dent-025', c: '0.25', f: '0.25*2', unit: 'ml' },
  { row: 69, id: 'man-parques', b: 'Linha Continua em parques (10)', c: '', f: '1', unit: 'm²' },
  { row: 70, id: 'man-transversais', b: 'Barras Transversais', c: 'Marcas Transversais e outras marcas Manual ', f: '1', unit: 'm²' },
  { row: 71, id: 'man-stop-barra', c: 'Barras Paragem - 0.60', f: '1', unit: 'm²' },
  { row: 72, id: 'man-passadeiras', c: 'Passadeiras', f: '1', unit: 'm²' },
  { row: 73, id: 'man-ciclistas', c: 'Sequência de Quadrados', f: '1', unit: 'm²' },
  { row: 74, id: 'man-bandas', c: 'Bandas Cromáticas', f: '2', unit: 'm²' },
  { row: 75, id: 'man-outras-inscricoes', c: 'Outras Inscrições', f: '1', unit: 'm²' },
  { row: 76, id: 'man-raias-030', b: 'Raias Obliquas', c: 'Área Envolvente (0,30)', f: '4.5', unit: 'm²', div: true },
  { row: 77, id: 'man-raias-050', c: 'Área Envolvente (0,50)', f: '2.67', unit: 'm²', div: true },
  { row: 78, id: 'man-raias-real', c: 'Área Realmente Pintada', f: '1', unit: 'm²' },
  { row: 79, id: 'man-yellow-box', b: '(Traço c/ largura 0,15m)', c: 'Yellow Box', f: '2.67', unit: 'm²', div: true },
  { row: 80, id: 'man-triangulo-2', b: 'Triangulos', c: 'H = 2.00m', f: '0.81', unit: 'un' },
  { row: 81, id: 'man-triangulo-4', c: 'H = 4.00m', f: '2.58', unit: 'un' },
  { row: 82, id: 'man-triangulo-322', c: 'H = 6.00m', f: '3.22', unit: 'un' },
  { row: 83, id: 'man-stop-160', b: 'Inscrições STOP', c: 'H = 1.60m', f: '1.32', unit: 'un' },
  { row: 84, id: 'man-bus', b: 'Inscrições BUS', c: 'H = 1.60m', f: '1.32*0.75', unit: 'un' },
  { row: 85, id: 'man-inscricao-160', b: 'Outras Inscrições ', c: 'H = 1.60m', f: '1', unit: 'un' },
  { row: 86, id: '', b: 'Outras Inscrições ', c: 'H = 1.60m', f: '', unit: 'un' },
  { row: 87, id: 'man-deficiencia', b: 'Simbolo Pessoas Portadoras de Deficiencia', c: '', f: '0.32*1.2', unit: 'un' },
  { row: 88, id: 'man-simbolos', b: 'Simbolo Gravidas / Idosos / Crianças de Colo / Carros Elétricos', c: '', f: '1.12', unit: 'un' },
  { row: 89, id: 'man-numeracao', b: 'Numeração', c: '0,60x0,60m', f: '0.6*0.6', unit: 'un' },
  { row: 90, id: 'man-seta6-simples', b: 'Setas Selecção 6m', c: 'Simples  (M15/ A /B)', f: '1.4', unit: 'un' },
  { row: 91, id: 'man-seta6-dupla', c: 'Duplas (M15C/D)', f: '2.4', unit: 'un' },
  { row: 92, id: 'man-seta6-tripla', c: 'Triplas', f: '3.4', unit: 'un' },
  { row: 93, id: 'man-seta75-simples', b: 'Setas selecção 7.5m', c: 'Simples  (M15/ A /B)', f: '1.63', unit: 'un' },
  { row: 94, id: 'man-seta75-dupla', c: 'Duplas (M15C)', f: '2.63', unit: 'un' },
  { row: 95, id: 'man-seta75-tripla', c: 'Triplas', f: '3.63', unit: 'un' },
  { row: 96, id: 'man-desvio-a-300', b: 'Setas de desvio', c: 'M16a Tipo I em vias 3.00m', f: '3.77', unit: 'un' },
  { row: 97, id: 'man-desvio-a-350', c: 'M16a Tipo I em vias 3.50m ', f: '4.19', unit: 'un' },
  { row: 98, id: 'man-desvio-b-750', c: 'M16b Tipo II em vias 7.50m', f: '1.87', unit: 'un' },
];

/** Marcações do catálogo que o modelo não tinha: acrescentadas no fim de cada parte, com o mesmo desenho. */
export const ADDED_ROWS: ModelRow[] = [
  { row: 54, id: 'lbm', b: 'LBM', c: '0.10 / 0.12 / 0.15  mista', f: '0.15', unit: 'ml' },
  { row: 54, id: 'lbtd', b: 'LBTd', c: '0.12 / 0.15  dupla, sentido reversível', f: '0.12', unit: 'ml' },
  { row: 54, id: 'lbta', b: 'LBTa', c: '0.20 / 0.25 / 0.30', f: '0.15', unit: 'ml' },
  { row: 54, id: 'bus', b: 'BUS', c: '0.20 / 0.25 / 0.30', f: '0.2', unit: 'ml' },
  { row: 83, id: 'man-cedencia', b: 'Cedência', c: 'Linha de cedência 0,50/0,50', f: '1', unit: 'm²' },
  { row: 83, id: 'man-guia-m18', b: 'Linhas de guia', c: '0.10 a 0.15', f: '0.15', unit: 'ml' },
  { row: 83, id: 'man-stop-400', b: 'Inscrições STOP', c: 'H = 4.00m', f: '3.22', unit: 'un' },
];
