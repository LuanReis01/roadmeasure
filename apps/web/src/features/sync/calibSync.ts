/**
 * Sincronização do histórico das calibrações de PK (migração 0013).
 *
 * O efeito de uma confirmação chega aos outros aparelhos pela própria referência (refSync.ts); aqui só
 * viaja o registo do que mudou. É um diário: cada registo é acrescentado uma vez e nunca é alterado.
 * Sem a migração 0013 na base central, os registos ficam por enviar e nada falha.
 */
import { scoped } from '../../store/account';
import { pkDb } from '../pk/db';
import { KIND_LABEL, OUTCOME_LABEL, type CalibrationRecord } from '../pk/calibrations';
import { hasLocalChanges } from './refSync';
import { RemoteError, type Remote } from './remote';

const BATCH = 100;
const cursorKey = (userId: string) => scoped(`roadmeasure.sync.calib.${userId}`);

export interface CalibReport {
  sent: number;
  received: number;
  /** A base central ainda não tem a migração 0013. */
  unavailable: boolean;
}

/** A função não existe no servidor (PostgREST: 404, PGRST202). */
const isMissing = (e: unknown) => e instanceof RemoteError && (e.status === 404 || e.code === 'PGRST202');

/** Por enviar: só depois de o servidor ter a referência tal como está aqui. */
export async function pendingCalibrations(): Promise<CalibrationRecord[]> {
  const unsent = await pkDb.calibrations.filter((c) => !c.syncedAt && !c.syncError).sortBy('at');
  const refs = await pkDb.refs.bulkGet(unsent.map((c) => c.refId));
  return unsent.filter((_, i) => {
    const r = refs[i];
    return !!r && r.syncRev != null && !hasLocalChanges(r) && !r.conflict;
  });
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Registo recebido → registo local; null se não tiver o mínimo para ser mostrado. */
export function calibFromServer(d: Record<string, unknown>, now: string): CalibrationRecord | null {
  const [lon, lat, pk] = [num(d.lon), num(d.lat), num(d.pkConfirmed)];
  if (!str(d.id) || !str(d.refId) || lon === null || lat === null || pk === null || !(str(d.kind) in KIND_LABEL) || !(str(d.result) in OUTCOME_LABEL)) return null;
  const s = d.segment as { pkFrom?: unknown; pkTo?: unknown; length?: unknown } | null;
  const [a, b, l] = [num(s?.pkFrom), num(s?.pkTo), num(s?.length)];
  return {
    id: str(d.id),
    at: str(d.at),
    kind: d.kind as CalibrationRecord['kind'],
    refId: str(d.refId),
    road: str(d.road),
    pkBefore: num(d.pkBefore),
    source: str(d.source),
    diff: num(d.diff),
    scope: (['local', 'segmento', 'eixo'].includes(str(d.scope)) ? d.scope : null) as CalibrationRecord['scope'],
    segment: a !== null && b !== null && l !== null ? { pkFrom: a, pkTo: b, length: l } : null,
    refsUsed: Array.isArray(d.refsUsed) ? d.refsUsed.map(String) : [],
    method: str(d.method),
    message: str(d.message),
    pkConfirmed: pk,
    pkAfter: num(d.pkAfter),
    lon,
    lat,
    accuracy: num(d.accuracy),
    direction: d.direction === 'crescente' || d.direction === 'decrescente' ? d.direction : null,
    result: d.result as CalibrationRecord['result'],
    confidence: (['alta', 'média', 'baixa'].includes(str(d.confidence)) ? d.confidence : null) as CalibrationRecord['confidence'],
    reason: str(d.reason),
    user: str(d.user),
    deviceId: str(d.deviceId),
    syncedAt: now,
  };
}

export async function syncCalibrations(remote: Remote, userId: string, rep: CalibReport) {
  const api = remote.calibrations;
  if (!api) return;
  try {
    const ready = await pendingCalibrations();
    // toda a equipa lê o histórico: o nome de um conjunto importado (pode ser reservado) não sai do aparelho
    const own = new Set((await pkDb.datasets.toArray()).map((d) => d.name));
    for (let i = 0; i < ready.length; i += BATCH) {
      const chunk = ready.slice(i, i + BATCH);
      const res = await api.push(chunk.map(({ syncError: _e, ...c }) => (own.has(c.source) ? { ...c, source: 'Conjunto importado' } : c)));
      const now = new Date().toISOString();
      for (const r of res) {
        if (!chunk.some((c) => c.id === r.id)) continue;
        if (r.status === 'aplicada') {
          await pkDb.calibrations.update(r.id, { syncedAt: now });
          rep.sent++;
        } else await pkDb.calibrations.update(r.id, { syncError: r.error ?? 'Recusado pelo servidor.' });
      }
    }
    for (;;) {
      const since = Number(localStorage.getItem(cursorKey(userId)) ?? 0);
      const { cursor, items } = await api.pull(since);
      const now = new Date().toISOString();
      for (const d of items) {
        const rec = calibFromServer(d, now);
        // os deste aparelho voltam na receção: já cá estão
        if (!rec || (await pkDb.calibrations.get(rec.id))) continue;
        await pkDb.calibrations.add(rec);
        rep.received++;
      }
      localStorage.setItem(cursorKey(userId), String(cursor));
      if (!items.length || cursor <= since) break;
    }
  } catch (e) {
    if (!isMissing(e)) throw e;
    rep.unavailable = true;
  }
}
