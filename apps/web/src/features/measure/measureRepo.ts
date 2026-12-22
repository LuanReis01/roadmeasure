/**
 * Operações sobre as medições locais. Cada escrita, numa só transação:
 *   1) grava a medição com `rev` + 1;
 *   2) acrescenta uma entrada ao histórico (quem, quando, o quê);
 *   3) coloca a medição na fila de envio (uma operação pendente por medição — idempotente).
 * Não existe eliminação física: "apagar" marca `deletedAt` e a medição pode ser reposta.
 */
import { CALC_VERSION } from '@roadmeasure/geo';
import { deviceId, userName } from '../pk/identity';
import { activeProjectId, assertWritable } from './projects';
import {
  measureDb,
  type HistoryAction,
  type MeasureHistoryEntry,
  type Measurement,
  type OutboxOp,
  type V2Fields,
} from './db';

export type NewMeasurement = Omit<Measurement, 'id' | 'createdAt' | 'updatedAt' | keyof V2Fields> & Partial<Pick<Measurement, 'breaks' | 'trackId' | 'projectId'>>;

/** Campos que não entram no histórico (técnicos). */
const TECH = new Set(['rev', 'updatedAt', 'updatedBy', 'deviceId', 'syncRev']);

const who = () => userName() || '—';

export function diffMeasurement(a: Measurement, b: Measurement): MeasureHistoryEntry['changes'] {
  const out: MeasureHistoryEntry['changes'] = {};
  for (const k of Object.keys(b) as (keyof Measurement)[]) {
    if (TECH.has(k)) continue;
    if (JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) out[k] = { from: a[k] ?? null, to: b[k] ?? null };
  }
  return out;
}

export function historyEntry(m: Measurement, action: HistoryAction, changes: MeasureHistoryEntry['changes'], reason?: string): MeasureHistoryEntry {
  return { id: crypto.randomUUID(), measurementId: m.id, at: m.updatedAt, user: who(), deviceId: deviceId(), action, rev: m.rev, changes, ...(reason ? { reason } : {}) };
}

/** Fila de envio: substitui uma operação pendente da mesma entidade (fica só a mais recente). */
export async function enqueue(entity: OutboxOp['entity'], entityId: string, rev: number): Promise<void> {
  await measureDb.transaction('rw', measureDb.outbox, async () => {
    await measureDb.outbox.where('entityId').equals(entityId).filter((o) => o.entity === entity).delete();
    await measureDb.outbox.add({ opId: crypto.randomUUID(), entity, entityId, op: 'upsert', rev, at: new Date().toISOString() });
  });
}

export async function pendingOps(): Promise<OutboxOp[]> {
  return measureDb.outbox.orderBy('seq').toArray();
}

export async function createMeasurement(input: NewMeasurement): Promise<Measurement> {
  const now = new Date().toISOString();
  const row: Measurement = {
    breaks: null,
    trackId: null,
    projectId: activeProjectId(),
    ...input,
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    rev: 1,
    deviceId: deviceId(),
    createdBy: who(),
    updatedBy: who(),
    deletedAt: null,
    calcVersion: CALC_VERSION,
  };
  await measureDb.transaction('rw', [measureDb.measurements, measureDb.history, measureDb.outbox, measureDb.projects], async () => {
    await assertWritable(row.projectId);
    await measureDb.measurements.add(row);
    await measureDb.history.add(historyEntry(row, 'criada', {}));
    await enqueue('measurement', row.id, row.rev);
  });
  return row;
}

async function write(id: string, patch: Partial<Measurement>, action: HistoryAction, reason?: string): Promise<Measurement | null> {
  return measureDb.transaction('rw', [measureDb.measurements, measureDb.history, measureDb.outbox, measureDb.projects], async () => {
    const cur = await measureDb.measurements.get(id);
    if (!cur) throw new Error('Medição inexistente.');
    await assertWritable(cur.projectId);
    const next: Measurement = { ...cur, ...patch, id, updatedAt: new Date().toISOString(), updatedBy: who(), deviceId: deviceId(), rev: cur.rev + 1, calcVersion: CALC_VERSION };
    const changes = diffMeasurement(cur, next);
    if (!Object.keys(changes).length) return cur;
    await measureDb.measurements.put(next);
    await measureDb.history.add(historyEntry(next, action, changes, reason));
    await enqueue('measurement', id, next.rev);
    return next;
  });
}

export function updateMeasurement(id: string, patch: Partial<Measurement>, reason?: string) {
  return write(id, patch, 'editada', reason);
}

/** Eliminação lógica (reversível). */
export function deleteMeasurement(id: string) {
  return write(id, { deletedAt: new Date().toISOString() }, 'apagada');
}

export function restoreMeasurement(id: string) {
  return write(id, { deletedAt: null }, 'reposta');
}

const BULK = () => [measureDb.measurements, measureDb.history, measureDb.outbox, measureDb.projects];

/**
 * Apaga de uma vez todas as medições de um projeto (eliminação lógica, como uma a uma: ficam em
 * "Apagadas" e podem ser repostas). Tudo ou nada. Devolve as que apagou, para poder desfazer.
 */
export async function deleteProjectMeasurements(projectId: string): Promise<string[]> {
  return measureDb.transaction('rw', BULK(), async () => {
    const ids = (await measureDb.measurements.where('projectId').equals(projectId).toArray()).filter((m) => !m.deletedAt).map((m) => m.id);
    return deleteMeasurements(ids);
  });
}
/** Apaga as medições indicadas; as que já não existem ou já estão apagadas não contam. */
export async function deleteMeasurements(ids: string[]): Promise<string[]> {
  return measureDb.transaction('rw', BULK(), async () => {
    const live = (await measureDb.measurements.bulkGet(ids)).filter((m) => !!m && !m.deletedAt).map((m) => m!.id);
    for (const id of live) await deleteMeasurement(id);
    return live;
  });
}

/** Repõe as medições indicadas (o "Desfazer" de deleteProjectMeasurements). */
export async function restoreMeasurements(ids: string[]): Promise<void> {
  await measureDb.transaction('rw', BULK(), async () => {
    for (const id of ids) await restoreMeasurement(id);
  });
}

export async function listMeasurements(opts: { deleted?: boolean; projectId?: string } = {}): Promise<Measurement[]> {
  const all = await measureDb.measurements.orderBy('updatedAt').reverse().toArray();
  return all.filter((m) => (opts.deleted ? m.deletedAt !== null : m.deletedAt === null) && (!opts.projectId || m.projectId === opts.projectId));
}

export async function measurementHistory(id: string): Promise<MeasureHistoryEntry[]> {
  return (await measureDb.history.where('measurementId').equals(id).toArray()).sort((a, b) => a.at.localeCompare(b.at) || a.rev - b.rev);
}

// —— cópia de segurança ——
export { exportBackup, importBackup } from '../backup/backup';
