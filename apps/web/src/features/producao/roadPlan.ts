/**
 * Eixo + guias num só percurso: as guias são sempre iguais e o tipo do eixo muda pelo caminho.
 *
 * Cada mudança guarda a hora e a posição GPS do momento. No fim, a posição é convertida em metros
 * contados desde o início e cada tipo fica com o comprimento dos seus troços. Regras puras, sem
 * interface nem base de dados. Área = fator do catálogo × quantidade, como em todo o módulo.
 */
import { geodesicDistance, type LonLat, type TrackGeometry } from '@roadmeasure/geo';
import { lineArea, newLine, roundQty, type CatalogItem, type ProdLine } from './model';

export interface AxisChange {
  /** hora da mudança (ms) */
  t: number;
  /** posição GPS nesse momento; null = sem posição recente */
  at: LonLat | null;
  /** null = sem eixo pintado */
  item: CatalogItem | null;
}
export interface RoadPlan {
  /** null = só o eixo */
  guia: CatalogItem | null;
  /** o primeiro é o do início do percurso */
  eixo: AxisChange[];
}
/** Troço do eixo: do metro `start` até ao início do seguinte. */
export interface Stretch {
  start: number;
  item: CatalogItem | null;
}

export const currentAxis = (p: RoadPlan) => p.eixo[p.eixo.length - 1]?.item ?? null;
const same = (a: CatalogItem | null, b: CatalogItem | null) => (a?.id ?? null) === (b?.id ?? null);

/** Muda o tipo do eixo a partir deste momento. Escolher o mesmo tipo não abre outro troço. */
export function changeAxis(p: RoadPlan, c: AxisChange): RoadPlan {
  return same(currentAxis(p), c.item) ? p : { ...p, eixo: [...p.eixo, c] };
}
/** O tipo do troço atual estava errado desde que começou. */
export function fixAxis(p: RoadPlan, item: CatalogItem | null): RoadPlan {
  return { ...p, eixo: p.eixo.map((x, i) => (i === p.eixo.length - 1 ? { ...x, item } : x)) };
}
/** Anula a última mudança (o início do percurso nunca se anula). */
export const undoAxis = (p: RoadPlan): RoadPlan => (p.eixo.length > 1 ? { ...p, eixo: p.eixo.slice(0, -1) } : p);

/** Tipos já usados neste percurso, do mais recente para o mais antigo, sem o atual. */
export function recentAxis(p: RoadPlan): CatalogItem[] {
  const out = new Map<string, CatalogItem>();
  for (const c of [...p.eixo].reverse()) if (c.item && c.item.id !== currentAxis(p)?.id && !out.has(c.item.id)) out.set(c.item.id, c.item);
  return [...out.values()];
}

/** Posição de `p` no segmento a→b, de 0 a 1 (troços curtos: plano local chega). */
function along(p: LonLat, a: LonLat, b: LonLat): number {
  const k = Math.cos((a[1] * Math.PI) / 180);
  const [dx, dy] = [(b[0] - a[0]) * k, b[1] - a[1]];
  const l2 = dx * dx + dy * dy;
  return l2 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * k * dx + (p[1] - a[1]) * dy) / l2)) : 0;
}

/** Troços do eixo em metros CONTADOS (pausas e lacunas não contam, como na medição). */
export function stretchesOf(plan: RoadPlan, geom: Pick<TrackGeometry, 'coords' | 'breaks' | 'seqs'>, points: { seq: number; t: number }[]): { stretches: Stretch[]; total: number } {
  const time = new Map(points.map((p) => [p.seq, p.t]));
  const breaks = new Set(geom.breaks);
  const c = geom.coords;
  const d = [0];
  for (let i = 1; i < c.length; i++) d.push(d[i - 1] + (breaks.has(i) ? 0 : geodesicDistance(c[i - 1], c[i])));
  const total = d[d.length - 1];
  const out: Stretch[] = [];
  plan.eixo.forEach((ch, k) => {
    let start = 0;
    if (k > 0) {
      const i = geom.seqs.findIndex((s) => (time.get(s) ?? 0) > ch.t);
      if (i < 0) start = total;
      else if (i > 0) {
        const [a, b] = [time.get(geom.seqs[i - 1])!, time.get(geom.seqs[i])!];
        const f = breaks.has(i) ? 0 : ch.at ? along(ch.at, c[i - 1], c[i]) : Math.min(1, Math.max(0, (ch.t - a) / (b - a || 1)));
        start = d[i - 1] + f * (d[i] - d[i - 1]);
      }
      start = Math.max(start, out[out.length - 1].start);
    }
    out.push({ start, item: ch.item });
  });
  return { stretches: tidy(out, total), total };
}

/** Tira troços sem comprimento e junta os seguidos do mesmo tipo. */
export function tidy(list: Stretch[], total: number): Stretch[] {
  const out: Stretch[] = [];
  list.forEach((s, i) => {
    const end = list[i + 1]?.start ?? total;
    if (end - s.start < 0.005) return;
    const prev = out[out.length - 1];
    if (prev && same(prev.item, s.item)) return;
    out.push(out.length ? s : { ...s, start: 0 });
  });
  return out.length ? out : list.slice(-1).map((s) => ({ ...s, start: 0 }));
}

export interface AxisTotal {
  item: CatalogItem | null;
  length: number;
  parts: [number, number][];
}
/** Comprimento do eixo por tipo. A soma é sempre o comprimento do percurso. */
export function axisTotals(list: Stretch[], total: number): AxisTotal[] {
  const m = new Map<string, AxisTotal>();
  list.forEach((s, i) => {
    const end = list[i + 1]?.start ?? total;
    const x = m.get(s.item?.id ?? '') ?? { item: s.item, length: 0, parts: [] };
    x.length += end - s.start;
    x.parts.push([s.start, end]);
    m.set(s.item?.id ?? '', x);
  });
  return [...m.values()].filter((x) => x.length > 0);
}

const metres = (v: number) => v.toLocaleString('pt-PT', { maximumFractionDigits: 0 });
export const partsText = (parts: [number, number][]) => parts.map(([a, b]) => `${metres(a)}–${metres(b)} m`).join('; ');

/** Medições de pintura do percurso: uma para as guias (× 2) e uma por cada tipo de eixo. */
export function roadLines(guia: CatalogItem | null, list: Stretch[], total: number, o: { measurementId: string; zone: string; notes: string; by: string }): ProdLine[] {
  const base = { zone: o.zone, by: o.by, measurementId: o.measurementId };
  const out: ProdLine[] = [];
  if (guia && roundQty(total) > 0) out.push(newLine(guia, { ...base, qty: roundQty(total), position: 'guias', notes: o.notes }));
  for (const x of axisTotals(list, total)) {
    if (!x.item || roundQty(x.length) <= 0) continue;
    const where = `Eixo em ${x.parts.length === 1 ? '1 troço' : `${x.parts.length} troços`}: ${partsText(x.parts)}`;
    out.push(newLine(x.item, { ...base, qty: roundQty(x.length), position: 'eixo', partOf: roundQty(total), notes: [o.notes, where].filter(Boolean).join(' · ').slice(0, 500) }));
  }
  return out;
}

export const roadArea = (lines: ProdLine[]) => lines.reduce((s, l) => s + (lineArea(l) ?? 0), 0);
