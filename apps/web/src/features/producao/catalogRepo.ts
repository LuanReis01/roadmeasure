/** Catálogo de pintura guardado no aparelho: carga inicial, receção e imagens (funciona sem rede). */
import { measureDb } from '../measure/db';
import { CATALOG_SEED } from './catalogSeed';
import type { CatalogItem } from './model';
import type { PaintImage, ServerImage } from './types';

/** Primeira utilização: catálogo de referência. Não mexe no que já cá estiver. */
export async function ensureCatalog(): Promise<void> {
  await measureDb.transaction('rw', measureDb.paintCatalog, async () => {
    const have = new Set(await measureDb.paintCatalog.toCollection().primaryKeys());
    const missing = CATALOG_SEED.filter((c) => !have.has(c.id));
    if (missing.length) await measureDb.paintCatalog.bulkAdd(missing);
  });
}

const sortCatalog = (l: CatalogItem[]) => l.sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999) || a.name.localeCompare(b.name, 'pt'));

export async function listCatalog(): Promise<CatalogItem[]> {
  return sortCatalog(await measureDb.paintCatalog.toArray());
}

/** Guarda o recebido da base central (nunca recua uma versão). */
export async function applyCatalog(items: CatalogItem[]): Promise<number> {
  let n = 0;
  await measureDb.transaction('rw', measureDb.paintCatalog, async () => {
    for (const c of items) {
      const cur = await measureDb.paintCatalog.get(c.id);
      if (cur && cur.version > c.version) continue;
      if (!cur || cur.version < c.version) n++;
      await measureDb.paintCatalog.put(c);
    }
  });
  return n;
}

export const toBase64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromBase64 = (s: string) => Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0));

export const imageToServer = (i: PaintImage): ServerImage => ({ ...i, data: toBase64(i.data), png: toBase64(i.png) });
export const imageFromServer = ({ hash, mime, data, png, width, height, origin, source }: ServerImage): PaintImage => ({ hash, mime, data: fromBase64(data), png: fromBase64(png), width, height, origin, source });

/** Imagens usadas no catálogo e nas medições que ainda não estão neste aparelho. */
export async function missingImages(): Promise<string[]> {
  const want = new Set<string>();
  for (const c of await measureDb.paintCatalog.toArray()) for (const i of c.images) if (i.hash) want.add(i.hash);
  for (const d of await measureDb.prodDocs.toArray()) for (const l of d.data.lines) if (l.imageHash) want.add(l.imageHash);
  for (const k of await measureDb.paintImages.toCollection().primaryKeys()) want.delete(k);
  return [...want];
}
