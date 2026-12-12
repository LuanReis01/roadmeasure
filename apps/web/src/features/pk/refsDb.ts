/**
 * Base de dados própria de referências de PK observadas (IndexedDB, base "roadmeasure-pk", v2).
 * Partilhada por todos os projetos e levantamentos. Não há função de apagar: uma referência errada
 * é corrigida (com histórico) ou rejeitada (deixa de entrar no cálculo, mas fica guardada).
 */
import type { RefStatus } from '@roadmeasure/geo';
import { pkDb } from './db';
import { deviceId, userName } from './identity';
import {
  EDITABLE,
  SYNC_FORMAT,
  SYNC_VERSION,
  diff,
  mergePackage,
  validateInput,
  withoutSync,
  type HistoryAction,
  type MergeResult,
  type PkReference,
  type RefHistoryEntry,
  type SyncPackage,
} from './refsModel';

export type NewReference = Omit<PkReference, 'id' | 'createdAt' | 'updatedAt' | 'rev' | 'deviceId' | 'conflict' | 'status'> & { status?: RefStatus };

/**
 * Hora do registo, sempre crescente neste dispositivo: duas ações no mesmo milissegundo
 * (ex.: validar e logo rejeitar) ficariam com a mesma hora e o histórico, ordenado por hora,
 * podia mostrá-las pela ordem errada. A segunda recebe +1 ms.
 */
let lastAt = 0;
export function historyTimestamp(now = Date.now()): string {
  lastAt = Math.max(now, lastAt + 1);
  return new Date(lastAt).toISOString();
}

function entry(refId: string, action: HistoryAction, changes: RefHistoryEntry['changes'], reason: string, user = userName()): RefHistoryEntry {
  return { id: crypto.randomUUID(), refId, at: historyTimestamp(), user: user || '—', deviceId: deviceId(), action, changes, reason };
}

export async function createReference(input: NewReference): Promise<PkReference> {
  const errors = validateInput(input);
  if (errors.length) throw new Error(errors.join(' '));
  const now = new Date().toISOString();
  const ref: PkReference = { ...input, status: input.status ?? 'por-validar', id: crypto.randomUUID(), createdAt: now, updatedAt: now, rev: 1, deviceId: deviceId(), conflict: null };
  await pkDb.transaction('rw', pkDb.refs, pkDb.refHistory, async () => {
    await pkDb.refs.add(ref);
    await pkDb.refHistory.add(entry(ref.id, input.coordSource === 'importada' ? 'importada' : 'criada', {}, '', input.user));
  });
  return ref;
}

/** Corrige campos de uma referência. O motivo é obrigatório e fica no histórico. */
export async function updateReference(id: string, patch: Partial<Pick<PkReference, (typeof EDITABLE)[number]>>, reason: string): Promise<PkReference> {
  if (!reason.trim()) throw new Error('Indique o motivo da correção.');
  return pkDb.transaction('rw', pkDb.refs, pkDb.refHistory, async () => {
    const cur = await pkDb.refs.get(id);
    if (!cur) throw new Error('Referência inexistente.');
    const next: PkReference = { ...cur, ...patch, updatedAt: new Date().toISOString(), rev: cur.rev + 1 };
    const errors = validateInput({ ...next, user: next.user || userName() });
    if (errors.length) throw new Error(errors.join(' '));
    const changes = diff(cur, next);
    if (!Object.keys(changes).length) return cur;
    await pkDb.refs.put(next);
    await pkDb.refHistory.add(entry(id, 'editada', changes, reason));
    return next;
  });
}

export async function setReferenceStatus(id: string, status: RefStatus, reason: string): Promise<void> {
  if (status === 'rejeitada' && !reason.trim()) throw new Error('Indique o motivo da rejeição.');
  await pkDb.transaction('rw', pkDb.refs, pkDb.refHistory, async () => {
    const cur = await pkDb.refs.get(id);
    if (!cur || cur.status === status) return;
    await pkDb.refs.put({ ...cur, status, updatedAt: new Date().toISOString(), rev: cur.rev + 1 });
    const action: HistoryAction = status === 'validada' ? 'validada' : status === 'rejeitada' ? 'rejeitada' : 'reposta';
    await pkDb.refHistory.add(entry(id, action, { status: { from: cur.status, to: status } }, reason));
  });
}

/** Resolve um conflito de sincronização: manter a versão local ou adotar a recebida. */
export async function resolveConflict(id: string, keep: 'local' | 'recebida'): Promise<void> {
  await pkDb.transaction('rw', pkDb.refs, pkDb.refHistory, async () => {
    const cur = await pkDb.refs.get(id);
    if (!cur?.conflict) return;
    const chosen = keep === 'local' ? cur : cur.conflict;
    let next: PkReference = { ...chosen, conflict: null, rev: Math.max(cur.rev, cur.conflict.rev) + 1, updatedAt: new Date().toISOString() };
    const serverRev = cur.conflictServerRev ?? null;
    if (serverRev !== null) {
      // conflito com a base central: a decisão parte da revisão do servidor; a classificação e a
      // fonte são sempre as do servidor (só um validador as altera)
      const srv = cur.conflict;
      next = {
        ...next,
        syncRev: serverRev,
        conflictServerRev: null,
        syncError: null,
        classification: srv.classification,
        sourceEntity: srv.sourceEntity,
        sourceReference: srv.sourceReference,
        // "recebida" = igual ao servidor: nada a enviar; "local" = volta a ser enviada
        syncLocalRev: keep === 'recebida' ? next.rev : (cur.syncLocalRev ?? null),
      };
    }
    await pkDb.refs.put(next);
    await pkDb.refHistory.add(entry(id, 'conflito-resolvido', diff(cur, next), keep === 'local' ? 'Mantida a versão local' : 'Adotada a versão recebida'));
  });
}

export const listReferences = () => pkDb.refs.toArray();
export const referenceHistory = (refId: string) => pkDb.refHistory.where('refId').equals(refId).sortBy('at');

export async function exportPackage(): Promise<SyncPackage> {
  const [refs, history] = await Promise.all([pkDb.refs.toArray(), pkDb.refHistory.toArray()]);
  return { format: SYNC_FORMAT, version: SYNC_VERSION, exportedAt: new Date().toISOString(), deviceId: deviceId(), user: userName(), refs: refs.map(withoutSync), history };
}

export async function importPackage(pkg: SyncPackage): Promise<MergeResult> {
  return pkDb.transaction('rw', pkDb.refs, pkDb.refHistory, async () => {
    const [refs, history] = await Promise.all([pkDb.refs.toArray(), pkDb.refHistory.toArray()]);
    const res = mergePackage(refs, history, pkg, { user: userName() || '—', deviceId: deviceId() });
    await pkDb.refs.bulkPut(res.put);
    await pkDb.refHistory.bulkPut(res.history);
    return res;
  });
}
