/**
 * Símbolos por tipo no mapa (E9). Formas GENÉRICAS (D4): não reproduzem sinais oficiais. A cor de
 * enchimento é a da categoria, o contorno é a cor do estado; tipos desconhecidos usam o círculo.
 * Nas linhas, o tipo escolhe o traço (contínuo, tracejado, misto, pontilhado).
 */
export type SymbolShape = 'circulo' | 'triangulo' | 'quadrado' | 'retangulo' | 'losango' | 'estrela' | 'grelha' | 'gota' | 'hexagono' | 'barra' | 'seta';
export type LineDash = 'continua' | 'tracejada' | 'mista' | 'pontilhada';

const SHAPES: Record<string, SymbolShape> = {
  'Sinal de perigo': 'triangulo',
  'Sinal de regulamentação': 'circulo',
  'Sinal de indicação': 'quadrado',
  'Painel / placa': 'retangulo',
  'Seta / símbolo': 'seta',
  Passadeira: 'retangulo',
  'Guarda de segurança': 'retangulo',
  'Baliza / delineador': 'barra',
  'Atenuador de impacto': 'hexagono',
  Candeeiro: 'estrela',
  Sumidouro: 'grelha',
  Valeta: 'gota',
  'Passagem hidráulica': 'hexagono',
  Outro: 'losango',
};

const DASHES: Record<string, LineDash> = {
  'Linha descontínua': 'tracejada',
  'Linha mista': 'mista',
  Passadeira: 'tracejada',
  'Baliza / delineador': 'pontilhada',
};

/** Forma do símbolo de um tipo (tipos acrescentados pelo técnico ou desconhecidos: círculo). */
export const typeShape = (type: string): SymbolShape => SHAPES[type] ?? 'circulo';
/** Traço de um elemento linear pelo tipo. */
export const typeDash = (type: string): LineDash => DASHES[type] ?? 'continua';

/** Padrões de traço do MapLibre (em larguras de linha). */
export const DASH_PATTERN: Record<Exclude<LineDash, 'continua'>, number[]> = { tracejada: [3, 2], mista: [4, 1.5, 1, 1.5], pontilhada: [0.6, 1.8] };

const PREFIX = 'el|';
/** Nome da imagem no mapa: forma, enchimento, contorno e seleção (criada a pedido). */
export const iconId = (shape: SymbolShape, fill: string, stroke: string, selected: boolean) => `${PREFIX}${shape}|${fill}|${stroke}|${selected ? 1 : 0}`;
export function parseIconId(id: string): { shape: SymbolShape; fill: string; stroke: string; selected: boolean } | null {
  if (!id.startsWith(PREFIX)) return null;
  const [shape, fill, stroke, sel] = id.slice(PREFIX.length).split('|');
  if (!shape || !fill || !stroke || !/^#[0-9a-f]{3,8}$/i.test(fill) || !/^#[0-9a-f]{3,8}$/i.test(stroke)) return null;
  return { shape: shape as SymbolShape, fill, stroke, selected: sel === '1' };
}

/** Contorno da forma num quadrado de lado `s` (coordenadas do canvas). */
export function shapePath(shape: SymbolShape, s: number): [number, number][] {
  const c = s / 2;
  const r = s * 0.42;
  const poly = (n: number, rot: number, rr = r) => Array.from({ length: n }, (_, i) => [c + rr * Math.cos(rot + (i * 2 * Math.PI) / n), c + rr * Math.sin(rot + (i * 2 * Math.PI) / n)] as [number, number]);
  switch (shape) {
    case 'triangulo':
      return [[c, c - r], [c + r, c + r * 0.8], [c - r, c + r * 0.8]];
    case 'quadrado':
    case 'grelha':
      return [[c - r * 0.8, c - r * 0.8], [c + r * 0.8, c - r * 0.8], [c + r * 0.8, c + r * 0.8], [c - r * 0.8, c + r * 0.8]];
    case 'retangulo':
      return [[c - r, c - r * 0.55], [c + r, c - r * 0.55], [c + r, c + r * 0.55], [c - r, c + r * 0.55]];
    case 'barra':
      return [[c - r * 0.35, c - r], [c + r * 0.35, c - r], [c + r * 0.35, c + r], [c - r * 0.35, c + r]];
    case 'losango':
      return [[c, c - r], [c + r, c], [c, c + r], [c - r, c]];
    case 'hexagono':
      return poly(6, 0);
    case 'estrela':
      return Array.from({ length: 10 }, (_, i) => {
        const rr = i % 2 ? r * 0.45 : r;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        return [c + rr * Math.cos(a), c + rr * Math.sin(a)] as [number, number];
      });
    case 'gota':
      return [[c, c - r], [c + r * 0.7, c + r * 0.2], [c + r * 0.45, c + r * 0.8], [c - r * 0.45, c + r * 0.8], [c - r * 0.7, c + r * 0.2]];
    case 'seta':
      return [[c, c - r], [c + r, c], [c + r * 0.4, c], [c + r * 0.4, c + r], [c - r * 0.4, c + r], [c - r * 0.4, c], [c - r, c]];
    case 'circulo':
    default:
      return poly(20, 0);
  }
}

/** Desenha o símbolo num contexto 2D (mapa e legenda usam o mesmo desenho). */
export function drawSymbol(ctx: CanvasRenderingContext2D, shape: SymbolShape, fill: string, stroke: string, selected: boolean, s: number) {
  ctx.clearRect(0, 0, s, s);
  const path = shapePath(shape, s);
  const trace = () => {
    ctx.beginPath();
    path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  };
  ctx.lineJoin = 'round';
  if (selected) {
    trace();
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = s * 0.22;
    ctx.stroke();
  }
  trace();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = s * 0.14;
  ctx.stroke();
  trace();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = s * 0.07;
  ctx.stroke();
  if (shape === 'grelha') {
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = s * 0.05;
    for (const k of [-0.27, 0, 0.27]) {
      ctx.beginPath();
      ctx.moveTo(s / 2 + k * s, s * 0.22);
      ctx.lineTo(s / 2 + k * s, s * 0.78);
      ctx.stroke();
    }
  }
}

/** Imagem do símbolo para a legenda (data URL), ou null fora do navegador. */
export function symbolDataUrl(shape: SymbolShape, fill: string, stroke = '#e2e8f0', s = 32): string | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  drawSymbol(ctx, shape, fill, stroke, false, s);
  return cv.toDataURL();
}
