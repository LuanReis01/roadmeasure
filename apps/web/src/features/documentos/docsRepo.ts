/** Documentos do projeto neste aparelho. Cada alteração fica por enviar até a base central a confirmar. */
import { measureDb } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { sha256Hex } from '../photos/photoRepo';
import { userName } from '../pk/identity';
import { isRealProject, NO_EDIT, seesPrices } from './access';
import { carryOver, type LpuData, type LpuItem } from './lpuModel';
import type { ProjDoc, ProjDocLog, ServerProjDoc } from './types';

export const LPU = 'lpu';
export const docId = (projectId: string, key = LPU) => `${projectId}|${key}`;
export const fileId = (projectId: string, hash: string) => `${projectId}|${hash}`;
const me = () => userName() || '—';

const TABLES = () => [measureDb.projects, measureDb.prodSettings, measureDb.projDocs, measureDb.projFiles, measureDb.projDocLog];
const log = (id: string, text: string, discarded?: LpuData): ProjDocLog => ({ id: crypto.randomUUID(), docId: id, at: new Date().toISOString(), user: me(), text, ...(discarded ? { discarded } : {}) });

/** A LPU em vigor no projeto (undefined se não houver ou tiver sido retirada). */
export async function getLpu(projectId: string): Promise<ProjDoc | undefined> {
  const d = await measureDb.projDocs.get(docId(projectId));
  return d?.deletedAt ? undefined : d;
}

async function guard(projectId: string) {
  const p = await measureDb.projects.get(projectId);
  if (!isRealProject(p)) throw new Error('Crie primeiro um projeto: os documentos ficam sempre dentro de um projeto.');
  const ro = readOnlyReason(p);
  if (ro) throw new Error(ro);
  if (!seesPrices(p, await measureDb.prodSettings.get(projectId))) throw new Error(NO_EDIT);
}
/** Uma cópia sem preços nunca se altera: gravá-la apagaria os preços de todos. */
const whole = (d: ProjDoc) => {
  if (d.prices === false) throw new Error('Os preços desta lista ainda não chegaram a este aparelho. Sincronize e tente outra vez.');
};
const undecided = (d: ProjDoc | undefined) => {
  if (d?.conflict) throw new Error('Há duas versões desta lista. Escolha primeiro, em Documentos, com qual quer ficar.');
};
const touched = () => ({ updatedAt: new Date().toISOString(), updatedBy: me(), opId: crypto.randomUUID(), syncError: null });

export interface NewLpu {
  file: { name: string; mime: string; bytes: Uint8Array };
  items: LpuItem[];
  links: Record<string, string[]>;
}

/** Guarda a lista e o ficheiro original. Se já havia uma lista, os artigos iguais mantêm o que tinham. */
export async function saveLpu(projectId: string, n: NewLpu): Promise<{ lost: number }> {
  if (!n.items.some((i) => i.kind === 'artigo')) throw new Error('A lista não tem nenhum artigo.');
  const hash = await sha256Hex(n.file.bytes);
  const id = docId(projectId);
  return measureDb.transaction('rw', TABLES(), async () => {
    await guard(projectId);
    const cur = await measureDb.projDocs.get(id);
    undecided(cur);
    const at = new Date().toISOString();
    const data: LpuData = { v: 1, file: { hash, name: n.file.name, mime: n.file.mime, size: n.file.bytes.length }, importedAt: at, importedBy: me(), items: n.items, links: n.links, ignored: [], entries: [] };
    let lost = 0;
    if (cur && !cur.deletedAt) {
      const c = carryOver(cur.data, n.items);
      lost = c.lost.length;
      // as ligações novas vêm com o número que o artigo tinha no ficheiro; passam para o que ficou
      const links = Object.fromEntries(n.items.map((it, i) => [c.items[i].id, n.links[it.id] ?? c.links[c.items[i].id] ?? []]).filter(([, l]) => l.length));
      Object.assign(data, { items: c.items, links, entries: c.entries, ignored: cur.data.ignored });
    }
    await measureDb.projFiles.put({ ...(await measureDb.projFiles.get(fileId(projectId, hash))), id: fileId(projectId, hash), projectId, hash, name: n.file.name, mime: n.file.mime, size: n.file.bytes.length, bytes: n.file.bytes, uploaded: false });
    await measureDb.projDocs.put({
      ...(cur ?? { id, projectId, key: LPU, kind: 'lpu' as const, createdAt: at, createdBy: me(), syncRev: null, sent: [], conflict: null }),
      ...touched(),
      data,
      deletedAt: null,
      prices: undefined, // a lista nova traz os seus
    });
    await measureDb.projDocLog.add(cur && !cur.deletedAt ? log(id, `Lista substituída por “${n.file.name}”`, cur.data) : log(id, `Lista carregada: “${n.file.name}”`));
    return { lost };
  });
}

/** Altera a LPU em vigor (associações, quantidades à mão, correção de um artigo). */
export async function editLpu(projectId: string, what: string, change: (d: LpuData) => void): Promise<void> {
  await measureDb.transaction('rw', TABLES(), async () => {
    await guard(projectId);
    const cur = await getLpu(projectId);
    if (!cur) throw new Error('Este projeto ainda não tem uma lista de preços.');
    undecided(cur);
    whole(cur);
    const data = structuredClone(cur.data);
    change(data);
    if (JSON.stringify(data) === JSON.stringify(cur.data)) return;
    await measureDb.projDocs.update(cur.id, { ...touched(), data });
    await measureDb.projDocLog.add(log(cur.id, what));
  });
}

/** Retira a lista do projeto (pode repor-se); as medições não mudam. */
export async function setLpuRemoved(projectId: string, removed: boolean): Promise<void> {
  await measureDb.transaction('rw', TABLES(), async () => {
    await guard(projectId);
    const cur = await measureDb.projDocs.get(docId(projectId));
    if (!cur) return;
    undecided(cur);
    whole(cur);
    await measureDb.projDocs.update(cur.id, { ...touched(), deletedAt: removed ? new Date().toISOString() : null });
    await measureDb.projDocLog.add(log(cur.id, removed ? 'Lista retirada do projeto' : 'Lista reposta'));
  });
}

export const docFromServer = (s: ServerProjDoc, projectId: string): ProjDoc => ({
  id: docId(projectId, s.key),
  projectId,
  key: s.key,
  kind: s.kind,
  data: s.data,
  deletedAt: s.deletedAt,
  createdAt: s.createdAt,
  createdBy: s.createdBy,
  updatedAt: s.updatedAt,
  updatedBy: s.updatedBy,
  syncRev: s.rev,
  opId: null,
  sent: [],
  conflict: null,
  syncError: null,
  ...(s.prices === false ? { prices: false as const } : {}),
});

/** Duas versões: fica a deste aparelho (a outra guarda-se no histórico) e volta a enviar-se. */
export async function keepMyDoc(id: string): Promise<void> {
  await measureDb.transaction('rw', TABLES(), async () => {
    const d = await measureDb.projDocs.get(id);
    if (!d?.conflict) return;
    await measureDb.projDocLog.add(log(id, `Ficou a versão deste aparelho; a de ${d.conflict.updatedBy} foi posta de lado`, d.conflict.data));
    await measureDb.projDocs.update(id, { syncRev: d.conflict.rev, conflict: null, opId: crypto.randomUUID(), sent: [], syncError: null });
  });
}
export async function useServerDoc(id: string): Promise<void> {
  await measureDb.transaction('rw', TABLES(), async () => {
    const d = await measureDb.projDocs.get(id);
    if (!d?.conflict) return;
    await measureDb.projDocLog.add(log(id, `Ficou a versão de ${d.conflict.updatedBy}; a deste aparelho foi posta de lado`, d.data));
    await measureDb.projDocs.put(docFromServer(d.conflict, d.projectId));
  });
}
