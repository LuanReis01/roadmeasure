/**
 * Folha de Medição de um conjunto de medições (as que estão filtradas em Pinturas → Medições).
 * Junta medições de várias folhas num só documento, sem criar registos nem copiar nada.
 */
import { PAINT_KIND_LABEL, fmtDay, paintKind } from './model';
import { docNumber } from './docRepo';
import type { FolhaHead } from './folhaModelo';
import { statusNote, type SheetInfo, type XlsxRow } from './prodExport';
import type { ProdDoc } from './types';

const uniq = (l: string[]) => [...new Set(l.map((x) => x.trim()).filter(Boolean))];
const joined = (l: string[], max = 4) => {
  const u = uniq(l);
  return u.length > max ? `${u.slice(0, max).join(', ')} e mais ${u.length - max}` : u.join(', ');
};
const docsOf = (rows: XlsxRow[]) => [...new Map(rows.map((r) => [r.doc.id, r.doc])).values()];

export function sheetInfo(rows: XlsxRow[], range: { from: string; to: string }): SheetInfo {
  const docs = docsOf(rows);
  const dates = docs.map((d) => d.data.date).sort();
  const [a, b] = [range.from || dates[0] || '', range.to || dates.at(-1) || ''];
  const approved = rows.filter((r) => r.doc.status === 'aprovado' && !r.doc.opId).length;
  const projects = uniq(rows.map((r) => r.project)).sort((x, y) => x.localeCompare(y, 'pt'));
  const manyDays = dates[0] !== dates.at(-1);
  const of = (k: 'cliente' | 'local' | 'centroCusto' | 'chefe' | 'responsavel') => joined(docs.map((d) => d.data[k]));
  const kind = paintKind({}, rows.map((r) => r.line));
  return {
    title: 'Folha de Medição',
    approved: approved === rows.length,
    note: approved === rows.length ? 'Todas as medições estão aprovadas.' : `${approved} de ${rows.length} medições aprovadas. As restantes ainda não têm valor de aprovação.`,
    project: joined(projects, 3),
    period: a === b ? fmtDay(a) : `${fmtDay(a)} a ${fmtDay(b)}`,
    identity: [
      ['Empreitada', joined(projects, 3)],
      ['Data', a === b ? fmtDay(a) : `${fmtDay(a)} a ${fmtDay(b)}`],
      ['Cliente', of('cliente')],
      ['Tipo de pintura', kind ? PAINT_KIND_LABEL[kind] : ''],
      ['Local', of('local')],
      ['Centro de custo', of('centroCusto')],
      ['Chefe de equipa', of('chefe')],
      ['Responsável', of('responsavel')],
      ['Folhas', joined(docs.map(docNumber))],
    ],
    extra: new Map(rows.map(({ line, doc, project }) => [line.id, [manyDays && fmtDay(doc.data.date), projects.length > 1 && project].filter(Boolean).join(' · ')])),
  };
}

/** Cabeçalho da folha no modelo da empresa. */
export function folhaHead(rows: XlsxRow[], range: { from: string; to: string } = { from: '', to: '' }): FolhaHead {
  const docs = docsOf(rows);
  const s = sheetInfo(rows, range);
  const one = docs.length === 1 ? docs[0] : undefined;
  return {
    // o número da folha só existe quando é uma folha só
    number: one && (one.no !== null || one.data.number.trim()) ? docNumber(one) : '1',
    date: s.period,
    centroCusto: joined(docs.map((d) => d.data.centroCusto)),
    empreitada: s.project,
    cliente: joined(docs.map((d) => d.data.cliente)),
    note: one ? statusNote(one) : s.note,
  };
}

/** Registo só em memória, com as medições escolhidas, para usar o mesmo desenho de página das folhas. */
export function virtualDoc(rows: XlsxRow[]): ProdDoc {
  const base = rows[0].doc;
  const ids = new Set(rows.map((r) => r.line.id));
  const photos = docsOf(rows).flatMap((d) => d.data.photos.filter((p) => p.lineId && ids.has(p.lineId)));
  return { ...base, kind: 'folha', events: [], data: { ...base.data, notes: '', lines: rows.map((r) => r.line), photos, folhas: [], equipa: [], meios: [], materiais: [], textos: {} } };
}
