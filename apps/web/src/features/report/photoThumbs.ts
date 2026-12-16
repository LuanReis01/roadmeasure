/**
 * E13/E7 — miniaturas das fotografias para o relatório PDF (no navegador).
 *
 * Usa a cópia reduzida (≤ 1600 px) e volta a reduzi-la para ≤ 640 px, JPEG 70 %, para que o PDF
 * não fique enorme (≈ 30–60 kB por fotografia). O original nunca é lido nem alterado aqui.
 * Sem cópia reduzida legível, tenta o original (só lido, nunca alterado). Se nenhum for legível
 * pelo navegador (ex.: HEIC no computador), a fotografia fica sem imagem — nada é inventado.
 */
import { photoBytes } from '../photos/photoRepo';

import { PDF_PHOTO_LIMIT } from './photoLimits';
export const PDF_THUMB_SIDE = 640;
const QUALITY = 0.7;

async function shrink(bytes: Uint8Array, mime = 'image/jpeg'): Promise<Uint8Array | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }), { imageOrientation: 'from-image' });
  } catch {
    return null;
  }
  try {
    const k = Math.min(1, PDF_THUMB_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * k));
    canvas.height = Math.max(1, Math.round(bmp.height * k));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', QUALITY));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } finally {
    bmp.close();
  }
}

/** Miniaturas (id → JPEG) das primeiras `PDF_PHOTO_LIMIT` fotografias da lista, pela ordem dada. */
export async function pdfPhotoThumbs(ids: string[], onProgress?: (done: number, total: number) => void): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const list = ids.slice(0, PDF_PHOTO_LIMIT);
  for (const [i, id] of list.entries()) {
    let t: Uint8Array | null = null;
    const f = await photoBytes(id, 'reduzida');
    if (f) t = await shrink(f.bytes, f.mime || 'image/jpeg');
    if (!t) {
      const o = await photoBytes(id, 'original');
      if (o) t = await shrink(o.bytes, o.mime || 'image/jpeg');
    }
    if (t) out.set(id, t);
    onProgress?.(i + 1, list.length);
  }
  return out;
}
