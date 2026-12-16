/**
 * E13 — partes acrescentadas ao relatório: inventário de elementos, fotografias, qualidade do GPS
 * e interrupções, progressiva por intervalo de PK e CSV das medições.
 * Tudo é opcional: sem estes dados o relatório fica exatamente como antes.
 */
import { formatPk } from '@roadmeasure/geo';
import type { ElementRow, ElementState, Measurement, PhotoRow } from '../measure/db';
import { SENTIDO_LABEL, STATE_LABEL } from '../elements/catalog';
import { placeText, positionText } from '../photos/photoModel';
import type { Progressive } from '../progressive/progressiveModel';
import type { ReportFilters, ReportRow } from './reportModel';
import type { HistoryReportRow } from './reportHistory';

/** Precisão declarada (m) acima da qual uma medição GPS é assinalada. */
export const GPS_ACCURACY_LIMIT = 10;

export interface ElementReportRow {
  n: number;
  id: string;
  category: string;
  type: string;
  geom: string;
  road: string | null;
  pk: string | null;
  pkNote: string | null;
  sentido: string | null;
  state: string;
  position: string;
  notes: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  rev: number;
  photos: number;
}

export interface PhotoReportRow {
  n: number;
  id: string;
  fileName: string;
  takenAt: string;
  position: string;
  place: string;
  linkedTo: string;
  note: string;
  author: string;
  sha256: string;
  uploaded: boolean;
  /** Fora da estrada/PK escolhidos (motivo); null = dentro ou sem filtro de estrada. */
  outside?: string | null;
}

export interface GpsSummary {
  /** Medições com pontos GPS (origem GPS ou percursos). */
  gpsMeasurements: number;
  withoutAccuracy: number;
  /** Com precisão declarada pior do que GPS_ACCURACY_LIMIT. */
  worseThanLimit: number;
  worstAccuracy: number | null;
  /** Percursos com interrupções (pausas ou lacunas de sinal) e total não contabilizado. */
  tracksWithBreaks: number;
  interruptions: number;
  excludedM: number;
}

export interface ReportExtras {
  elements?: ElementReportRow[];
  elementTotals?: { category: string; count: number; byState: Partial<Record<ElementState, number>> }[];
  photos?: PhotoReportRow[];
  /** Aviso das fotografias que ficaram fora da seleção (null/ausente = nenhuma). */
  photoNote?: string | null;
  progressive?: Progressive | null;
  gps?: GpsSummary;
  /** Histórico de alterações das medições e elementos incluídos (opcional). */
  history?: HistoryReportRow[];
}

const day = (iso: string) => iso.slice(0, 10);
const norm = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();

/** Interrupções de cada medição (só percursos): número de segmentos não contabilizados. */
export const interruptionsOf = (r: Pick<ReportRow, 'kind' | 'breaks'>) => (r.kind === 'percurso' ? r.breaks.length : 0);

export function gpsSummary(rows: ReportRow[], measurements: Measurement[]): GpsSummary {
  const byId = new Map(measurements.map((m) => [m.id, m]));
  const gps = rows.filter((r) => {
    const m = byId.get(r.id);
    return r.kind === 'percurso' || m?.origin === 'gps';
  });
  const accs = gps.map((r) => r.gpsAccuracy).filter((v): v is number => v != null);
  const tracks = rows.filter((r) => interruptionsOf(r) > 0);
  return {
    gpsMeasurements: gps.length,
    withoutAccuracy: gps.length - accs.length,
    worseThanLimit: accs.filter((a) => a > GPS_ACCURACY_LIMIT).length,
    worstAccuracy: accs.length ? Math.max(...accs) : null,
    tracksWithBreaks: tracks.length,
    interruptions: tracks.reduce((s, r) => s + interruptionsOf(r), 0),
    excludedM: rows.reduce((s, r) => s + (r.excluded ?? 0), 0),
  };
}

export function gpsNotes(g: GpsSummary): string[] {
  if (!g.gpsMeasurements) return [];
  const out = [
    `Qualidade GPS: ${g.gpsMeasurements} medição(ões) com pontos GPS; a precisão indicada é a declarada pelo aparelho (pior ponto de cada medição), não uma garantia.`,
  ];
  if (g.worseThanLimit) out.push(`${g.worseThanLimit} medição(ões) com precisão declarada pior do que ${GPS_ACCURACY_LIMIT} m (pior: ${Math.round(g.worstAccuracy ?? 0)} m): rever antes de usar como quantidade final.`);
  if (g.withoutAccuracy) out.push(`${g.withoutAccuracy} medição(ões) GPS sem precisão declarada.`);
  if (g.interruptions)
    out.push(`Interrupções: ${g.interruptions} pausa(s)/lacuna(s) de sinal em ${g.tracksWithBreaks} percurso(s); ${g.excludedM.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} m não contabilizados.`);
  return out;
}

/** O intervalo de PK (se houver) contém [a, b]? (sobreposição) */
export function inPkInterval(f: ReportFilters, a: number | null, b: number | null): boolean {
  if (f.pkFrom == null && f.pkTo == null) return true;
  if (a == null) return false;
  const lo = Math.min(a, b ?? a);
  const hi = Math.max(a, b ?? a);
  const from = f.pkFrom ?? -Infinity;
  const to = f.pkTo ?? Infinity;
  return hi >= Math.min(from, to) && lo <= Math.max(from, to);
}

export function filterElements(list: ElementRow[], f: ReportFilters): ElementRow[] {
  const road = norm(f.road) || null;
  return list.filter(
    (e) =>
      !e.archivedAt &&
      (!road || norm(e.road) === road) &&
      (!f.categories?.length || f.categories.includes(e.category)) &&
      (!f.states?.length || f.states.includes(e.state)) &&
      (!f.from || day(e.createdAt) >= f.from) &&
      (!f.to || day(e.createdAt) <= f.to) &&
      (!road || inPkInterval(f, e.pk, e.pkEnd)),
  );
}

export function elementRows(list: ElementRow[], f: ReportFilters, photos: PhotoRow[] = []): ElementReportRow[] {
  const key = (e: ElementRow) => (e.pk == null ? Number.MAX_SAFE_INTEGER : Math.min(e.pk, e.pkEnd ?? e.pk));
  return filterElements(list, f)
    .sort((a, b) => (a.road || '￿').localeCompare(b.road || '￿', 'pt', { numeric: true }) || key(a) - key(b) || a.createdAt.localeCompare(b.createdAt))
    .map((e, i) => ({
      n: i + 1,
      id: e.id,
      category: e.category,
      type: e.type,
      geom: e.geomKind === 'ponto' ? 'Ponto' : `Linha (${e.coords.length} pontos)`,
      road: e.road || null,
      pk: e.pk == null ? null : e.pkEnd != null ? `${formatPk(e.pk)}–${formatPk(e.pkEnd)}` : formatPk(e.pk),
      pkNote: e.pk == null ? null : e.pkSource === 'manual' ? 'indicado pelo técnico' : 'estimado (motor próprio, não oficial)',
      sentido: e.sentido ? SENTIDO_LABEL[e.sentido] : null,
      state: STATE_LABEL[e.state],
      position: e.origin === 'gps' ? `GPS ±${Math.round(e.accuracy ?? 0)} m (declarada)` : 'indicada no mapa',
      notes: e.notes,
      author: e.createdBy,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      rev: e.rev,
      photos: photos.filter((p) => p.elementId === e.id && !p.deletedAt).length,
    }));
}

export function elementTotals(list: ElementRow[], f: ReportFilters): NonNullable<ReportExtras['elementTotals']> {
  const map = new Map<string, { category: string; count: number; byState: Partial<Record<ElementState, number>> }>();
  for (const e of filterElements(list, f)) {
    const t = map.get(e.category) ?? { category: e.category, count: 0, byState: {} };
    t.count++;
    t.byState[e.state] = (t.byState[e.state] ?? 0) + 1;
    map.set(e.category, t);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, 'pt'));
}

/** Medições e elementos incluídos no relatório: as fotografias ligadas a eles entram sempre. */
export interface PhotoLinks {
  measurements?: Set<string>;
  elements?: Set<string>;
}

const linkedTo = (p: PhotoRow, l?: PhotoLinks) => !!l && ((!!p.measurementId && !!l.measurements?.has(p.measurementId)) || (!!p.elementId && !!l.elements?.has(p.elementId)));
const inPeriod = (p: PhotoRow, f: ReportFilters) => (!f.from || day(p.takenAt) >= f.from) && (!f.to || day(p.takenAt) <= f.to);

/**
 * Fotografias no relatório (decisão do utilizador, 2026-12-16): entram TODAS as do levantamento,
 * mesmo longe da estrada/PK escolhidos; só o período (datas), se indicado, as limita.
 */
export function photoSelected(p: PhotoRow, f: ReportFilters): boolean {
  return !p.deletedAt && inPeriod(p, f);
}

/**
 * Com estrada escolhida: porque é que a fotografia está fora da estrada/PK do relatório (null se
 * está dentro, ou se está ligada a uma medição/elemento do relatório). Só para assinalar.
 */
export function photoOutsideReason(p: PhotoRow, f: ReportFilters, links?: PhotoLinks): string | null {
  const road = norm(f.road).replace(/\s+/g, '');
  if (!road || linkedTo(p, links)) return null;
  if (!p.place?.road || (p.place.pk == null && (f.pkFrom != null || f.pkTo != null))) return 'sem estrada/PK estimado no local';
  if (norm(p.place.road).replace(/\s+/g, '') !== road) return 'noutra estrada';
  return inPkInterval(f, p.place.pk ?? null, null) ? null : 'fora do intervalo de PK';
}

/** Contagens para o aviso: fora do período (não entram) e fora da estrada/PK (entram, assinaladas). */
export function photoExclusions(list: PhotoRow[], f: ReportFilters, links?: PhotoLinks): { outsidePeriod: number; outsideSelection: number } {
  const out = { outsidePeriod: 0, outsideSelection: 0 };
  for (const p of list) {
    if (p.deletedAt) continue;
    if (!inPeriod(p, f)) out.outsidePeriod++;
    else if (photoOutsideReason(p, f, links)) out.outsideSelection++;
  }
  return out;
}

/** Aviso legível (null se nada a dizer). */
export function photoExclusionNote(x: ReturnType<typeof photoExclusions>): string | null {
  const parts = [
    x.outsideSelection ? `${x.outsideSelection} fotografia(s) estão fora da estrada/PK escolhidos e entram por pertencerem ao levantamento (assinaladas na lista).` : null,
    x.outsidePeriod ? `${x.outsidePeriod} fotografia(s) ficaram fora por serem de outras datas (filtro de período).` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : null;
}

export function photoRows(list: PhotoRow[], f: ReportFilters, names: { measurements?: Map<string, string>; elements?: Map<string, string> } = {}, links?: PhotoLinks): PhotoReportRow[] {
  return list
    .filter((p) => photoSelected(p, f))
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt))
    .map((p, i) => ({
      n: i + 1,
      id: p.id,
      fileName: p.fileName,
      takenAt: p.takenAt,
      position: positionText(p.position),
      place: placeText(p.place),
      linkedTo: [
        p.measurementId ? `medição ${names.measurements?.get(p.measurementId) ?? p.measurementId.slice(0, 8)}` : null,
        p.elementId ? `elemento ${names.elements?.get(p.elementId) ?? p.elementId.slice(0, 8)}` : null,
        p.trackId ? 'percurso' : null,
        p.refId ? 'referência PK' : null,
      ]
        .filter(Boolean)
        .join(', '),
      note: p.note,
      author: p.createdBy,
      sha256: p.sha256,
      uploaded: !!p.uploadedAt,
      outside: photoOutsideReason(p, f, links),
    }));
}

const csvCell = (v: string | number | null) => {
  if (v == null) return '';
  const s = typeof v === 'number' ? v.toLocaleString('pt-PT', { useGrouping: false, maximumFractionDigits: 3 }) : v;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV das medições do relatório (";", decimais com vírgula, BOM para o Excel). */
export function measurementsCsv(rows: ReportRow[]): string {
  const head = ['n', 'nome', 'tipo', 'estrada', 'pk_inicio', 'pk_fim', 'comprimento_m', 'area_m2', 'largura_m', 'multiplicador', 'quantidade', 'unidade', 'area_pintada_m2', 'nao_contado_m', 'interrupcoes', 'origem', 'precisao_gps_declarada_m', 'nota_pk', 'autor', 'criada', 'alterada', 'revisao', 'observacoes', 'id'];
  const lines = rows.map((r) =>
    [r.n, r.name, r.kindLabel, r.road, r.pkStart, r.pkEnd, r.length, r.area, r.width, r.multiplier, r.quantity, r.unit, r.painted, r.excluded, interruptionsOf(r), r.origin, r.gpsAccuracy, r.pkNote, r.author, r.createdAt, r.updatedAt, r.rev, r.notes, r.id].map(csvCell).join(';'),
  );
  return '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
}
