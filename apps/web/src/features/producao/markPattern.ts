/**
 * Desenho, dentro da área contornada no mapa, das marcações de "Outras marcações" (Yellow Box e raias).
 *
 * É só representação, à escala e com as cotas do quadro L do RST (as mesmas das imagens de markArt.ts):
 * não entra em nenhuma conta, porque a área pintada é sempre a envolvente × o fator do catálogo. O sentido
 * das raias depende do trânsito, que a aplicação não sabe: desenham-se a 45° do lado maior do contorno.
 */
import { openRing, type LonLat } from '@roadmeasure/geo';

export interface MarkPattern {
  ink: string;
  /** largura do traço e intervalo entre traços, em metros (na perpendicular) */
  width: number;
  gap: number;
  /** ângulos com o lado maior; vazio = superfície toda pintada */
  angles: number[];
}

const WHITE = '#ffffff';
export const PATTERNS: Record<string, MarkPattern> = {
  // M17b: linhas a 2,00 m entre eixos
  'man-yellow-box': { ink: '#f5c518', width: 0.15, gap: 1.85, angles: [45, -45] },
  'man-raias-030': { ink: WHITE, width: 0.3, gap: 1, angles: [45] },
  'man-raias-050': { ink: WHITE, width: 0.5, gap: 1, angles: [45] },
  // aqui contorna-se só o que está pintado: não há intervalos para desenhar
  'man-raias-real': { ink: WHITE, width: 0, gap: 0, angles: [] },
};
export const patternOf = (elementId: string | null | undefined): MarkPattern | null => (elementId && Object.hasOwn(PATTERNS, elementId) ? PATTERNS[elementId] : null);

/** Mais traços do que isto (áreas de hectares, contornadas por engano) não se veem e pesam no mapa. */
const MAX_LINES = 1500;

/** Os traços do desenho, cortados pelo contorno. Vazio se for toda pintada ou grande demais. */
export function patternLines(p: MarkPattern, coords: LonLat[]): LonLat[][] {
  const ring = openRing(coords);
  if (ring.length < 3 || !p.angles.length) return [];
  // plano local em metros (o erro numa marcação de dezenas de metros é de milímetros)
  const [lon0, lat0] = ring[0];
  const f = (lat0 * Math.PI) / 180;
  const ky = 111132.92 - 559.82 * Math.cos(2 * f) + 1.175 * Math.cos(4 * f);
  const kx = 111412.84 * Math.cos(f) - 93.5 * Math.cos(3 * f);
  const pts = ring.map(([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky]);
  const next = (i: number) => pts[(i + 1) % pts.length];
  let long = 0;
  const side = (i: number) => Math.hypot(next(i)[0] - pts[i][0], next(i)[1] - pts[i][1]);
  for (let i = 1; i < pts.length; i++) if (side(i) > side(long) + 0.01) long = i;
  if (!(side(long) > 0)) return [];
  const base = Math.atan2(next(long)[1] - pts[long][1], next(long)[0] - pts[long][0]);
  const step = p.width + p.gap;
  const out: LonLat[][] = [];
  for (const a of p.angles) {
    const t = base + (a * Math.PI) / 180;
    const [dx, dy] = [Math.cos(t), Math.sin(t)];
    // distância de cada vértice à reta que passa no início do lado maior: um traço nasce nesse canto
    const off = pts.map(([x, y]) => (y - pts[long][1]) * dx - (x - pts[long][0]) * dy);
    const from = Math.ceil(Math.min(...off) / step);
    const to = Math.floor(Math.max(...off) / step);
    if (to - from > MAX_LINES) return [];
    for (let k = from; k <= to; k++) {
      const c = k * step;
      const cuts: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const j = (i + 1) % pts.length;
        if (off[i] <= c === off[j] <= c) continue;
        const u = (c - off[i]) / (off[j] - off[i]);
        cuts.push((pts[i][0] + u * (pts[j][0] - pts[i][0])) * dx + (pts[i][1] + u * (pts[j][1] - pts[i][1])) * dy);
      }
      cuts.sort((m, n) => m - n);
      // ponto da reta mais próximo da origem do plano
      const o = c + pts[long][1] * dx - pts[long][0] * dy;
      const at = (s: number): LonLat => [lon0 + (s * dx - o * dy) / kx, lat0 + (s * dy + o * dx) / ky];
      for (let i = 0; i + 1 < cuts.length; i += 2) if (cuts[i + 1] - cuts[i] > 0.05) out.push([at(cuts[i]), at(cuts[i + 1])]);
    }
  }
  return out;
}

/** Largura em píxeis que `metres` ocupam no zoom 22 (mosaicos de 512); cada zoom a menos é metade. */
export const pxAt22 = (metres: number, lat: number) => (metres * 512 * 2 ** 22) / (40075016.686 * Math.cos((lat * Math.PI) / 180));
