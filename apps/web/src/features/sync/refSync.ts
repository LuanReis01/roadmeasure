/**
 * Sincronização das referências de PK observadas com a base central (partilhadas pela equipa).
 *
 * Sem fila separada: uma referência tem alterações por enviar quando `rev` ≠ `syncLocalRev`
 * (a revisão local confirmada pelo servidor). Assim a marca fica na mesma escrita que a alteração.
 *
 * Regras:
 *  - só deixa de estar "por enviar" depois de o servidor confirmar ("aplicada");
 *  - conflito com o servidor: nada é sobreposto; a versão do servidor fica em `conflict` e o
 *    utilizador decide no detalhe da referência (resolveConflict). Se o conteúdo for igual, não há
 *    conflito real e a referência fica simplesmente associada à revisão do servidor;
 *  - recusada (ex.: validar uma referência de outro utilizador sem ser validador): fica com o motivo;
 *  - referências criadas neste dispositivo ANTES da primeira entrada nesta conta (ex.: testes) só
 *    são enviadas depois de o utilizador o pedir (`allowOldRefs`): a base é partilhada pela equipa;
 *  - a classificação "oficial" e a fonte só vêm do servidor (definidas por um validador).
 */
import { scoped } from '../../store/account';
import { pkDb } from '../pk/db';
import { deviceId, userName } from '../pk/identity';
import { diff, sameContent, type PkReference, type RefHistoryEntry } from '../pk/refsModel';
import type { OpResult, PullResult, Remote, ServerOp } from './remote';

const BATCH = 50;
const sinceKey = (userId: string) => scoped(`roadmeasure.sync.refsSince.${userId}`);
const oldOkKey = (userId: string) => scoped(`roadmeasure.sync.refsOldOk.${userId}`);

/** Marca o início da sincronização de referências para esta conta neste dispositivo (1.ª vez). */
export function refsCutoff(userId: string): string {
  let at = localStorage.getItem(sinceKey(userId));
  if (!at) {
    at = new Date().toISOString();
    localStorage.setItem(sinceKey(userId), at);
  }
  return at;
}

export const oldRefsAllowed = (userId: string) => localStorage.getItem(oldOkKey(userId)) === '1';
export const allowOldRefs = (userId: string) => localStorage.setItem(oldOkKey(userId), '1');

/** Referência antiga deste dispositivo, nunca enviada, que precisa de autorização para sair. */
export const isOldUnsent = (r: PkReference, cutoff: string) => r.syncRev == null && r.createdAt < cutoff;

export const hasLocalChanges = (r: PkReference) => (r.syncLocalRev ?? null) !== r.rev;

export function refToServer(r: PkReference): Record<string, unknown> {
  return {
    road: r.road,
    pk: r.pk,
    lon: r.lon,
    lat: r.lat,
    accuracy: r.accuracy,
    direction: r.direction,
    heading: r.heading,
    coordSource: r.coordSource,
    observedIn: r.observedIn,
    classification: r.classification ?? 'observado',
    sourceEntity: r.sourceEntity ?? null,
    sourceReference: r.sourceReference ?? null,
    user: r.user,
    notes: r.notes,
    status: r.status,
    observedAt: r.observedAt,
    deviceId: r.deviceId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: null,
  };
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Referência do servidor (rm.entity_json) → registo local. */
export function refFromServer(d: Record<string, unknown>, base?: PkReference): PkReference {
  const rev = (base?.rev ?? 0) + 1;
  return {
    id: String(d.id),
    road: String(d.road),
    pk: Number(d.pk),
    lon: Number(d.lon),
    lat: Number(d.lat),
    accuracy: num(d.accuracy),
    direction: (d.direction as PkReference['direction']) ?? null,
    heading: num(d.heading),
    coordSource: d.coordSource as PkReference['coordSource'],
    observedIn: d.observedIn as PkReference['observedIn'],
    user: String(d.user ?? ''),
    notes: String(d.notes ?? ''),
    status: d.status as PkReference['status'],
    observedAt: new Date(String(d.observedAt)).toISOString(),
    createdAt: new Date(String(d.createdAt)).toISOString(),
    updatedAt: new Date(String(d.updatedAt)).toISOString(),
    rev,
    deviceId: String(d.deviceId ?? ''),
    conflict: null,
    syncRev: Number(d.rev),
    syncLocalRev: rev,
    conflictServerRev: null,
    syncError: null,
    classification: (d.classification as PkReference['classification']) ?? 'observado',
    sourceEntity: (d.sourceEntity as string) ?? null,
    sourceReference: (d.sourceReference as string) ?? null,
  };
}

function hist(refId: string, action: RefHistoryEntry['action'], changes: RefHistoryEntry['changes'], reason: string): RefHistoryEntry {
  return { id: crypto.randomUUID(), refId, at: new Date().toISOString(), user: userName() || '—', deviceId: deviceId(), action, changes, reason };
}

export interface RefReport {
  sent: number;
  applied: number;
  conflicts: number;
  refused: number;
  received: number;
  /** referências antigas à espera de autorização para enviar */
  waiting: number;
}

/** Referências por enviar (exclui as em conflito e as antigas ainda não autorizadas). */
export async function pendingRefs(userId: string): Promise<{ ready: PkReference[]; waiting: PkReference[] }> {
  const cutoff = refsCutoff(userId);
  const allowed = oldRefsAllowed(userId);
  const all = (await pkDb.refs.toArray()).filter((r) => hasLocalChanges(r) && !r.conflict);
  const waiting = allowed ? [] : all.filter((r) => isOldUnsent(r, cutoff));
  // recusada: só volta a ser enviada depois de uma nova alteração (ou de "tentar de novo")
  const ready = all.filter((r) => !waiting.includes(r) && !(r.syncError && r.syncError.rev === r.rev));
  return { ready, waiting };
}

async function applyResult(sent: PkReference, r: OpResult, rep: RefReport) {
  await pkDb.transaction('rw', pkDb.refs, pkDb.refHistory, async () => {
    const cur = await pkDb.refs.get(sent.id);
    if (!cur) return;
    const now = new Date().toISOString();
    if (r.status === 'aplicada') {
      rep.applied++;
      // se entretanto houve outra alteração local, continua por enviar (a partir desta revisão)
      await pkDb.refs.update(cur.id, { syncRev: r.rev ?? null, syncLocalRev: cur.rev === sent.rev ? sent.rev : (cur.syncLocalRev ?? null), syncError: null });
    } else if (r.status === 'conflito') {
      const srv = refFromServer(r.server ?? {}, cur);
      if (sameContent(cur, srv)) {
        // mesmo conteúdo (ex.: recebida também por pacote): associa à revisão do servidor
        await pkDb.refs.update(cur.id, { syncRev: r.rev ?? null, syncLocalRev: cur.rev, syncError: null, classification: srv.classification, sourceEntity: srv.sourceEntity, sourceReference: srv.sourceReference });
        rep.applied++;
        return;
      }
      rep.conflicts++;
      await pkDb.refs.update(cur.id, { conflict: { ...srv, rev: cur.rev }, conflictServerRev: r.rev ?? null, syncError: null });
      await pkDb.refHistory.add(hist(cur.id, 'conflito', diff(cur, srv), 'Alterada na base central por outra pessoa — a aguardar decisão'));
    } else {
      rep.refused++;
      await pkDb.refs.update(cur.id, { syncError: { code: r.code ?? '', message: r.error ?? 'Recusada pelo servidor.', at: now, rev: sent.rev } });
    }
  });
}

/** Envia as referências com alterações locais. */
export async function pushRefs(remote: Remote, userId: string, rep: RefReport) {
  const { ready, waiting } = await pendingRefs(userId);
  rep.waiting = waiting.length;
  for (let i = 0; i < ready.length; i += BATCH) {
    const chunk = ready.slice(i, i + BATCH);
    const ops: ServerOp[] = chunk.map((r) => ({ op_id: crypto.randomUUID(), entity: 'pk_ref', id: r.id, base_rev: r.syncRev ?? null, data: refToServer(r) }));
    const results = await remote.push(ops);
    rep.sent += chunk.length;
    for (let k = 0; k < chunk.length; k++) {
      const res = results.find((x) => x.op_id === ops[k].op_id);
      if (res) await applyResult(chunk[k], res, rep);
    }
  }
}

/** Aplica as referências recebidas (nunca sobrepõe alterações locais por enviar). */
export async function applyRefChanges(changes: PullResult['changes'], rep: RefReport) {
  for (const ch of changes) {
    if (ch.entity !== 'pk_ref') continue;
    await pkDb.transaction('rw', pkDb.refs, pkDb.refHistory, async () => {
      const cur = await pkDb.refs.get(ch.id);
      if (!cur) {
        const r = refFromServer(ch.data);
        await pkDb.refs.add(r);
        await pkDb.refHistory.add(hist(r.id, 'recebida', {}, `Recebida da base central (registada por ${r.user || 'outro utilizador'})`));
        rep.received++;
        return;
      }
      if ((cur.syncRev ?? 0) >= ch.rev) return; // já conhecida
      if (hasLocalChanges(cur) || cur.conflict) return; // o envio deteta o conflito; nada é sobreposto
      const next = refFromServer(ch.data, cur);
      await pkDb.refs.put(next);
      await pkDb.refHistory.add(hist(cur.id, 'recebida', diff(cur, next), 'Alteração recebida da base central'));
      rep.received++;
    });
  }
}

/** Retira o motivo de recusa para voltar a tentar (ex.: depois de corrigir). */
export async function retryRef(id: string) {
  await pkDb.refs.update(id, { syncError: null });
}

export async function refCounts(userId: string) {
  const all = await pkDb.refs.toArray();
  const { ready, waiting } = await pendingRefs(userId);
  return {
    pending: ready.length,
    waiting: waiting.length,
    conflicts: all.filter((r) => r.conflict && r.conflictServerRev != null).length,
    refused: all.filter((r) => r.syncError && r.syncError.rev === r.rev).length,
  };
}
