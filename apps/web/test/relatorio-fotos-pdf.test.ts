/**
 * E13/E7 — imagens das fotografias no relatório PDF (JPEG inserido tal como está, DCTDecode).
 */
import { describe, expect, it } from 'vitest';
import { PdfDoc, jpegInfo } from '../src/features/report/pdfDoc';
import { buildPdf } from '../src/features/report/reportPdf';
import { buildReport, type ReportMeta } from '../src/features/report/reportModel';
import type { PhotoReportRow } from '../src/features/report/reportExtras';

/** Cabeçalho JPEG mínimo (SOI, APP0, SOFn, SOS curto, EOI) com bytes altos no meio. */
function fakeJpeg(w: number, h: number, comps = 3, sof = 0xc0): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sofLen = 8 + 3 * comps;
  const sofSeg = [0xff, sof, sofLen >> 8, sofLen & 0xff, 8, h >> 8, h & 0xff, w >> 8, w & 0xff, comps];
  for (let c = 0; c < comps; c++) sofSeg.push(c + 1, 0x11, 0);
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xfe, 0x80, 0x0a, 0x0d, 0xd9, 0x00];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sofSeg, ...sos, 0xff, 0xd9]);
}
const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

describe('JPEG no PDF', () => {
  it('lê dimensões e cor do marcador SOF (base e progressivo); recusa CMYK e o que não é JPEG', () => {
    expect(jpegInfo(fakeJpeg(640, 480))).toEqual({ width: 640, height: 480, components: 3 });
    expect(jpegInfo(fakeJpeg(300, 200, 1, 0xc2))).toEqual({ width: 300, height: 200, components: 1 });
    expect(jpegInfo(fakeJpeg(10, 10, 4))).toBeNull();
    expect(jpegInfo(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(jpegInfo(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });

  it('insere os bytes tal como estão, com /Length certo, e só nas páginas que usam a imagem', () => {
    const d = new PdfDoc();
    d.addPage();
    const jpg = fakeJpeg(64, 48);
    const im = d.addJpeg(jpg)!;
    expect(im).toEqual({ name: 'Im1', width: 64, height: 48 });
    d.image(im.name, 40, 40, 128, 96);
    d.addPage();
    d.text(40, 40, 'sem imagem');
    expect(d.addJpeg(fakeJpeg(8, 8, 4))).toBeNull();
    const pdf = latin1(d.build({ title: 't', author: 'a', created: new Date(2026, 11, 16) }));
    // xref coerente (posições em bytes, com dados binários pelo meio)
    const xrefAt = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xrefAt, xrefAt + 4)).toBe('xref');
    [...pdf.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].forEach((m, i) => expect(pdf.slice(Number(m[1]), Number(m[1]) + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
    const obj = /\/Subtype \/Image \/Width 64 \/Height 48 \/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/DCTDecode \/Length (\d+) >>\nstream\n/.exec(pdf)!;
    expect(Number(obj[1])).toBe(jpg.length);
    const start = obj.index + obj[0].length;
    expect(pdf.slice(start, start + jpg.length)).toBe(latin1(jpg));
    expect(pdf.slice(start + jpg.length, start + jpg.length + 10)).toBe('\nendstream');
    const pages = [...pdf.matchAll(/\/Type \/Page \/Parent[^\n]*/g)].map((m) => m[0]);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatch(/\/XObject << \/Im1 \d+ 0 R >>/);
    expect(pages[1]).not.toContain('/XObject');
    expect(pdf).toContain('128 0 0 96 40 705.89 cm /Im1 Do');
  });
});

describe('folha de fotografias no relatório', () => {
  const meta: ReportMeta = { title: 'Relatório de medições', projectName: 'P', generatedBy: 'ana', generatedAt: new Date(2026, 11, 16, 10), filters: {}, appVersion: 'teste' };
  const row = (n: number): PhotoReportRow => ({ n, id: `f${n}`, fileName: `IMG_${n}.jpg`, takenAt: '2026-12-16T10:00:00', position: 'GPS ±5 m (declarada)', place: 'EN1 12+100 (estimado)', linkedTo: '', note: '', author: 'ana', sha256: 'ab'.repeat(32), uploaded: false });

  it('com imagens: uma por fotografia que a tenha; as restantes são contadas, sem inventar imagem', () => {
    const photos = [1, 2, 3, 4, 5].map(row);
    const rep = buildReport([], meta, { photos });
    const images = new Map([1, 2, 4].map((n) => [`f${n}`, fakeJpeg(640, 480)] as const));
    const pdf = latin1(buildPdf(rep, { photoImages: images }));
    expect(pdf.match(/\/Subtype \/Image/g)).toHaveLength(3);
    expect(pdf.match(/\/Im\d+ Do/g)).toHaveLength(3);
    const hex = (s: string) => Array.from(s, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    expect(pdf).toContain(hex('Folha de fotografias (3 de 5)'));
    expect(pdf).toContain(hex('2 fotografia(s) sem imagem'));
  });

  it('sem imagens pedidas o relatório fica como antes (sem folha de fotografias)', () => {
    const rep = buildReport([], meta, { photos: [row(1)] });
    const pdf = latin1(buildPdf(rep));
    expect(pdf).not.toContain('/Subtype /Image');
    expect(pdf).not.toContain(Array.from('Folha de fotografias', (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
  });

  it('muitas fotografias: várias páginas, 2 por linha', () => {
    const photos = Array.from({ length: 12 }, (_, i) => row(i + 1));
    const pdf = latin1(buildPdf(buildReport([], meta, { photos }), { photoImages: new Map(photos.map((p) => [p.id, fakeJpeg(480, 640)])) }));
    expect(pdf.match(/\/Im\d+ Do/g)).toHaveLength(12);
    expect(Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(pdf)![1])).toBeGreaterThanOrEqual(3);
  });
});
