/** Contas do painel (puras): filtrar registos e somar cada medição uma só vez. */
import { fmtDay, isVoid, lineArea, totals, type DocStatus, type MarkType, type ProdLine } from './model';
import type { ProdDoc } from './types';

export interface DashFilter {
  from: string;
  to: string;
  project: string;
  team: string;
  place: string;
  type: MarkType | '';
  status: DocStatus | '';
}
export const NO_FILTER: DashFilter = { from: '', to: '', project: '', team: '', place: '', type: '', status: '' };

export interface DashRow {
  line: ProdLine;
  doc: ProdDoc;
}

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** Registos que contam: eliminados nunca; cancelados e rejeitados só quando se filtra por esse estado. */
export function filterDocs(docs: ProdDoc[], f: DashFilter): ProdDoc[] {
  return docs.filter(
    (d) =>
      !d.deletedAt &&
      (f.status ? d.status === f.status : !isVoid(d.status)) &&
      (!f.project || d.projectId === f.project) &&
      (!f.from || d.data.date >= f.from) &&
      (!f.to || d.data.date <= f.to) &&
      (!f.team || norm(d.data.chefe) === norm(f.team)),
  );
}

/**
 * Uma linha por medição. Cada medição pertence a um registo só (a folha ou o diário onde foi
 * escrita); associar uma folha a um ou mais diários não a repete.
 */
export function dashRows(docs: ProdDoc[], f: DashFilter): DashRow[] {
  const seen = new Set<string>();
  const place = norm(f.place);
  return filterDocs(docs, f).flatMap((doc) =>
    doc.data.lines
      .filter((l) => (!f.type || l.type === f.type) && (!place || norm(`${doc.data.local} ${l.zone}`).includes(place)) && !seen.has(l.id) && !!seen.add(l.id))
      .map((line) => ({ line, doc })),
  );
}

export interface Bar {
  key: string;
  label: string;
  spray: number;
  manual: number;
}

function sum(rows: DashRow[], key: (r: DashRow) => string, label: (k: string) => string): Bar[] {
  const m = new Map<string, ProdLine[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r.line]);
  return [...m].map(([k, ls]) => {
    const t = totals(ls);
    return { key: k, label: label(k), spray: t.spray, manual: t.manual };
  });
}
export const byKey = (rows: DashRow[], key: (r: DashRow) => string, label: (k: string) => string = (k) => k) => sum(rows, key, label).sort((a, b) => b.spray + b.manual - a.spray - a.manual);

const DAY = 86_400_000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export type Grain = 'dia' | 'semana' | 'mês';
/** Evolução: por dia até 31 dias, por semana até 26 semanas, senão por mês. Os períodos sem produção aparecem a zero. */
export function evolution(rows: DashRow[]): { grain: Grain; bars: Bar[] } {
  const dates = rows.map((r) => r.doc.data.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!dates.length) return { grain: 'dia', bars: [] };
  const [a, b] = [utc(dates[0]), utc(dates.at(-1)!)];
  const span = (b - a) / DAY + 1;
  const grain: Grain = span <= 31 ? 'dia' : span <= 182 ? 'semana' : 'mês';
  const monday = (t: number) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  const bucket = (d: string) => (grain === 'dia' ? d : grain === 'semana' ? iso(monday(utc(d))) : d.slice(0, 7));
  const label = (k: string) => (grain === 'mês' ? `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : grain === 'semana' ? `semana de ${fmtDay(k)}` : fmtDay(k));
  const keys: string[] = [];
  if (grain === 'mês') {
    for (let y = Number(dates[0].slice(0, 4)), m = Number(dates[0].slice(5, 7)); ; m === 12 ? ((m = 1), y++) : m++) {
      const k = `${y}-${String(m).padStart(2, '0')}`;
      keys.push(k);
      if (k >= dates.at(-1)!.slice(0, 7)) break;
    }
  } else for (let t = grain === 'dia' ? a : monday(a); t <= b; t += grain === 'dia' ? DAY : 7 * DAY) keys.push(iso(t));
  const have = new Map(sum(rows.filter((r) => dates.includes(r.doc.data.date)), (r) => bucket(r.doc.data.date), label).map((x) => [x.key, x]));
  return { grain, bars: keys.map((k) => have.get(k) ?? { key: k, label: label(k), spray: 0, manual: 0 }) };
}

export interface ElementRow {
  key: string;
  name: string;
  type: MarkType;
  unit: string;
  qty: number;
  area: number;
  pending: number;
}
/** Quantidades por elemento (unidades diferentes nunca se somam). */
export function byElement(rows: DashRow[]): ElementRow[] {
  const m = new Map<string, ElementRow>();
  for (const { line: l } of rows) {
    const key = `${l.elementId}|${l.unit}`;
    const x = m.get(key) ?? { key, name: l.name, type: l.type, unit: l.unit, qty: 0, area: 0, pending: 0 };
    x.qty = Math.round((x.qty + l.qty) * 1e6) / 1e6;
    x.area = Math.round((x.area + (lineArea(l) ?? 0)) * 1e6) / 1e6;
    if (l.factor === null) x.pending++;
    m.set(key, x);
  }
  return [...m.values()].sort((a, b) => b.area - a.area);
}

/** Contagem dos registos por fase: por validar, aprovados e devolvidos. */
export const stateCounts = (docs: ProdDoc[]) => ({
  pending: docs.filter((d) => ['submetido', 'em-validacao', 'validado'].includes(d.status)).length,
  approved: docs.filter((d) => d.status === 'aprovado').length,
  returned: docs.filter((d) => d.status === 'devolvido').length,
  draft: docs.filter((d) => d.status === 'rascunho').length,
});
