/** Junta as imagens guardadas no aparelho, gera o ficheiro e descarrega-o (tudo sem rede). */
import { measureDb } from '../measure/db';
import { userName } from '../pk/identity';
import { pdfPhotoThumbs } from '../report/photoThumbs';
import { jpegInfo } from '../report/pdfDoc';
import { APP_VERSION } from '../report/ReportPanel';
import { lineImageKey, markArt, type MarkArt } from './markArt';
import { docNumber } from './docRepo';
import { buildPeriodXlsx, buildProdPdf, buildProdXlsx, type ExportImage, type ExportInput, type XlsxRow } from './prodExport';
import type { ProdLine } from './model';
import type { ProdDoc } from './types';

async function toJpeg(png: Uint8Array): Promise<Uint8Array | undefined> {
  const bmp = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }));
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92));
  return b ? new Uint8Array(await b.arrayBuffer()) : undefined;
}

/** Desenho que vem com a aplicação → PNG (o PDF e o Excel não leem SVG). */
async function artPng(a: MarkArt): Promise<ExportImage | undefined> {
  const url = URL.createObjectURL(new Blob([a.svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')!.drawImage(img, 0, 0);
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    return b ? { png: new Uint8Array(await b.arrayBuffer()), width: c.width, height: c.height } : undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function lineImages(lines: ProdLine[], jpeg: boolean): Promise<Map<string, ExportImage>> {
  const out = new Map<string, ExportImage>();
  for (const h of new Set(lines.flatMap((l) => (l.imageHash ? [l.imageHash] : [])))) {
    const i = await measureDb.paintImages.get(h);
    if (i) out.set(h, { png: i.png, width: i.width, height: i.height, jpeg: jpeg ? await toJpeg(i.png).catch(() => undefined) : undefined });
  }
  for (const l of lines) {
    const key = lineImageKey(l);
    if (l.imageHash || !key || out.has(key)) continue;
    const i = await artPng(markArt(l.elementId, l.variant)!).catch(() => undefined);
    if (i) out.set(key, { ...i, jpeg: jpeg ? await toJpeg(i.png).catch(() => undefined) : undefined });
  }
  return out;
}

function download(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const clean = (s: string) => s.replace(/[^\p{L}\p{N}-]+/gu, '_').slice(0, 60);

export async function exportDoc(doc: ProdDoc, linked: ProdDoc[], projectName: string, format: 'pdf' | 'xlsx') {
  const thumbs = await pdfPhotoThumbs([doc, ...linked].flatMap((d) => d.data.photos.map((p) => p.id)));
  const photos: ExportInput['photos'] = new Map();
  for (const [id, jpeg] of thumbs) {
    const i = jpegInfo(jpeg);
    if (i) photos.set(id, { jpeg, width: i.width, height: i.height });
  }
  const input: ExportInput = {
    doc, linked, projectName, generatedBy: userName() || '—', generatedAt: new Date(), appVersion: APP_VERSION, photos,
    images: await lineImages([doc, ...linked].flatMap((d) => d.data.lines), format === 'pdf'),
  };
  const name = clean(`${doc.kind}_${doc.no === null && !doc.data.number ? 'sem_numero' : docNumber(doc)}_${doc.data.date}_${projectName}`);
  if (format === 'pdf') download(buildProdPdf(input), `${name}.pdf`, 'application/pdf');
  else download(buildProdXlsx(input), `${name}.xlsx`, XLSX);
}

export async function exportPeriod(rows: XlsxRow[], title: string) {
  const bytes = buildPeriodXlsx(rows, await lineImages(rows.map((r) => r.line), false), { title, by: userName() || '—', at: new Date() });
  download(bytes, `${clean(title)}.xlsx`, XLSX);
}
