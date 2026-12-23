/**
 * Sincronização dos documentos do projeto (migração 0022). As mesmas regras das folhas: nada se sobrepõe
 * sem decisão, repetir um envio não duplica, e sem a migração tudo continua no aparelho.
 * A base central só entrega a quem pode ver os preços; quem deixa de poder deixa de os ter no aparelho.
 */
import { measureDb } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { fromBase64, toBase64 } from '../producao/catalogRepo';
import { isMissing, isRefusal } from '../producao/prodSync';
import { isConnectionError } from '../sync/http';
import { RemoteError, type Remote } from '../sync/remote';
import { docFromServer, docId, fileId } from './docsRepo';
import type { DocumentsApi, ProjDoc, ProjFile, ServerProjDoc } from './types';

export interface DocsReport {
  sent: number;
  received: number;
  conflicts: number;
  refused: number;
  /** a base central ainda não tem a migração 0022 */
  unavailable: boolean;
}
export const emptyDocsReport = (): DocsReport => ({ sent: 0, received: 0, conflicts: 0, refused: 0, unavailable: false });

const UNAVAILABLE_KEY = 'roadmeasure.documentos.sem0022';
export const isDocsUnavailable = () => localStorage.getItem(UNAVAILABLE_KEY) === '1';

/** Aplica a versão do servidor, exceto se houver aqui alterações por enviar. */
export async function applyServerProjDoc(s: ServerProjDoc, localProject: string): Promise<'aplicado' | 'conflito' | 'igual'> {
  return measureDb.transaction('rw', measureDb.projDocs, async () => {
    const id = docId(localProject, s.key);
    const cur = await measureDb.projDocs.get(id);
    // mudou o cargo: a mesma revisão, agora com ou sem preços
    const same = !cur || (cur.prices === false) === (s.prices === false);
    if (cur && same && cur.syncRev !== null && (cur.syncRev > s.rev || (cur.syncRev === s.rev && !cur.conflict))) return 'igual';
    if (cur?.opId) {
      // a nossa operação chegou lá, a resposta é que não: continua-se a partir dela
      if (cur.sent.includes(s.op)) {
        await measureDb.projDocs.update(id, { syncRev: s.rev, conflict: null, ...(cur.opId === s.op ? { opId: null, sent: [] } : {}) });
        return 'aplicado';
      }
      // já não vê os preços: o que tinha por enviar fica aqui (o servidor recusa-o e diz porquê)
      if (s.prices === false) return 'igual';
      if (cur.conflict?.rev === s.rev) return 'igual';
      await measureDb.projDocs.update(id, { conflict: s });
      return 'conflito';
    }
    await measureDb.projDocs.put(docFromServer(s, localProject));
    return 'aplicado';
  });
}

async function push(api: DocumentsApi, d: ProjDoc, project: string, rep: DocsReport) {
  const file = await measureDb.projFiles.get(fileId(d.projectId, d.data.file.hash));
  // o original vai antes: quem receber a lista tem de o poder abrir
  if (file && !file.uploaded && !d.deletedAt) {
    await api.filePut(project, { hash: file.hash, name: file.name, mime: file.mime, size: file.size, data: toBase64(file.bytes) });
    await measureDb.projFiles.update(file.id, { uploaded: true });
  }
  const op = d.opId!;
  const sent = [...d.sent.filter((x) => x !== op), op].slice(-20);
  await measureDb.projDocs.update(d.id, { sent });
  const body = { projectId: project, key: d.key, kind: d.kind, data: d.data, deletedAt: d.deletedAt };
  let r = await api.save(body, d.syncRev, op);
  if (r.status === 'conflito' && sent.includes(r.doc.op)) r = await api.save(body, r.doc.rev, op);
  if (r.status === 'conflito') {
    await measureDb.projDocs.update(d.id, { conflict: r.doc });
    rep.conflicts++;
    return;
  }
  rep.sent++;
  await measureDb.transaction('rw', measureDb.projDocs, async () => {
    const cur = await measureDb.projDocs.get(d.id);
    // se foi alterado enquanto se enviava, continua por enviar
    await measureDb.projDocs.update(d.id, { syncRev: r.doc.rev, syncError: null, ...(cur?.opId === op ? { opId: null, sent: [], updatedAt: r.doc.updatedAt, updatedBy: r.doc.updatedBy, createdAt: r.doc.createdAt, createdBy: r.doc.createdBy } : {}) });
  });
}

export async function syncDocuments(remote: Remote, rep: DocsReport, remoteIdOf: (localId: string) => Promise<string>) {
  const api = remote.documents;
  if (!api) return;
  let failed: unknown = null;
  try {
    const projects = new Map((await measureDb.projects.toArray()).map((p) => [p.id, p]));
    for (const d of await measureDb.projDocs.toArray()) {
      const p = projects.get(d.projectId);
      if (!d.opId || d.conflict || !p || readOnlyReason(p)) continue;
      try {
        await push(api, d, await remoteIdOf(d.projectId), rep);
      } catch (e) {
        if (isMissing(e) || isConnectionError(e) || (e instanceof RemoteError && e.status === 401)) throw e;
        if (isRefusal(e)) {
          rep.refused++;
          await measureDb.projDocs.update(d.id, { syncError: e.message });
        } else failed ??= e;
      }
    }

    // —— receção ——
    const linked = (await measureDb.projects.toArray()).filter((p) => p.remoteId);
    const local = new Map(linked.map((p) => [p.remoteId!, p.id]));
    const have: Record<string, number> = {};
    for (const d of await measureDb.projDocs.toArray()) {
      const remoteId = linked.find((p) => p.id === d.projectId)?.remoteId;
      if (remoteId && d.syncRev !== null) have[`${remoteId}|${d.key}`] = d.prices === false ? -d.syncRev : d.syncRev;
    }
    const r = await api.pull(have);
    for (const s of r.docs) {
      const id = local.get(s.projectId);
      if (!id) continue;
      const got = await applyServerProjDoc(s, id);
      if (got === 'aplicado') rep.received++;
      else if (got === 'conflito') rep.conflicts++;
    }
    const allowed = new Set(r.projects);
    const readers = new Set(r.readers ?? []);
    for (const p of linked) if (!allowed.has(p.remoteId!)) await (readers.has(p.remoteId!) ? forgetPrices(p.id) : forget(p.id));
    localStorage.removeItem(UNAVAILABLE_KEY);
    if (failed) throw failed;
  } catch (e) {
    if (!isMissing(e)) throw e;
    rep.unavailable = true;
    localStorage.setItem(UNAVAILABLE_KEY, '1');
  }
}

/** Já não pode ver os preços deste projeto: saem deste aparelho. O que estava por enviar fica (não chegou a mais lado nenhum). */
async function forget(projectId: string) {
  await measureDb.transaction('rw', [measureDb.projDocs, measureDb.projFiles, measureDb.projDocLog], async () => {
    const docs = await measureDb.projDocs.where('projectId').equals(projectId).toArray();
    if (docs.some((d) => d.opId)) return;
    for (const d of docs) await measureDb.projDocLog.where('docId').equals(d.id).delete();
    await measureDb.projDocs.where('projectId').equals(projectId).delete();
    await measureDb.projFiles.where('projectId').equals(projectId).filter((f) => f.uploaded).delete();
  });
}

/** Só vê quantidades: o ficheiro original e as versões antigas da lista, que têm preços, saem deste aparelho. */
async function forgetPrices(projectId: string) {
  await measureDb.transaction('rw', [measureDb.projDocs, measureDb.projFiles, measureDb.projDocLog], async () => {
    const docs = await measureDb.projDocs.where('projectId').equals(projectId).toArray();
    if (docs.some((d) => d.opId)) return;
    for (const d of docs) await measureDb.projDocLog.where('docId').equals(d.id).filter((l) => !!l.discarded).modify((l) => void delete l.discarded);
    await measureDb.projFiles.where('projectId').equals(projectId).filter((f) => f.uploaded).delete();
  });
}

/** O ficheiro original: deste aparelho ou, se ainda não o tem, da base central (fica guardado). */
export async function originalFile(d: ProjDoc, api: DocumentsApi | undefined): Promise<ProjFile> {
  const id = fileId(d.projectId, d.data.file.hash);
  const here = await measureDb.projFiles.get(id);
  if (here) return here;
  const remoteId = (await measureDb.projects.get(d.projectId))?.remoteId;
  const f = api && remoteId ? await api.fileGet(remoteId, d.data.file.hash) : null;
  if (!f) throw new Error('O ficheiro original não está neste aparelho. Ligue-se à internet, com a sua conta, e tente outra vez.');
  const row: ProjFile = { id, projectId: d.projectId, hash: f.hash, name: f.name, mime: f.mime, size: f.size, bytes: fromBase64(f.data), uploaded: true };
  await measureDb.projFiles.put(row);
  return row;
}

export async function docsCounts() {
  const docs = await measureDb.projDocs.toArray();
  return {
    pending: docs.filter((d) => d.opId && !d.conflict && !d.syncError).length,
    conflicts: docs.filter((d) => d.conflict).length,
    refused: docs.filter((d) => d.syncError && !d.conflict).length,
  };
}
