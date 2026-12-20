/**
 * Desenhos das marcações que vêm com a aplicação (funcionam sem rede e sem migração).
 *
 * São redesenhados À ESCALA a partir das cotas e contornos das fontes indicadas em cada um; não são
 * digitalizações. Uma imagem carregada no catálogo tem sempre prioridade sobre estes.
 * As áreas destes desenhos só servem de controlo nos testes: o fator é sempre o do catálogo.
 * Unidades: metros, y para baixo (sentido do trânsito para cima).
 */
import { GLYPHS } from './markGlyphs';
import type { ProdLine } from './model';

type Pt = [number, number];
export interface MarkArt {
  key: string;
  svg: string;
  /** Dimensões do desenho em metros (com a margem). */
  width: number;
  height: number;
  source: string;
}
interface Draw {
  w: number;
  h: number;
  body: string;
  source: string;
}

const WHITE = '#ffffff';
const YELLOW = '#f5c518';
const ASPHALT = '#33383d';
const DR = 'Diário da República n.º 245/2019, Decl. Retificação 60-A/2019';
const L = `RST, quadro L (${DR})`;
const XXXVIII = `RST, quadro XXXVIII (${DR})`;
const INIR = 'InIR, Marcas Rodoviárias — Características Dimensionais';

const n = (v: number) => String(Math.round(v * 1000) / 1000);
const path = (p: Pt[]) => `M${p.map((q) => q.map(n).join(' ')).join('L')}Z`;
const poly = (p: Pt[], fill = WHITE) => `<path fill="${fill}" d="${path(p)}"/>`;
const rect = (x: number, y: number, w: number, h: number, fill = WHITE) => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}"/>`;

// ─────────────── geometria pelas cotas (exportada para os testes conferirem as áreas) ───────────────
/** Seta de seleção: `len` 6,00 ou 7,50 m; ramos laterais 0, 1 (direita) ou 2. Um só contorno por peça. */
export function selectionArrow(len: 6 | 7.5, branches: 0 | 1 | 2): Pt[][] {
  const [drop, up, down] = len === 6 ? [2.16, 1, 0.9] : [3, 1.3, 1.2];
  const head: Pt[] = [[0, 0], [0.375, 2.05], [0.075, 2.05], [0.075, len], [-0.075, len], [-0.075, 2.05], [-0.375, 2.05]];
  const j = 2.05 + drop;
  const side = (s: 1 | -1): Pt[] => [[0.075 * s, j], [0.675 * s, j - 0.6], [0.675 * s, j - 0.6 - up], [0.975 * s, j - 0.1], [0.675 * s, j + 0.4 + down], [0.675 * s, j + 0.4], [0.075 * s, j + 1]];
  return [head, ...(branches > 0 ? [side(1)] : []), ...(branches > 1 ? [side(-1)] : [])];
}
/** Seta de desvio M16a, para vias de 3,00 e 3,50 m. */
export function deviationArrow(lane: 3 | 3.5): Pt[] {
  const [a, w] = lane === 3 ? [1.15, 2.6] : [1.3, 2.9];
  const hi = 3.3 * (1 - a / w);
  const lo = 5 * (1 - a / w);
  return [[0, 5], [0, 3.3], [a, hi], [a, hi - 1.05], [w, 0], [a, lo + 1.1], [a, lo]];
}
/** Seta de desvio M16b (7,50 m), lida na quadrícula do quadro L. */
export const deviationArrowB: Pt[] = [
  [0, 7.5], [0, 6.1], [0.015, 5.5], [0.05, 5], [0.09, 4.5], [0.14, 4], [0.208, 3.5], [0.283, 3], [0.367, 2.5], [0.45, 1.975], [0.25, 1.633],
  [1.1, 0], [0.808, 2.608], [0.525, 2.108], [0.465, 2.5], [0.41, 3], [0.365, 3.5], [0.33, 4], [0.305, 4.5], [0.281, 5], [0.281, 7.5],
];
/** Símbolo triangular da M9a: [exterior, interior]. */
export function yieldTriangle(x: number, y: number, z: number): [Pt[], Pt[]] {
  const inner = (z / 2) * (1 - x / y) - 0.15 * Math.hypot(1, z / 2 / y);
  return [[[-z / 2, 0], [z / 2, 0], [0, y]], [[-inner, x], [inner, x], [0, x + (inner * y) / (z / 2)]]];
}

// ─────────────── composição ───────────────
const shift = (dx: number, body: string, dy = 0) => `<g transform="translate(${n(dx)} ${n(dy)})">${body}</g>`;
const centred = (w: number, h: number, body: string, source: string): Draw => ({ w, h, body: shift(w / 2, body), source });
const glyph = (name: string, x: number, y: number, cm: number, fill = WHITE) => `<path fill="${fill}" fill-rule="evenodd" transform="translate(${n(x)} ${n(y)}) scale(${cm})" d="${GLYPHS[name].d}"/>`;

/** Texto com as letras do quadro L; `width` em metros fixa a largura total. */
function words(names: string[], source: string, o: { width?: number; scale?: number; gap?: number } = {}): Draw {
  const k = (o.scale ?? 1) / 100;
  const cap = names[0].endsWith('4') && names[0].length > 1 ? 400 : 160;
  const sum = names.reduce((s, g) => s + (g === ' ' ? 30 : GLYPHS[g].w), 0);
  const gap = o.width ? (o.width * 100 - sum) / (names.length - 1) : (o.gap ?? 10);
  const top = cap * 0.026;
  let x = 0;
  const body = names.map((g) => {
    const w = g === ' ' ? 30 : GLYPHS[g].w;
    // as letras redondas saem um pouco da linha, em cima e em baixo (o U só em baixo)
    const over = g === ' ' || g[0] === 'U' ? 0 : Math.max(0, GLYPHS[g].h - cap) / 2;
    const r = g === ' ' ? '' : glyph(g, x * k, (top - over) * k, k);
    x += w + gap;
    return r;
  });
  return { w: (x - gap) * k, h: (cap + 2 * top) * k, body: body.join(''), source };
}
const symbol = (name: string, height: number, source: string, fill = WHITE): Draw => {
  const g = GLYPHS[name];
  return { w: (g.w * height) / g.h, h: height, body: glyph(name, 0, 0, height / g.h, fill), source };
};

const arrow = (len: 6 | 7.5, b: 0 | 1 | 2): Draw => {
  // o traço fino só fecha a junta entre a haste e os ramos
  const body = `<g stroke="${WHITE}" stroke-width="0.02">${selectionArrow(len, b).map((p) => poly(p)).join('')}</g>`;
  if (b === 1) return { w: 1.35, h: len, body: shift(0.375, body), source: `M15d, ${L}` };
  return centred(b ? 1.95 : 0.75, len, body, b ? `${INIR}, fig. 5.2` : `M15, ${L}`);
};
const triangle = (x: number, y: number, z: number): Draw =>
  centred(z, y, `<path fill="${WHITE}" fill-rule="evenodd" d="${yieldTriangle(x, y, z).map(path).join('')}"/>`, `Símbolo da M9a (X ${n(x)}, Y ${n(y)}, Z ${n(z)} m), ${L}`.replace(/(\d)\.(\d)/g, '$1,$2'));
const letters = (s: string, big = false) => [...s].map((c) => (big ? `${c}4` : c));

/** Raias oblíquas entre linhas contínuas convergentes; `a` = largura da raia, 1,00 m de intervalo. */
function hatch(a: number, chevron: boolean, id: string): Draw {
  const [w, h] = [4, 9];
  const step = (a + 1) / Math.cos(Math.PI / 4);
  const t = a / Math.cos(Math.PI / 4);
  const bars: string[] = [];
  for (let y = -w; y < h + w; y += step)
    bars.push(chevron ? path([[0, y], [w / 2, y + w / 2], [w, y], [w, y + t], [w / 2, y + w / 2 + t], [0, y + t]]) : path([[0, y + w], [w, y], [w, y + t], [0, y + w + t]]));
  const edge = (x: number, X: number) => `<line x1="${n(x)}" y1="0" x2="${n(X)}" y2="${h}" stroke="${WHITE}" stroke-width="0.15"/>`;
  return {
    w, h, source: `${chevron ? 'M17a' : 'M17'}, raias de ${n(a).replace('.', ',')} m afastadas 1,00 m, ${L}`,
    body: `<clipPath id="${id}"><path d="${path([[0.45, 0], [w - 0.45, 0], [w / 2 + 0.05, h - 1], [w / 2 - 0.05, h - 1]])}"/></clipPath><path clip-path="url(#${id})" fill="${WHITE}" d="${bars.join('')}"/>${edge(0.08, w / 2 - 0.08)}${edge(w - 0.08, w / 2 + 0.08)}`,
  };
}
function yellowBox(): Draw {
  const s = 8;
  const lines: string[] = [];
  const step = 2 * Math.SQRT2;
  for (let k = -s; k <= s + 0.01; k += step) lines.push(`M${n(k)} 0L${n(k + s)} ${s}`, `M${n(s - k)} 0L${n(-k)} ${s}`);
  return { w: s, h: s, source: `M17b, traço de 0,15 m e linhas a 2,00 m, ${L}`, body: `<clipPath id="yb"><rect width="${s}" height="${s}"/></clipPath><path clip-path="url(#yb)" stroke="${YELLOW}" stroke-width="0.15" fill="none" d="${lines.join('')}"/><rect x="0.075" y="0.075" width="${s - 0.15}" height="${s - 0.15}" fill="none" stroke="${YELLOW}" stroke-width="0.15"/>` };
}
const repeat = (count: number, f: (i: number) => string) => Array.from({ length: count }, (_, i) => f(i)).join('');

const PANEL = (m: string) => `Pictograma do ${m} do RST (contorno: Catálogo S.N.S.V. 2026). O RST não define versão para o pavimento`;

/** elemento do catálogo (e variante, depois de ":") → desenho */
const ART: Record<string, () => Draw> = {
  'man-transversais': () => ({ w: 6, h: 3.5, source: `Exemplo: M11b, lomba redutora (quadrados de 0,50 m), ${XXXVIII}`, body: [0, 2.5].map((y) => repeat(12, (i) => rect(i * 0.5, y + (i % 2) * 0.5, 0.5, 0.5))).join('') }),
  'man-stop-barra': () => ({ w: 4, h: 2.5, source: `M8, barra de 0,50 m, ${L}`, body: rect(0.3, 0, 3.4, 0.5) + rect(0, 0, 0.12, 2.5) + rect(3.88, 0, 0.12, 2.5) }),
  'man-passadeiras': () => ({ w: 6.5, h: 4, source: `M11, barras de 0,50 m afastadas 0,50 m, ${XXXVIII} e quadro XLIII`, body: repeat(7, (i) => rect(i, 0, 0.5, 4)) }),
  'man-passadeiras-barra': () => ({ w: 6.8, h: 3.3, source: `M11, barras de 0,50 × 3,00 m (medida da empresa); o tracejado é uma barra. Forma: ${XXXVIII}`, body: repeat(7, (i) => rect(0.15 + i, 0.15, 0.5, 3)) + `<rect x="0.02" y="0.02" width="0.76" height="3.26" fill="none" stroke="${YELLOW}" stroke-width="0.08" stroke-dasharray="0.25 0.15"/>` }),
  'man-ciclistas': () => ({ w: 6, h: 2.6, source: `M10, quadrados de 0,40 m afastados 0,40 m, ${XXXVIII} e quadro XLIII`, body: [0, 2.2].map((y) => repeat(8, (i) => rect(i * 0.8, y, 0.4, 0.4))).join('') }),
  'man-bandas': () => ({ w: 4, h: 7.3, source: `Bandas cromáticas (M20 no RST em vigor), pares de 0,50 m com 0,30 m, ${L}`, body: [0.3, 2.9, 5.5].map((y) => rect(0.35, y, 3.3, 0.5) + rect(0.35, y + 0.8, 3.3, 0.5)).join('') + rect(0, 0, 0.15, 7.3) + rect(3.85, 0, 0.15, 7.3) }),
  'man-outras-inscricoes': () => words(['A', 'B', 'C', ' ', '1', '2', '3'], `Exemplo do alfabeto e algarismos de 1,60 m, ${L}`),
  'man-raias-030': () => hatch(0.3, false, 'r3'),
  'man-raias-050': () => hatch(0.5, false, 'r5'),
  'man-raias-real': () => hatch(0.5, true, 'rr'),
  'man-yellow-box': yellowBox,
  'man-triangulo-2': () => triangle(0.5, 2, 1),
  'man-triangulo-4': () => triangle(1, 4, 2),
  'man-triangulo-322': () => triangle(1, 6, 2),
  'man-stop-160': () => words(letters('STOP'), `Inscrição STOP de 1,60 m, ${L}`, { width: 2.09 }),
  'man-stop-400': () => words(letters('STOP', true), `Letras de 4,00 m, ${L}`),
  'man-bus': () => words(letters('BUS'), `Inscrição BUS de 1,60 m, ${L}`, { width: 1.625 }),
  'man-inscricao-160': () => words(letters('METROBUS'), `Letras de 1,60 m, ${L}`),
  'man-numeracao': () => words(letters('123'), `Algarismos do ${L}, com 0,60 m de altura`, { scale: 0.375 }),
  'man-deficiencia': () => symbol('ISA', 1.15, `Símbolo internacional de acessibilidade (amarelo, art. 62.º do RST), ${XXXVIII}`, YELLOW),
  'man-simbolos:Grávidas': () => symbol('GRAVIDA', 1.2, PANEL('painel modelo 11q')),
  'man-simbolos:Crianças de colo': () => symbol('COLO', 1.2, PANEL('painel modelo 11q')),
  'man-simbolos:Idosos': () => symbol('IDOSOS', 1.2, PANEL('sinal A15 (Idosos)')),
  'man-simbolos:Carros elétricos': () => symbol('ELETRICO', 0.8, PANEL('painel modelo 11l')),
  'man-seta6-simples': () => arrow(6, 0),
  'man-seta6-dupla': () => arrow(6, 1),
  'man-seta6-tripla': () => arrow(6, 2),
  'man-seta75-simples': () => arrow(7.5, 0),
  'man-seta75-dupla': () => arrow(7.5, 1),
  'man-seta75-tripla': () => arrow(7.5, 2),
  'man-desvio-a-300': () => ({ w: 2.6, h: 5, body: poly(deviationArrow(3)), source: `M16a, via de 3,00 m, ${L}` }),
  'man-desvio-a-350': () => ({ w: 2.9, h: 5, body: poly(deviationArrow(3.5)), source: `M16a, via de 3,50 m, ${L}` }),
  'man-desvio-b-750': () => ({ w: 1.1, h: 7.5, body: poly(deviationArrowB), source: `M16b, 7,50 m, ${L}` }),
};

const done = new Map<string, MarkArt>();
const idOf = (elementId: string, variant = '') => (variant ? `${elementId}:${variant}` : elementId);

/** Desenho que vem com a aplicação, ou null (elementos novos e os que não o têm). */
export function markArt(elementId: string, variant = ''): MarkArt | null {
  const id = idOf(elementId, variant);
  if (!Object.hasOwn(ART, id)) return null;
  let a = done.get(id);
  if (!a) {
    const { w, h, body, source } = ART[id]();
    const m = Math.max(w, h) * 0.08;
    const [W, H] = [w + 2 * m, h + 2 * m];
    const k = 480 / Math.max(W, H);
    a = { key: `art:${id}`, width: W, height: H, source, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${n(W * k)}" height="${n(H * k)}" viewBox="${n(-m)} ${n(-m)} ${n(W)} ${n(H)}"><rect x="${n(-m)}" y="${n(-m)}" width="${n(W)}" height="${n(H)}" fill="${ASPHALT}"/>${body}</svg>` };
    done.set(id, a);
  }
  return a;
}

/** Imagem de uma medição: a guardada com ela ou, se não tiver, o desenho que vem com a aplicação. */
export const lineImageKey = (l: Pick<ProdLine, 'imageHash' | 'elementId' | 'variant'>) => l.imageHash ?? markArt(l.elementId, l.variant)?.key ?? null;
