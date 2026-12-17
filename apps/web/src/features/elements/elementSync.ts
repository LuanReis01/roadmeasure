/**
 * Elementos (E9) ↔ base central (rm.elements, migração 0009). As regras são as das medições:
 * só fica "enviado" depois da confirmação do servidor; uma alteração recebida nunca sobrepõe
 * alterações locais por enviar (o envio deteta o conflito e o utilizador decide).
 */
import type { LonLat } from '@roadmeasure/geo';
import { measureDb, type ElementRow, type LocalProject } from '../measure/db';
import { diffElement, elementHistoryEntry } from './elementRepo';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Elemento local → dados para rm.apply_op. Levantamentos ligados que ainda não existem no servidor ficam
 * de fora; os que não estão neste aparelho (ligados por um colega, já com o id do servidor) mantêm-se.
 */
export function elementToServer(e: ElementRow, remoteProjectId: string, projects: Map<string, LocalProject>): Record<string, unknown> {
  const surveys = e.surveys.map((s) => (projects.has(s) ? (projects.get(s)!.remoteId ?? null) : UUID.test(s) ? s : null)).filter((s): s is string => !!s);
  return {
    projectId: remoteProjectId,
    category: e.category,
    type: e.type,
    geomKind: e.geomKind,
    coords: e.coords,
    road: e.road,
    sentido: e.sentido,
    pk: e.pk,
    pkEnd: e.pkEnd,
    pkSource: e.pkSource,
    pkQuality: e.pkQuality,
    state: e.state,
    notes: e.notes,
    accuracy: e.accuracy,
    origin: e.origin,
    surveys,
    createdBy: e.createdBy,
    updatedBy: e.updatedBy,
    deviceId: e.deviceId,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    archivedAt: e.archivedAt,
  };
}

const num = (v: unknown) => (v == null || v === '' ? null : Number(v));

/** Dados do servidor → elemento local (`localOf` converte os ids de projeto do servidor em ids locais). */
export function elementFromServer(d: Record<string, unknown>, rev: number, localOf: (remoteId: string) => string, base?: ElementRow): ElementRow {
  return {
    id: String(d.id),
    projectId: localOf(String(d.projectId)),
    category: String(d.category ?? ''),
    type: String(d.type ?? ''),
    geomKind: d.geomKind === 'linha' ? 'linha' : 'ponto',
    coords: (d.coords as LonLat[]) ?? [],
    road: String(d.road ?? ''),
    sentido: (d.sentido as ElementRow['sentido']) ?? null,
    pk: num(d.pk),
    pkEnd: num(d.pkEnd),
    pkSource: (d.pkSource as ElementRow['pkSource']) ?? null,
    pkQuality: (d.pkQuality as string) ?? null,
    state: (d.state as ElementRow['state']) ?? 'a-verificar',
    notes: String(d.notes ?? ''),
    accuracy: num(d.accuracy),
    origin: d.origin === 'gps' ? 'gps' : 'mapa',
    surveys: ((d.surveys as string[]) ?? []).map(localOf),
    createdAt: String(d.createdAt ?? base?.createdAt ?? new Date().toISOString()),
    updatedAt: String(d.updatedAt ?? new Date().toISOString()),
    createdBy: String(d.createdBy || base?.createdBy || '—'),
    updatedBy: String(d.updatedBy || base?.updatedBy || '—'),
    deviceId: String(d.deviceId ?? ''),
    rev: Math.max(base?.rev ?? 0, rev),
    syncRev: rev,
    archivedAt: (d.archivedAt as string | null) ?? null,
  };
}

/** Aplica um elemento recebido. Devolve true se mudou alguma coisa. */
export async function applyElementChange(id: string, rev: number, d: Record<string, unknown>, localOf: (remoteId: string) => string): Promise<boolean> {
  return measureDb.transaction('rw', measureDb.elements, measureDb.elementHistory, measureDb.outbox, async () => {
    const cur = await measureDb.elements.get(id);
    if (!cur) {
      const e = elementFromServer(d, rev, localOf);
      await measureDb.elements.add(e);
      await measureDb.elementHistory.add(elementHistoryEntry(e, 'recebido', {}, 'Recebido da base central'));
      return true;
    }
    if ((cur.syncRev ?? 0) >= rev) return false; // já conhecido (inclui as próprias alterações)
    if (await measureDb.outbox.where('entityId').equals(id).first()) return false; // alterações locais por enviar
    const next = elementFromServer(d, rev, localOf, cur);
    await measureDb.elements.put(next);
    await measureDb.elementHistory.add(elementHistoryEntry(next, 'recebido', diffElement(cur, next), 'Alteração recebida da base central'));
    return true;
  });
}

/** Conflito: mantém a versão local (volta a enviar a partir da revisão do servidor). */
export async function keepMineElement(id: string, serverRev: number, server: Record<string, unknown>, localOf: (r: string) => string): Promise<number | null> {
  const e = await measureDb.elements.get(id);
  if (!e) return null;
  const srv = elementFromServer(server, serverRev, localOf, e);
  const next: ElementRow = { ...e, rev: e.rev + 1, syncRev: serverRev, updatedAt: new Date().toISOString() };
  await measureDb.elements.put(next);
  await measureDb.elementHistory.add(elementHistoryEntry(next, 'conflito', diffElement(srv, next), `Conflito resolvido: mantida a versão deste dispositivo (a do servidor, rev ${serverRev}, fica registada aqui)`));
  return next.rev;
}

/** Conflito: aceita a versão do servidor (a local fica no histórico). */
export async function useServerElement(id: string, serverRev: number, server: Record<string, unknown>, localOf: (r: string) => string) {
  const e = await measureDb.elements.get(id);
  if (!e) return;
  const next = elementFromServer(server, serverRev, localOf, e);
  await measureDb.elements.put(next);
  await measureDb.elementHistory.add(elementHistoryEntry(next, 'conflito', diffElement(e, next), `Conflito resolvido: aceite a versão do servidor (rev ${serverRev}); a versão local fica registada aqui`));
}
