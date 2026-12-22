/**
 * "Apagar todas" as medições avulsas (as do "Projeto local", fora de qualquer projeto). Cada lista apaga
 * o que mostra e o seu par: a do mapa tira também as marcações da folha; a de Pinturas tira também as
 * linhas e áreas do mapa. Tudo se pode desfazer; folhas submetidas ou aprovadas nunca mudam.
 */
import { LOCAL_PROJECT_ID, measureDb } from '../measure/db';
import { deleteMeasurements, restoreMeasurements } from '../measure/measureRepo';
import { linksByMeasurement, lockReason } from './docRepo';
import { giveBack, remember, take, type Taken } from './sheetFollow';
import type { ProdLine } from './model';
import type { ProdDoc } from './types';

export interface Cleared {
  /** medidas apagadas do mapa */
  measurementIds: string[];
  /** medições retiradas das folhas */
  lines: Taken[];
}

/** Medições de Pinturas que "Apagar todas" pode apagar: avulsas e em folhas ainda por submeter. */
export const looseLines = (rows: { doc: ProdDoc; line: ProdLine }[]) => rows.filter(({ doc }) => doc.projectId === LOCAL_PROJECT_ID && !lockReason(doc));

/** Apaga estas medições de Pinturas e os seus desenhos no mapa. Tudo ou nada. */
export async function clearLines(rows: { doc: ProdDoc; line: ProdLine }[]): Promise<Cleared> {
  const mine = looseLines(rows).map(({ doc, line }) => ({ docId: doc.id, line }));
  const done = await measureDb.transaction('rw', [measureDb.measurements, measureDb.history, measureDb.outbox, measureDb.projects, measureDb.prodDocs, measureDb.prodLog], async () => {
    const lines = await take(mine);
    // uma medida que ainda esteja noutra medição (folha submetida, ou fora do filtro) continua no mapa
    const links = linksByMeasurement(await measureDb.prodDocs.toArray());
    const ids = [...new Set(mine.flatMap((l) => l.line.measurementId ?? []))].filter((id) => !links.has(id));
    return { lines, measurementIds: await deleteMeasurements(ids) };
  });
  remember(done.lines);
  return done;
}

/** "Desfazer" de `clearLines`. */
export async function undoClear(c: Cleared): Promise<void> {
  await measureDb.transaction('rw', [measureDb.measurements, measureDb.history, measureDb.outbox, measureDb.projects, measureDb.prodDocs, measureDb.prodLog], async () => {
    await restoreMeasurements(c.measurementIds);
    await giveBack(c.lines);
  });
}
