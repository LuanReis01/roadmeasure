/** Lê da base local o histórico das medições e dos elementos de um relatório (só leitura). */
import { measureDb } from '../measure/db';
import { historyRows, type HistoryReportRow } from './reportHistory';
import type { Report } from './reportModel';

export async function loadReportHistory(rep: Report): Promise<HistoryReportRow[]> {
  const measures = new Map(rep.rows.map((r) => [r.id, { n: r.n, label: r.name }]));
  const elements = new Map((rep.extras.elements ?? []).map((e) => [e.id, { n: e.n, label: e.type }]));
  const [mh, eh] = await Promise.all([
    measures.size ? measureDb.history.where('measurementId').anyOf([...measures.keys()]).toArray() : [],
    elements.size ? measureDb.elementHistory.where('elementId').anyOf([...elements.keys()]).toArray() : [],
  ]);
  return historyRows(mh, eh, measures, elements);
}
