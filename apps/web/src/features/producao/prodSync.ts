/**
 * Sincronização da produção (migração 0015): catálogo, imagens, folhas e diários.
 *  - cada gravação leva a revisão em que se baseia; se alguém alterou entretanto, NADA é sobreposto;
 *  - repetir um envio sem resposta não duplica (a operação tem um id);
 *  - as folhas vão antes dos diários que as associam; a submissão vai depois do conteúdo;
 *  - sem a migração 0015 tudo continua no aparelho e o resto da sincronização não falha.
 */
import { scoped } from '../../store/account';
import { measureDb } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { isConnectionError } from '../sync/http';
import { RemoteError, type ProductionApi, type Remote } from '../sync/remote';
import { applyCatalog, CATALOG_CURSOR, ensureCatalog, imageFromServer, missingImages } from './catalogRepo';
import { fromServer } from './docRepo';
import type { CatalogItem, ProdLine } from './model';
import type { ProdDoc, ServerDoc } from './types';

export interface ProdReport {
  sent: number;
  submitted: number;
  received: number;
  conflicts: number;
  refused: number;
  catalog: number;
  images: number;
  /** a base central ainda não tem a migração 0015 */
  unavailable: boolean;
}
export const emptyProdReport = (): ProdReport => ({ sent: 0, submitted: 0, received: 0, conflicts: 0, refused: 0, catalog: 0, images: 0, unavailable: false });

const MANAGER_KEY = scoped('roadmeasure.producao.gestor');
const UNAVAILABLE_KEY = 'roadmeasure.producao.sem0015';
const cursorKey = (user: string, project: string) => scoped(`roadmeasure.producao.cursor.${user}.${project}`);
export const isMissing = (e: unknown) => e instanceof RemoteError && (e.status === 404 || e.code === 'PGRST202') && !/^RM/.test(e.code ?? '');
/** Recusa do servidor (permissão ou validação), por oposição a uma falha de rede. */
export const isRefusal = (e: unknown): e is RemoteError => e instanceof RemoteError && (/^RM/.test(e.code ?? '') || ['42501', '22P02', '23514', '23503', '22007', '22008', '23505', '23502'].includes(e.code ?? ''));

export const isManagerOf = (user: string | undefined) => !!user && localStorage.getItem(MANAGER_KEY) === user;
export const isProdUnavailable = () => localStorage.getItem(UNAVAILABLE_KEY) === '1';

/** Aplica a versão do servidor, exceto se houver aqui alterações por enviar. */
export async function applyServerDoc(s: ServerDoc, localProject: string): Promise<'aplicado' | 'conflito' | 'igual'> {
  return measureDb.transaction('rw', measureDb.prodDocs, async () => {
    const cur = await measureDb.prodDocs.get(s.id);
    if (cur && cur.syncRev === s.rev && !cur.conflict) return 'igual';
    if (cur && cur.syncRev !== null && cur.syncRev > s.rev) return 'igual';
    if (cur && (cur.opId || cur.pendingSubmit)) {
      // a nossa operação chegou lá, a resposta é que não: continua-se a partir dela
      if (s.op && cur.sent.includes(s.op)) {
        await measureDb.prodDocs.update(s.id, { ...meta(s), conflict: null, ...(cur.opId === s.op ? { opId: null } : {}) });
        return 'aplicado';
      }
      if (cur.conflict?.rev === s.rev) return 'igual';
      if (!cur.opId) {
        // só havia um pedido de submissão sobre uma versão que mudou: volta a ser decisão da pessoa
        await measureDb.prodDocs.put({ ...fromServer(s, localProject), syncError: s.status === 'submetido' ? null : 'O registo foi alterado por outra pessoa antes de ser submetido. Confirme e volte a submeter.' });
        return 'aplicado';
      }
      await measureDb.prodDocs.update(s.id, { conflict: s, pendingSubmit: null });
      return 'conflito';
    }
    await measureDb.prodDocs.put(fromServer(s, localProject));
    return 'aplicado';
  });
}

const meta = (s: ServerDoc) => ({ no: s.no, status: s.status, version: s.version, workflow: s.workflow, step: s.step, events: s.events, syncRev: s.rev, createdById: s.createdById, createdBy: s.createdBy, createdAt: s.createdAt });

async function pushDoc(api: ProductionApi, d: ProdDoc, remoteProject: string, rep: ProdReport): Promise<void> {
  const op = d.opId!;
  await measureDb.prodDocs.update(d.id, { sent: [...d.sent.filter((x) => x !== op), op].slice(-20) });
  const body = { id: d.id, projectId: remoteProject, kind: d.kind, deletedAt: d.deletedAt, data: d.data };
  let r = await api.save(body, d.syncRev, op, d.reason);
  if (r.status === 'conflito' && r.doc.op && d.sent.includes(r.doc.op)) r = await api.save(body, r.doc.rev, op, d.reason);
  if (r.status === 'conflito') {
    await measureDb.prodDocs.update(d.id, { conflict: r.doc, pendingSubmit: null });
    rep.conflicts++;
    return;
  }
  rep.sent++;
  await measureDb.transaction('rw', measureDb.prodDocs, async () => {
    const cur = await measureDb.prodDocs.get(d.id);
    // se foi alterado enquanto se enviava, continua por enviar
    await measureDb.prodDocs.update(d.id, { ...meta(r.doc), syncError: null, ...(cur?.opId === op ? { opId: null, sent: [], reason: '', updatedBy: r.doc.updatedBy, updatedAt: r.doc.updatedAt } : {}) });
  });
}

/**
 * Medições feitas antes da primeira sincronização: se o elemento é igual ao da base central mas lá tem outro
 * número de versão, passam a indicar esse número. Nenhum valor muda; se o elemento for diferente, nada se
 * toca e o servidor diz porquê.
 */
async function alignVersions(items: CatalogItem[]) {
  const of = new Map(items.map((c) => [c.id, c]));
  const same = (l: ProdLine, c: CatalogItem) => l.factor === c.factor && l.unit === c.unit && l.type === c.type && l.name === c.name && l.code === c.code && l.group === c.group;
  await measureDb.prodDocs.filter((d) => d.opId !== null).modify((d) => {
    for (const l of d.data.lines) {
      const c = of.get(l.elementId);
      if (c && l.catalogVersion !== c.version && same(l, c)) l.catalogVersion = c.version;
    }
  });
}

async function attempt(d: ProdDoc, rep: ProdReport, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    if (!isRefusal(e)) throw e;
    rep.refused++;
    await measureDb.prodDocs.update(d.id, { syncError: e.message, pendingSubmit: null });
  }
}

export async function syncProduction(remote: Remote, userId: string, rep: ProdReport, remoteIdOf: (localId: string) => Promise<string>) {
  const api = remote.production;
  if (!api) return;
  // uma folha ou uma empreitada com problemas não prende as outras; o primeiro erro é dado no fim
  let failed: unknown = null;
  const each = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      if (isMissing(e) || isConnectionError(e) || (e instanceof RemoteError && e.status === 401)) throw e;
      failed ??= e;
    }
  };
  try {
    // —— catálogo ——
    await ensureCatalog();
    const since = Number(localStorage.getItem(CATALOG_CURSOR) ?? 0);
    const cat = await api.catalogPull(since);
    rep.catalog = await applyCatalog(cat.items, since === 0);
    if (since === 0) await alignVersions(cat.items);
    localStorage.setItem(CATALOG_CURSOR, String(cat.cursor));
    if (cat.manager) localStorage.setItem(MANAGER_KEY, userId);
    else if (isManagerOf(userId)) localStorage.removeItem(MANAGER_KEY);
    localStorage.removeItem(UNAVAILABLE_KEY);

    // —— envio: folhas primeiro, porque os diários apontam para elas ——
    const projects = new Map((await measureDb.projects.toArray()).map((p) => [p.id, p]));
    const order = (d: ProdDoc) => (d.kind === 'folha' ? 0 : 1);
    const docs = (await measureDb.prodDocs.toArray()).sort((a, b) => order(a) - order(b) || a.createdAt.localeCompare(b.createdAt));
    for (const d of docs) {
      const p = projects.get(d.projectId);
      if (!p || readOnlyReason(p) || d.conflict) continue;
      await each(async () => {
        if (d.opId) {
          const pid = await remoteIdOf(d.projectId);
          await attempt(d, rep, () => pushDoc(api, d, pid, rep));
        }
        const cur = await measureDb.prodDocs.get(d.id);
        if (cur?.pendingSubmit && !cur.opId && !cur.conflict && cur.syncRev !== null) {
          await attempt(cur, rep, async () => {
            const r = await api.transition(cur.id, 'submeter', cur.syncRev!, cur.pendingSubmit!.notes, '');
            await measureDb.prodDocs.update(cur.id, { ...meta(r.doc), pendingSubmit: null, syncError: null });
            rep.submitted++;
          });
        }
      });
    }

    // —— receção, por empreitada ——
    for (const p of await measureDb.projects.toArray()) {
      const remoteId = p.remoteId;
      if (!remoteId || p.deletedAt || p.revoked) continue;
      const key = cursorKey(userId, remoteId);
      await each(async () => {
        for (;;) {
          const from = Number(localStorage.getItem(key) ?? 0);
          const r = await api.pull(remoteId, from);
          await measureDb.prodSettings.put({ ...r.settings, projectId: p.id });
          for (const s of r.docs) {
            const got = await applyServerDoc(s, p.id);
            if (got === 'aplicado') rep.received++;
            else if (got === 'conflito') rep.conflicts++;
          }
          localStorage.setItem(key, String(r.cursor));
          if (!r.docs.length || r.cursor <= from) break;
        }
      });
    }

    // —— imagens que faltam (ficam guardadas para usar sem rede) ——
    for (const h of await missingImages()) {
      const i = await api.imageGet(h);
      if (!i) continue;
      await measureDb.paintImages.put(imageFromServer(i));
      rep.images++;
    }
    if (failed) throw failed;
  } catch (e) {
    if (!isMissing(e)) throw e;
    rep.unavailable = true;
    localStorage.setItem(UNAVAILABLE_KEY, '1');
  }
}

export async function prodCounts() {
  const docs = await measureDb.prodDocs.toArray();
  return {
    pending: docs.filter((d) => (d.opId || d.pendingSubmit) && !d.conflict && !d.syncError).length,
    conflicts: docs.filter((d) => d.conflict).length,
    refused: docs.filter((d) => d.syncError && !d.conflict).length,
  };
}
