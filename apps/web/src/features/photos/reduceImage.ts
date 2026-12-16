/**
 * Cópia reduzida de uma fotografia (E7, D3), no navegador: lado maior ≤ 1600 px, JPEG 80 %.
 * A orientação EXIF é aplicada pelo navegador (`imageOrientation: 'from-image'`). O original não é
 * tocado. Devolve null se o navegador não conseguir ler a imagem (ex.: HEIC no computador).
 */
import { REDUCED_QUALITY, fitWithin } from './photoModel';
import type { Reducer } from './photoRepo';

export const reduceImage: Reducer = async (bytes, mime) => {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }), { imageOrientation: 'from-image' });
  } catch {
    return null;
  }
  try {
    const { width, height } = fitWithin(bmp.width, bmp.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', REDUCED_QUALITY));
    if (!blob) return null;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height, srcWidth: bmp.width, srcHeight: bmp.height };
  } finally {
    bmp.close();
  }
};
