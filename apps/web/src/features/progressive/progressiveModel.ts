/**
 * E10 — Progressivas: medições e elementos de uma estrada entre dois PK, ordenados pelo PK,
 * com a cobertura do intervalo e avisos de descontinuidade.
 *
 * Regras de honestidade:
 *  - Só entram itens com estrada e PK; os outros da mesma estrada são contados à parte ("sem PK").
 *  - O PK de cada item mantém a proveniência (oficial / estimado / indicado pelo técnico).
 *  - Uma medição que só em parte cai no intervalo entra com a quantidade TOTAL e é assinalada:
 *    não se reparte a quantidade por PK (a geometria não tem PK oficiais).
 *  - Troços do intervalo sem referência calibrada são avisados: aí os PK são extrapolados ou inexistentes.
 */
import { formatPk, type PkQuality } from '@roadmeasure/geo';
import { quantities, type Measurement } from '../measure/db';
import type { ElementRow } from '../measure/db';
import { STATE_LABEL } from '../elements/catalog';
import { KIND_LABEL } from '../report/reportModel';

const QUALITY_SHORT: Record<PkQuality, string> = { oficial: 'fonte oficial', observado: 'referências observadas', 'nao-oficial': 'dados não oficiais', manual: 'referência manual' };

export interface CalibratedRange {
  pkMin: number;
  pkMax: number;
  quality: PkQuality;
}

export interface ProgressiveQuery {
  road: string;
  /** PK (m) do início e do fim do intervalo; a ordem não importa. */
  from: number;
  to: number;
  /** Lacunas sem medições maiores do que isto (m) são avisadas. Por omissão 20 m. */
  minGap?: number;
}

export interface ProgressiveItem {
  kind: 'medicao' | 'elemento';
  id: string;
  /** PK (m) inicial e final do item (iguais num ponto). */
  pkA: number;
  pkB: number;
  label: string;
  detail: string;
  /** "oficial", "estimado", "indicado"… */
  pkNote: string;
  quantity: string;
  /** Parte do item (em PK) dentro do intervalo; < 1 = só em parte. */
  inside: number;
  warnings: string[];
}

export interface Gap {
  a: number;
  b: number;
}

export interface Progressive {
  road: string;
  from: number;
  to: number;
  items: ProgressiveItem[];
  /** Comprimento (em PK) coberto por pelo menos uma medição. */
  covered: number;
  coverage: number;
  gaps: Gap[];
  overlaps: Gap[];
  uncalibrated: Gap[];
  /** Itens da estrada sem PK (não entram na tabela). */
  withoutPk: { measurements: number; elements: number };
  totals: { lengthM: number; areaM2: number; units: number; measurements: number; elements: number; byCategory: { category: string; count: number }[] };
  warnings: string[];
}

const norm = (r: string | null | undefined) => (r ?? '').trim().toUpperCase();
const pkRange = (a: number, b: number) => (a === b ? `PK ${formatPk(a)}` : `PK ${formatPk(a)} a ${formatPk(b)}`);

/** União de intervalos (ordenados, fundidos). */
export function union(list: Gap[]): Gap[] {
  const s = list.filter((g) => g.b >= g.a).sort((x, y) => x.a - y.a);
  const out: Gap[] = [];
  for (const g of s) {
    const last = out[out.length - 1];
    if (last && g.a <= last.b) last.b = Math.max(last.b, g.b);
    else out.push({ ...g });
  }
  return out;
}

/** Partes de [a, b] que não estão em `covered` (união). */
export function complement(a: number, b: number, covered: Gap[]): Gap[] {
  const out: Gap[] = [];
  let x = a;
  for (const c of union(covered)) {
    if (c.b <= x) continue;
    if (c.a >= b) break;
    if (c.a > x) out.push({ a: x, b: Math.min(c.a, b) });
    x = Math.max(x, c.b);
  }
  if (x < b) out.push({ a: x, b });
  return out;
}

/** Troços onde duas ou mais medições se sobrepõem (podem estar a contar duas vezes a mesma marca). */
export function overlapsOf(list: Gap[], tol = 1): Gap[] {
  const s = [...list].sort((x, y) => x.a - y.a);
  const out: Gap[] = [];
  for (let i = 0; i < s.length; i++)
    for (let j = i + 1; j < s.length && s[j].a < s[i].b; j++) {
      const a = Math.max(s[i].a, s[j].a);
      const b = Math.min(s[i].b, s[j].b);
      if (b - a > tol) out.push({ a, b });
    }
  return union(out);
}

function measurementPkNote(m: Measurement): string {
  return m.pkQuality ? `calculado (${QUALITY_SHORT[m.pkQuality]})` : 'calculado (qualidade não indicada)';
}

function elementPkNote(e: ElementRow): string {
  if (e.pkSource === 'manual') return 'indicado pelo técnico';
  return e.pkQuality ? `estimado (${QUALITY_SHORT[e.pkQuality as PkQuality] ?? e.pkQuality})` : 'estimado';
}

export function buildProgressive(q: ProgressiveQuery, measurements: Measurement[], elements: ElementRow[], calibrated: CalibratedRange[] = []): Progressive {
  const road = norm(q.road);
  const from = Math.min(q.from, q.to);
  const to = Math.max(q.from, q.to);
  const minGap = q.minGap ?? 20;
  const len = to - from;
  const items: ProgressiveItem[] = [];
  const withoutPk = { measurements: 0, elements: 0 };
  const spans: Gap[] = [];
  const totals = { lengthM: 0, areaM2: 0, units: 0, measurements: 0, elements: 0, byCategory: [] as { category: string; count: number }[] };
  const cats = new Map<string, number>();
  const inside = (a: number, b: number) => (b === a ? (a >= from && a <= to ? 1 : 0) : Math.max(0, Math.min(b, to) - Math.max(a, from)) / (b - a));

  for (const m of measurements) {
    if (m.deletedAt || norm(m.road) !== road) continue;
    if (m.pkStart == null || m.pkEnd == null) {
      withoutPk.measurements++;
      continue;
    }
    const a = Math.min(m.pkStart, m.pkEnd);
    const b = Math.max(m.pkStart, m.pkEnd);
    if (b < from || a > to) continue;
    const share = inside(a, b);
    const qn = quantities(m);
    const warnings: string[] = [];
    if (share < 1) warnings.push(`Só ${Math.round(share * 100)} % no intervalo: a quantidade indicada é a da medição inteira.`);
    if (m.pkQuality === 'nao-oficial') warnings.push('PK não oficial.');
    items.push({
      kind: 'medicao',
      id: m.id,
      pkA: a,
      pkB: b,
      label: m.name || KIND_LABEL[m.kind],
      detail: KIND_LABEL[m.kind],
      pkNote: measurementPkNote(m),
      quantity: qn.main.formula ? `${qn.main.value.toLocaleString('pt-PT', { maximumFractionDigits: 2 })} ${qn.main.unit}` : '',
      inside: share,
      warnings,
    });
    totals.measurements++;
    if (qn.main.unit === 'm') totals.lengthM += qn.main.value;
    else if (qn.main.unit === 'm²') totals.areaM2 += qn.main.value;
    else totals.units += qn.main.value;
    if (b > a) spans.push({ a: Math.max(a, from), b: Math.min(b, to) });
  }

  for (const e of elements) {
    if (e.archivedAt || norm(e.road) !== road) continue;
    if (e.pk == null) {
      withoutPk.elements++;
      continue;
    }
    const a = Math.min(e.pk, e.pkEnd ?? e.pk);
    const b = Math.max(e.pk, e.pkEnd ?? e.pk);
    if (b < from || a > to) continue;
    const share = inside(a, b);
    const warnings: string[] = [];
    if (share < 1) warnings.push(`Só ${Math.round(share * 100)} % no intervalo.`);
    if (e.state === 'em-falta' || e.state === 'mau') warnings.push(`Estado: ${STATE_LABEL[e.state]}.`);
    items.push({
      kind: 'elemento',
      id: e.id,
      pkA: a,
      pkB: b,
      label: e.type,
      detail: `${e.category} · ${STATE_LABEL[e.state]}`,
      pkNote: elementPkNote(e),
      quantity: e.geomKind === 'ponto' ? '1 un' : '',
      inside: share,
      warnings,
    });
    totals.elements++;
    cats.set(e.category, (cats.get(e.category) ?? 0) + 1);
  }

  items.sort((x, y) => x.pkA - y.pkA || x.pkB - y.pkB || x.kind.localeCompare(y.kind));
  totals.byCategory = [...cats].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);

  const cov = union(spans);
  const covered = cov.reduce((s, g) => s + (g.b - g.a), 0);
  const gaps = complement(from, to, cov).filter((g) => g.b - g.a >= minGap);
  const overlaps = overlapsOf(spans);
  const uncalibrated = calibrated.length
    ? complement(
        from,
        to,
        calibrated.map((c) => ({ a: c.pkMin, b: c.pkMax })),
      ).filter((g) => g.b - g.a >= 1)
    : len > 0
      ? [{ a: from, b: to }]
      : [];

  const warnings: string[] = [];
  if (!calibrated.length) warnings.push(`Não há referências de PK calibradas para ${road} neste aparelho: os PK dos itens não podem ser confirmados no intervalo.`);
  else
    for (const g of uncalibrated)
      warnings.push(`Sem referência calibrada entre ${pkRange(g.a, g.b)}: aí os PK são extrapolados ou não existem (estimativa, não oficial).`);
  if (calibrated.length > 1) {
    const holes = complement(
      Math.min(...calibrated.map((c) => c.pkMin)),
      Math.max(...calibrated.map((c) => c.pkMax)),
      calibrated.map((c) => ({ a: c.pkMin, b: c.pkMax })),
    ).filter((g) => g.a < to && g.b > from && g.b - g.a >= 1);
    for (const h of holes) warnings.push(`Descontinuidade na referência de PK entre ${pkRange(h.a, h.b)} (troços calibrados separados).`);
  }
  for (const g of gaps) warnings.push(`Sem medições entre ${pkRange(g.a, g.b)} (${Math.round(g.b - g.a)} m).`);
  for (const o of overlaps) warnings.push(`Medições sobrepostas entre ${pkRange(o.a, o.b)}: confirmar que a mesma marca não está contada duas vezes.`);
  if (withoutPk.measurements || withoutPk.elements)
    warnings.push(`${withoutPk.measurements} medição(ões) e ${withoutPk.elements} elemento(s) de ${road} sem PK não estão incluídos.`);
  if (items.some((i) => i.inside < 1)) warnings.push('Há itens só em parte no intervalo (assinalados).');

  return { road, from, to, items, covered, coverage: len > 0 ? covered / len : 0, gaps, overlaps, uncalibrated, withoutPk, totals, warnings };
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV (separador ";", pt-PT) da progressiva. */
export function progressiveCsv(p: Progressive): string {
  const head = ['pk_inicio', 'pk_fim', 'tipo', 'designacao', 'detalhe', 'quantidade', 'proveniencia_pk', 'fracao_no_intervalo', 'avisos', 'id'];
  const rows = p.items.map((i) => [formatPk(i.pkA), formatPk(i.pkB), i.kind === 'medicao' ? 'medição' : 'elemento', i.label, i.detail, i.quantity, i.pkNote, i.inside.toFixed(2).replace('.', ','), i.warnings.join(' '), i.id]);
  const meta = [
    [`# Progressiva ${p.road} ${pkRange(p.from, p.to)}`],
    [`# Cobertura por medições: ${(p.coverage * 100).toFixed(0)} %`],
    ...p.warnings.map((w) => [`# Aviso: ${w}`]),
  ];
  return '﻿' + [...meta, head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

export const progressiveFileName = (p: Progressive) => `progressiva_${p.road}_${formatPk(p.from)}_${formatPk(p.to)}.csv`.replace(/[^\w.+-]+/g, '_');
