/**
 * DXF de texto (AutoCAD, Civil 3D): linhas, polilinhas (com arcos), arcos, pontos e textos.
 * Cada entidade fica com a camada em "layer"; os textos em "texto" (ex.: "10+450" junto ao eixo pode
 * ser usado como PK). O DXF não declara o sistema de coordenadas: quem importa tem de o indicar.
 * Entidades não suportadas (SPLINE, blocos…) são contadas, nunca aproximadas em silêncio.
 */
import type { FeatureLike } from '@roadmeasure/geo';

export interface DxfResult {
  features: FeatureLike[];
  /** Entidades ignoradas, por tipo. */
  skipped: Record<string, number>;
}

type XY = [number, number];

/** Vértices de um arco entre dois pontos dado o "bulge" (tangente de 1/4 do ângulo), com flecha ≤ 5 cm. */
function bulgeArc(a: XY, b: XY, bulge: number): XY[] {
  const angle = 4 * Math.atan(bulge);
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!chord || Math.abs(angle) < 1e-9) return [b];
  const r = chord / 2 / Math.sin(Math.abs(angle) / 2);
  const h = r * Math.cos(Math.abs(angle) / 2) * Math.sign(bulge);
  const cx = (a[0] + b[0]) / 2 - (h * (b[1] - a[1])) / chord;
  const cy = (a[1] + b[1]) / 2 + (h * (b[0] - a[0])) / chord;
  const start = Math.atan2(a[1] - cy, a[0] - cx);
  const n = arcSteps(r, angle);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? b : [cx + r * Math.cos(start + (angle * (i + 1)) / n), cy + r * Math.sin(start + (angle * (i + 1)) / n)]));
}
const arcSteps = (r: number, angle: number) => Math.max(1, Math.min(2000, Math.ceil(Math.abs(angle) / (2 * Math.acos(Math.max(0.5, 1 - 0.05 / Math.max(r, 0.1)))))));

export function parseDxf(text: string): DxfResult {
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('DXF binário não suportado: grave como DXF de texto (ASCII).');
  const lines = text.split(/\r\n|\r|\n/);
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code)) throw new Error('DXF inválido.');
    pairs.push([code, lines[i + 1]]);
  }
  const start = pairs.findIndex(([c, v], i) => c === 2 && v.trim() === 'ENTITIES' && pairs[i - 1]?.[1].trim() === 'SECTION');
  if (start < 0) throw new Error('O DXF não tem entidades.');

  // agrupa por entidade
  const ents: { type: string; g: [number, string][] }[] = [];
  for (let i = start + 1; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 0) {
      if (v.trim() === 'ENDSEC') break;
      ents.push({ type: v.trim(), g: [] });
    } else ents[ents.length - 1]?.g.push([c, v]);
  }
  const features: FeatureLike[] = [];
  const skipped: Record<string, number> = {};
  const num = (g: [number, string][], code: number, def = NaN) => {
    const v = g.find(([c]) => c === code)?.[1];
    return v === undefined ? def : Number(v);
  };
  const str = (g: [number, string][], code: number) => g.find(([c]) => c === code)?.[1].trim() ?? '';
  const add = (type: string, g: [number, string][], coordinates: XY | XY[], extra: Record<string, unknown> = {}) => {
    const flat = (typeof coordinates[0] === 'number' ? [coordinates] : coordinates) as XY[];
    if (flat.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return void (skipped[type] = (skipped[type] ?? 0) + 1);
    features.push({ type: 'Feature', geometry: { type: typeof coordinates[0] === 'number' ? 'Point' : 'LineString', coordinates }, properties: { layer: str(g, 8), entidade: type, ...extra } });
  };
  const poly = (type: string, g: [number, string][], v: { p: XY; bulge: number }[], closed: boolean) => {
    if (v.length < 2) return;
    const out: XY[] = [v[0].p];
    const n = closed ? v.length : v.length - 1;
    for (let i = 0; i < n; i++) out.push(...bulgeArc(v[i].p, v[(i + 1) % v.length].p, v[i].bulge));
    add(type, g, out);
  };

  for (let i = 0; i < ents.length; i++) {
    const { type, g } = ents[i];
    if (type === 'LINE') add(type, g, [[num(g, 10), num(g, 20)], [num(g, 11), num(g, 21)]]);
    else if (type === 'POINT') add(type, g, [num(g, 10), num(g, 20)]);
    else if (type === 'TEXT' || type === 'MTEXT') {
      const raw = (type === 'MTEXT' ? g.filter(([c]) => c === 3).map(([, v]) => v).join('') : '') + str(g, 1);
      // texto sem códigos de formatação do MTEXT
      add(type, g, [num(g, 10), num(g, 20)], { texto: raw.replace(/\\[A-Za-z][^;\\]*;/g, '').replace(/\\P/g, ' ').replace(/[{}]/g, '').trim() });
    } else if (type === 'LWPOLYLINE') {
      const v: { p: XY; bulge: number }[] = [];
      for (const [c, x] of g) {
        if (c === 10) v.push({ p: [Number(x), NaN], bulge: 0 });
        else if (c === 20 && v.length) v[v.length - 1].p[1] = Number(x);
        else if (c === 42 && v.length) v[v.length - 1].bulge = Number(x);
      }
      poly(type, g, v, (num(g, 70, 0) & 1) === 1);
    } else if (type === 'POLYLINE') {
      const v: { p: XY; bulge: number }[] = [];
      while (ents[i + 1]?.type === 'VERTEX') {
        const w = ents[++i].g;
        if ((num(w, 70, 0) & 16) === 0) v.push({ p: [num(w, 10), num(w, 20)], bulge: num(w, 42, 0) });
      }
      if (ents[i + 1]?.type === 'SEQEND') i++;
      if (num(g, 70, 0) & (16 | 64)) skipped['malha 3D'] = (skipped['malha 3D'] ?? 0) + 1;
      else poly(type, g, v, (num(g, 70, 0) & 1) === 1);
    } else if (type === 'ARC') {
      const [cx, cy, r] = [num(g, 10), num(g, 20), num(g, 40)];
      const a0 = (num(g, 50) * Math.PI) / 180;
      let sweep = (num(g, 51) * Math.PI) / 180 - a0;
      while (sweep <= 0) sweep += 2 * Math.PI;
      const n = arcSteps(r, sweep);
      add(type, g, Array.from({ length: n + 1 }, (_, k): XY => [cx + r * Math.cos(a0 + (sweep * k) / n), cy + r * Math.sin(a0 + (sweep * k) / n)]));
    } else if (type !== 'SEQEND') skipped[type] = (skipped[type] ?? 0) + 1;
  }
  return { features, skipped };
}
