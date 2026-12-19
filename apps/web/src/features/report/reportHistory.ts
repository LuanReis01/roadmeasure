/**
 * E13 — histórico detalhado de alterações no relatório (opcional): cada entrada do histórico das
 * medições e dos elementos incluídos no relatório, com quem, quando, revisão, o que mudou
 * (antes → depois) e o motivo. Só lê o histórico guardado; nada é reconstruído nem inventado.
 */
import { formatPk } from '@roadmeasure/geo';
import { ROLE_LABEL, type LineRole } from '../measure/lineRole';
import type { ElementHistoryRow, MeasureHistoryEntry } from '../measure/db';

export interface HistoryReportRow {
  at: string;
  /** "Medição 3 — Linha contínua" / "Elemento 2 — Sinal de perigo" */
  item: string;
  itemKind: 'medicao' | 'elemento';
  action: string;
  user: string;
  rev: number;
  changes: string;
  reason: string;
}

const MEASURE_ACTION: Record<MeasureHistoryEntry['action'], string> = {
  criada: 'Criada',
  editada: 'Alterada',
  apagada: 'Apagada',
  reposta: 'Reposta',
  migrada: 'Migrada',
  restaurada: 'Restaurada de cópia',
  recebida: 'Recebida da base central',
  conflito: 'Conflito resolvido',
};
const ELEMENT_ACTION: Record<ElementHistoryRow['action'], string> = { criado: 'Criado', editado: 'Alterado', arquivado: 'Arquivado', reposto: 'Reposto', recebido: 'Recebido', conflito: 'Conflito resolvido' };

const FIELD: Record<string, string> = {
  name: 'nome',
  coords: 'geometria',
  breaks: 'quebras',
  width: 'largura',
  multiplier: 'multiplicador',
  notes: 'observações',
  deletedAt: 'apagada',
  gpsAccuracy: 'precisão GPS',
  origin: 'origem',
  route: 'posição ou cálculo',
  kind: 'tipo',
  road: 'estrada',
  pkStart: 'PK inicial',
  pkEnd: 'PK final',
  category: 'categoria',
  type: 'tipo',
  geomKind: 'geometria (tipo)',
  sentido: 'sentido',
  pk: 'PK',
  pkSource: 'proveniência do PK',
  pkQuality: 'qualidade do PK',
  state: 'estado',
  accuracy: 'precisão',
  surveys: 'levantamentos',
  archivedAt: 'arquivo',
};
const PK_FIELDS = new Set(['pk', 'pkEnd', 'pkStart']);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Valor legível e curto (geometrias resumidas ao nº de pontos; textos longos cortados). */
export function fmtValue(key: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (key === 'coords' && Array.isArray(v)) return `${v.length} ponto(s)`;
  if (Array.isArray(v)) return v.length ? v.map((x) => fmtValue('', x)).join(', ').slice(0, 60) : '—';
  if (typeof v === 'number') return PK_FIELDS.has(key) ? formatPk(v) : v.toLocaleString('pt-PT', { maximumFractionDigits: 3 });
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  if (typeof v === 'string') {
    if (ISO.test(v)) return new Date(v).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    return v.length > 40 ? `${v.slice(0, 39)}…` : v;
  }
  if (key === 'route') {
    const p = (v as { posicao?: LineRole }).posicao;
    return p ? ROLE_LABEL[p] : 'sem posição';
  }
  const s = JSON.stringify(v);
  return s.length > 40 ? `${s.slice(0, 39)}…` : s;
}

export function fmtChanges(changes: Record<string, { from: unknown; to: unknown }>): string {
  return Object.entries(changes ?? {})
    .map(([k, c]) => `${FIELD[k] ?? k}: ${fmtValue(k, c?.from)} → ${fmtValue(k, c?.to)}`)
    .join('; ');
}

/**
 * Linhas do histórico só das medições e dos elementos que estão no relatório (pela ordem do tempo).
 * `measures` / `elements`: id → { n, label } da numeração do relatório.
 */
export function historyRows(
  measureHist: MeasureHistoryEntry[],
  elementHist: ElementHistoryRow[],
  measures: Map<string, { n: number; label: string }>,
  elements: Map<string, { n: number; label: string }>,
): HistoryReportRow[] {
  const out: HistoryReportRow[] = [];
  for (const h of measureHist) {
    const m = measures.get(h.measurementId);
    if (!m) continue;
    out.push({ at: h.at, item: `Medição ${m.n} — ${m.label}`, itemKind: 'medicao', action: MEASURE_ACTION[h.action] ?? h.action, user: h.user, rev: h.rev, changes: fmtChanges(h.changes), reason: h.reason ?? '' });
  }
  for (const h of elementHist) {
    const e = elements.get(h.elementId);
    if (!e) continue;
    out.push({ at: h.at, item: `Elemento ${e.n} — ${e.label}`, itemKind: 'elemento', action: ELEMENT_ACTION[h.action] ?? h.action, user: h.user, rev: h.rev, changes: fmtChanges(h.changes), reason: h.reason ?? '' });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.item.localeCompare(b.item, 'pt', { numeric: true }) || a.rev - b.rev);
}
