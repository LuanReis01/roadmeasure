/**
 * Conteúdo dos relatórios (PDF e Excel): linhas e totais calculados a partir das medições, com o
 * mesmo cálculo da aplicação (`quantities`). Puro — sem interface nem ficheiros (testado em
 * test/report.test.ts). Os totais somam os valores exatos; só a apresentação arredonda.
 */
import { formatPk, type LonLat, type MeasureKind, type PkQuality } from '@roadmeasure/geo';
import { isOrthoMeta, quantities, type ElementState, type Measurement, type MeasureOrigin } from '../measure/db';
import { ROLE_LABEL, roleOf, type LineRole } from '../measure/lineRole';
import { STATE_LABEL } from '../elements/catalog';
import { gpsNotes, gpsSummary, inPkInterval, type GpsSummary, type ReportExtras } from './reportExtras';

export const KIND_LABEL: Record<MeasureKind, string> = { linha: 'Linha', area: 'Área', pontos: 'Pontos', distancia: 'Distância (2 pontos)', percurso: 'Percurso GPS', rotunda: 'Rotunda (ortofoto)', 'meia-rotunda': 'Meia rotunda (ortofoto)' };
export const ORIGIN_LABEL: Record<MeasureOrigin, string> = { desenho: 'Desenhada no mapa', gps: 'Pontos GPS', pk: 'Entre PK (eixo)', estrada: 'Pela estrada (eixo da RRN)' };
/** PK das medições são sempre calculados ao longo do eixo; a classificação indica a fonte da calibração. */
export const PK_QUALITY_LABEL: Record<PkQuality, string> = {
  oficial: 'calculado a partir de PK com fonte oficial declarada',
  observado: 'calculado a partir de referências observadas',
  'nao-oficial': 'calculado a partir de dados não oficiais',
  manual: 'calculado a partir de referência manual',
};

export const NO_ROAD = 'Sem estrada associada';

export interface ReportFilters {
  kinds?: MeasureKind[];
  /** Designação da estrada (ex.: "A25"); vazio = todas. */
  road?: string | null;
  /** Datas de criação (AAAA-MM-DD, inclusive). */
  from?: string | null;
  to?: string | null;
  /** E13: intervalo de PK (m) na estrada escolhida; itens sem PK ficam de fora (e são contados). */
  pkFrom?: number | null;
  pkTo?: number | null;
  /** E13: inventário — categorias e estados (vazio = todos). */
  categories?: string[];
  states?: ElementState[];
}

export interface ReportMeta {
  title: string;
  projectName: string;
  /** Quem gerou o relatório. */
  generatedBy: string;
  generatedAt: Date;
  filters: ReportFilters;
  appVersion: string;
}

export interface ReportRow {
  n: number;
  id: string;
  name: string;
  kind: MeasureKind;
  kindLabel: string;
  road: string | null;
  pkStart: string | null;
  pkEnd: string | null;
  pkNote: string | null;
  /** Comprimento geodésico (m) — linhas, distâncias, percursos; perímetro nas áreas. */
  length: number | null;
  /** Área geodésica (m²) — só áreas. */
  area: number | null;
  width: number | null;
  /** eixo, guias ou as duas coisas; null = só medir */
  role: LineRole | null;
  multiplier: number;
  /** Quantidade final (com multiplicador) e unidade. */
  quantity: number;
  unit: 'm' | 'm²' | 'un';
  formula: string;
  /** Área pintada (m²) — linhas com largura. */
  painted: number | null;
  excluded: number | null;
  origin: string;
  gpsAccuracy: number | null;
  author: string;
  createdAt: string;
  updatedAt: string;
  rev: number;
  notes: string;
  coords: LonLat[];
  breaks: number[];
  warnings: string[];
}

export interface Totals {
  /** Soma das quantidades em metros (linhas, distâncias, percursos). */
  lengthM: number;
  /** Soma das quantidades em m² das áreas desenhadas. */
  areaM2: number;
  /** Soma das áreas pintadas (linhas × largura). */
  paintedM2: number;
  units: number;
  count: number;
}

export interface GroupTotal extends Totals {
  key: string;
  label: string;
}

export interface Report {
  meta: ReportMeta;
  rows: ReportRow[];
  totals: Totals;
  byKind: GroupTotal[];
  byRoad: GroupTotal[];
  notes: string[];
  /** E13: qualidade do GPS e interrupções (sempre calculada). */
  gps: GpsSummary;
  /** E13: elementos, fotografias e progressiva (só quando pedidos). */
  extras: ReportExtras;
}

const emptyTotals = (): Totals => ({ lengthM: 0, areaM2: 0, paintedM2: 0, units: 0, count: 0 });

function add(t: Totals, r: ReportRow) {
  t.count += 1;
  if (r.unit === 'm') t.lengthM += r.quantity;
  else if (r.unit === 'm²') t.areaM2 += r.quantity;
  else t.units += r.quantity;
  if (r.painted !== null) t.paintedM2 += r.painted;
}

const day = (iso: string) => iso.slice(0, 10);

export function filterMeasurements(list: Measurement[], f: ReportFilters): Measurement[] {
  const road = f.road?.trim().toUpperCase() || null;
  return list.filter(
    (m) =>
      !m.deletedAt &&
      (!f.kinds?.length || f.kinds.includes(m.kind)) &&
      (!road || (m.road ?? '').toUpperCase() === road) &&
      (!road || inPkInterval(f, m.pkStart, m.pkEnd)) &&
      (!f.from || day(m.createdAt) >= f.from) &&
      (!f.to || day(m.createdAt) <= f.to),
  );
}

export function toRow(m: Measurement, n: number): ReportRow {
  const q = quantities(m);
  const g = q.geo;
  const hasPk = m.road && m.pkStart !== null && m.pkEnd !== null;
  return {
    n,
    id: m.id,
    name: roleOf(m) ? `${m.name} · ${ROLE_LABEL[roleOf(m)!]}` : m.name,
    role: roleOf(m),
    kind: m.kind,
    kindLabel: KIND_LABEL[m.kind],
    road: m.road,
    pkStart: hasPk ? formatPk(m.pkStart!) : null,
    pkEnd: hasPk ? formatPk(m.pkEnd!) : null,
    pkNote: hasPk && m.pkQuality ? `PK ${PK_QUALITY_LABEL[m.pkQuality]}${m.pkSource ? ` (${m.pkSource})` : ''}` : null,
    length: m.kind === 'pontos' ? null : g.length,
    area: m.kind === 'area' ? g.area : null,
    width: m.kind === 'linha' ? m.width : null,
    multiplier: m.multiplier,
    quantity: q.main.value,
    unit: q.main.unit,
    formula: q.main.formula,
    painted: q.extra ? q.extra.value : null,
    excluded: m.kind === 'percurso' && g.excludedLength > 0 ? g.excludedLength : null,
    origin: ORIGIN_LABEL[m.origin],
    gpsAccuracy: m.gpsAccuracy,
    author: m.createdBy || '—',
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    rev: m.rev,
    notes: m.notes,
    coords: m.coords,
    breaks: m.breaks ?? [],
    warnings: g.errors,
  };
}

function group(rows: ReportRow[], keyOf: (r: ReportRow) => string, labelOf: (k: string) => string): GroupTotal[] {
  const map = new Map<string, GroupTotal>();
  for (const r of rows) {
    const k = keyOf(r);
    let t = map.get(k);
    if (!t) map.set(k, (t = { key: k, label: labelOf(k), ...emptyTotals() }));
    add(t, r);
  }
  return [...map.values()];
}

const KIND_ORDER: MeasureKind[] = ['linha', 'area', 'percurso', 'distancia', 'pontos'];

export function buildReport(list: Measurement[], meta: ReportMeta, extras: ReportExtras = {}): Report {
  // por estrada; dentro da estrada por PK (as sem PK no fim); depois por data
  const pkKey = (m: Measurement) => (m.pkStart === null ? Number.MAX_SAFE_INTEGER : Math.min(m.pkStart, m.pkEnd ?? m.pkStart));
  const sorted = filterMeasurements(list, meta.filters).sort(
    (a, b) => (a.road ?? '￿').localeCompare(b.road ?? '￿', 'pt', { numeric: true }) || pkKey(a) - pkKey(b) || a.createdAt.localeCompare(b.createdAt),
  );
  const rows = sorted.map((m, i) => toRow(m, i + 1));
  const totals = emptyTotals();
  rows.forEach((r) => add(totals, r));
  const byKind = group(rows, (r) => r.kind, (k) => KIND_LABEL[k as MeasureKind]).sort((a, b) => KIND_ORDER.indexOf(a.key as MeasureKind) - KIND_ORDER.indexOf(b.key as MeasureKind));
  const byRoad = group(rows, (r) => r.road ?? NO_ROAD, (k) => k).sort((a, b) => (a.key === NO_ROAD ? 1 : b.key === NO_ROAD ? -1 : a.key.localeCompare(b.key, 'pt', { numeric: true })));
  const notes = [
    'Comprimentos e áreas geodésicos no elipsoide WGS84 (método de Karney / GeographicLib); unidades do Sistema Internacional (m, m²).',
    'Quantidade = valor medido × multiplicador. Área pintada = comprimento × largura da marca × multiplicador.',
    'Os PK indicados são calculados por interpolação ao longo do eixo entre referências; não são PK oficiais, exceto quando a fonte oficial é indicada.',
  ];
  if (rows.some((r) => r.excluded)) notes.push('Percursos GPS: as pausas e lacunas de sinal não são contabilizadas.');
  // as imagens usadas em cada medição, não a atual: há rotundas medidas em 2021 e em 2025
  const orthos = [...new Set(sorted.map((m) => m.route).filter(isOrthoMeta).map(({ imagem: i }) => `DGT ${i.ano}, ${Math.round(i.resolucaoM * 100)} cm`))].sort();
  if (rows.some((r) => r.kind === 'rotunda' || r.kind === 'meia-rotunda'))
    notes.push(`Rotundas e meias rotundas: perímetro / comprimento do arco estimados sobre a ortofoto${orthos.length ? ` (${orthos.join('; ')})` : ''}, por ajuste de um círculo aos pontos marcados. Estimativa por imagem aérea, sem precisão topográfica.`);
  if (rows.some((r) => r.kind === 'distancia')) notes.push('Distância (2 pontos): linha reta geodésica, não é a distância ao longo da estrada.');
  const gps = gpsSummary(rows, list);
  notes.push(...gpsNotes(gps));
  const f = meta.filters;
  if (f.road && (f.pkFrom != null || f.pkTo != null)) {
    const noPk = list.filter((m) => !m.deletedAt && (m.road ?? '').toUpperCase() === f.road!.trim().toUpperCase() && (m.pkStart === null || m.pkEnd === null)).length;
    if (noPk) notes.push(`${noPk} medição(ões) de ${f.road.trim().toUpperCase()} sem PK não entram no intervalo de PK escolhido.`);
  }
  if (extras.elements?.length) notes.push('Elementos: o PK é estimado pelo motor próprio ou indicado pelo técnico (assinalado); a precisão GPS é a declarada pelo aparelho.');
  if (extras.photos?.length) notes.push('Fotografias: o original fica intacto no aparelho (SHA-256 indicado); estrada e PK do local são estimados.');
  return { meta, rows, totals, byKind, byRoad, notes, gps, extras };
}

// —— formatação comum (pt-PT) ——
export const fmtNum = (v: number, d = 2) => v.toLocaleString('pt-PT', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: true });
export const fmtDate = (iso: string | Date) => {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fmtQty = (v: number, unit: 'm' | 'm²' | 'un') => (unit === 'un' ? `${fmtNum(v, 0)} un` : `${fmtNum(v)} ${unit}`);

export function describeFilters(f: ReportFilters): string {
  const parts: string[] = [];
  if (f.kinds?.length) parts.push(`tipos: ${f.kinds.map((k) => KIND_LABEL[k]).join(', ')}`);
  if (f.road?.trim()) parts.push(`estrada ${f.road.trim().toUpperCase()}`);
  if (f.road?.trim() && (f.pkFrom != null || f.pkTo != null)) parts.push(`PK ${f.pkFrom != null ? formatPk(Math.min(f.pkFrom, f.pkTo ?? f.pkFrom)) : '…'} a ${f.pkTo != null ? formatPk(Math.max(f.pkTo, f.pkFrom ?? f.pkTo)) : '…'}`);
  if (f.categories?.length) parts.push(`categorias: ${f.categories.join(', ')}`);
  if (f.states?.length) parts.push(`estados: ${f.states.map((s) => STATE_LABEL[s]).join(', ')}`);
  if (f.from || f.to) parts.push(`criadas ${f.from ? `de ${f.from.split('-').reverse().join('/')}` : ''}${f.from && f.to ? ' ' : ''}${f.to ? `até ${f.to.split('-').reverse().join('/')}` : ''}`);
  return parts.length ? parts.join(' · ') : 'todas as medições do projeto';
}

export function reportFileName(meta: ReportMeta, ext: 'pdf' | 'xlsx'): string {
  const d = meta.generatedAt;
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const base = `Relatorio_${meta.projectName}_${stamp}`
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\w\-]+/g, '_')
    .replace(/_+/g, '_');
  return `${base}.${ext}`;
}
