/** Ações que só a base central pode fazer: decidir, abrir revisões, gerir o catálogo e as funções. */
import { measureDb } from '../measure/db';
import { sha256Hex } from '../photos/photoRepo';
import { centralRemote, useSyncStore } from '../sync/syncStore';
import { imageToServer } from './catalogRepo';
import { fromServer } from './docRepo';
import { FUNCS, type CatalogItem, type ProdFunc, type Step } from './model';
import type { PaintImage, ProdDoc, ProdSettings } from './types';

export function api() {
  if (!centralRemote || !useSyncStore.getState().user) throw new Error('É preciso entrar na base central (botão "Entrar", no cabeçalho).');
  if (!navigator.onLine) throw new Error('Sem rede. As validações e as definições só se fazem com ligação à base central.');
  return centralRemote.production;
}
const plain = async <T>(p: Promise<T>): Promise<T> => {
  try {
    return await p;
  } catch (e) {
    throw e instanceof TypeError ? new Error('Sem ligação à base central. Nada foi alterado.') : e;
  }
};

export type Decision = 'validar' | 'devolver' | 'rejeitar' | 'cancelar' | 'revisao';
/**
 * `asOwner`: o dono da empreitada decide um passo sem ter essa função. Primeiro fica com todas as funções
 * nesta empreitada (pedido do utilizador, 2026-12-21: "tenho todas as permissões"); a base central só o
 * aceita ao dono e regista-o no histórico do projeto.
 */
export async function decide(doc: ProdDoc, action: Decision, o: { notes?: string; reason?: string }, asOwner?: ProdSettings) {
  const a = api();
  if (doc.opId || doc.syncRev === null) throw new Error('Há alterações deste registo por enviar. Sincronize primeiro.');
  if (asOwner) await setFunctions(doc.projectId, asOwner.me, FUNCS);
  const r = await plain(a.transition(doc.id, action, doc.syncRev, o.notes ?? '', o.reason ?? ''));
  await measureDb.prodDocs.put(fromServer(r.doc, doc.projectId));
}

export const loadHistory = async (id: string) => plain(api().history(id));

async function remoteProject(localId: string): Promise<string> {
  const p = await measureDb.projects.get(localId);
  if (!p?.remoteId) throw new Error('Esta empreitada ainda não está na base central. Sincronize primeiro.');
  return p.remoteId;
}
export async function saveSettings(projectId: string, d: { workflow: Step[]; cliente: string; local: string; centroCusto: string }) {
  const s = await plain(api().saveSettings(await remoteProject(projectId), d));
  await measureDb.prodSettings.put({ ...s, projectId });
}
export async function setFunctions(projectId: string, userId: string, funcs: ProdFunc[]) {
  const s = await plain(api().setFunctions(await remoteProject(projectId), userId, funcs));
  await measureDb.prodSettings.put({ ...s, projectId });
}

export async function saveCatalogItem(item: CatalogItem, base: number | null, reason: string) {
  const r = await plain(api().catalogSave(item, base, reason));
  await measureDb.paintCatalog.put({ ...item, version: r.version });
  void useSyncStore.getState().syncNow();
}

/** Lê um SVG ou PNG escolhido pelo gestor e prepara a versão PNG usada no PDF e no Excel. */
export async function readMarkImage(file: File, origin: PaintImage['origin'], source: string): Promise<PaintImage> {
  const mime = /\.svg$/i.test(file.name) || file.type === 'image/svg+xml' ? 'image/svg+xml' : file.type === 'image/png' || /\.png$/i.test(file.name) ? 'image/png' : null;
  if (!mime) throw new Error('Escolha um ficheiro SVG ou PNG.');
  if (file.size > 500_000) throw new Error('A imagem tem mais de 500 kB. Reduza-a antes de a carregar.');
  const data = new Uint8Array(await file.arrayBuffer());
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => Promise.reject(new Error('O ficheiro não é uma imagem legível.')));
    const [w, h] = [img.naturalWidth || 300, img.naturalHeight || 300];
    const k = mime === 'image/svg+xml' ? 480 / Math.max(w, h) : Math.min(1, 480 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    if (!b) throw new Error('Não foi possível converter a imagem.');
    return { hash: await sha256Hex(data), mime, data, png: new Uint8Array(await b.arrayBuffer()), width: c.width, height: c.height, origin, source: source.trim() };
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function uploadImage(i: PaintImage) {
  await plain(api().imagePut(imageToServer(i)));
  await measureDb.paintImages.put(i);
}
