/**
 * Escritor de PDF mínimo (PDF 1.4) sem bibliotecas: texto em Helvetica / Helvetica-Bold
 * (fontes padrão de todos os leitores, codificação WinAnsi — cobre o português), linhas,
 * retângulos, polígonos, recorte e imagens JPEG (inseridas tal como estão, filtro DCTDecode). Coordenadas em pontos, origem no canto superior esquerdo
 * (convertidas para o sistema do PDF ao escrever).
 */

export const A4 = { w: 595.28, h: 841.89 };
export type RGB = [number, number, number];

// larguras Helvetica (1/1000 em) para ASCII 32..126 (métricas AFM padrão)
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722,
  278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333,
  500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
// Helvetica-Bold, mesma gama
const HELV_B = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722,
  278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389,
  556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
const SPECIAL: Record<string, number> = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97 };
const SPECIAL_W: Record<string, number> = { '€': 556, '…': 1000, '‘': 222, '’': 222, '“': 333, '”': 333, '•': 350, '–': 556, '—': 1000, '²': 333, 'º': 365, 'ª': 370, '°': 400, '±': 584, '×': 584, '·': 278, '«': 556, '»': 556 };

/** Texto → códigos WinAnsi (caracteres fora da tabela substituídos). */
export function winAnsi(s: string): number[] {
  const out: number[] = [];
  for (const ch of s.replace(/→/g, '->').replace(/←/g, '<-').replace(/≈/g, '~')) {
    const c = ch.codePointAt(0)!;
    if (SPECIAL[ch] !== undefined) out.push(SPECIAL[ch]);
    else if ((c >= 32 && c < 127) || (c >= 0xa0 && c <= 0xff)) out.push(c);
    else if (c === 9 || c === 10 || c === 13) out.push(32);
    else out.push(63); // ?
  }
  return out;
}

function charWidth(ch: string, bold: boolean): number {
  const c = ch.codePointAt(0)!;
  const table = bold ? HELV_B : HELV;
  if (c >= 32 && c <= 126) return table[c - 32];
  if (SPECIAL_W[ch] !== undefined) return SPECIAL_W[ch] * (bold ? 1.04 : 1);
  const base = ch.normalize('NFD')[0];
  const b = base.codePointAt(0)!;
  if (b >= 32 && b <= 126) return table[b - 32];
  return 556;
}

export function textWidth(s: string, size: number, bold = false): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch, bold);
  return (w * size) / 1000;
}

/** Corta o texto para caber na largura (acrescenta "…"). */
export function fit(s: string, width: number, size: number, bold = false): string {
  if (textWidth(s, size, bold) <= width) return s;
  let out = s;
  while (out.length > 0 && textWidth(out + '…', size, bold) > width) out = out.slice(0, -1);
  return out.trimEnd() + '…';
}

/** Divide em linhas que caibam na largura. */
export function wrap(s: string, width: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  for (const para of s.split(/\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (textWidth(tryLine, size, bold) <= width || !line) line = tryLine;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(fit(line, width, size, bold));
  }
  return lines;
}

const n = (v: number) => (Math.round(v * 100) / 100).toString();
const hex = (s: string) => '<' + winAnsi(s).map((c) => c.toString(16).padStart(2, '0')).join('') + '>';
/** Texto dos metadados (título, autor): UTF-16BE com marca — a codificação WinAnsi só vale no texto das páginas. */
export const hexUtf16 = (s: string) => {
  let h = '<FEFF';
  for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return h + '>';
};
const rgb = (c: RGB) => c.map((v) => n(v)).join(' ');

/** Dimensões e componentes de cor de um JPEG (marcador SOF); null se não for um JPEG utilizável. */
export function jpegInfo(b: Uint8Array): { width: number; height: number; components: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) {
      i++;
      continue;
    }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      i += 2;
      continue;
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    // SOF0–SOF15 exceto DHT (C4), JPG (C8) e DAC (CC)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const height = (b[i + 5] << 8) | b[i + 6];
      const width = (b[i + 7] << 8) | b[i + 8];
      const components = b[i + 9];
      return width > 0 && height > 0 && (components === 1 || components === 3) ? { width, height, components } : null;
    }
    if (m === 0xda || len < 2) return null; // início dos dados sem SOF
    i += 2 + len;
  }
  return null;
}

interface PdfImage {
  bytes: Uint8Array;
  width: number;
  height: number;
  components: number;
  /** píxeis sem compressão (tons de cinzento), em vez de JPEG */
  raw?: boolean;
}

export interface TextOpts {
  size?: number;
  bold?: boolean;
  color?: RGB;
  align?: 'left' | 'right' | 'center';
}

export class PdfDoc {
  readonly pages: string[][] = [];
  readonly images: PdfImage[] = [];
  constructor(readonly size = A4) {}

  get page(): string[] {
    return this.pages[this.pages.length - 1];
  }
  addPage() {
    this.pages.push([]);
  }
  private y(v: number) {
    return this.size.h - v;
  }

  text(x: number, y: number, s: string, o: TextOpts = {}) {
    const size = o.size ?? 10;
    const w = textWidth(s, size, o.bold);
    const xx = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    this.page.push(`BT /${o.bold ? 'F2' : 'F1'} ${n(size)} Tf ${rgb(o.color ?? [0, 0, 0])} rg ${n(xx)} ${n(this.y(y))} Td ${hex(s)} Tj ET`);
  }
  line(x1: number, y1: number, x2: number, y2: number, color: RGB = [0, 0, 0], width = 0.5, dash?: number[]) {
    this.page.push(`q ${rgb(color)} RG ${n(width)} w ${dash ? `[${dash.join(' ')}] 0 d ` : ''}${n(x1)} ${n(this.y(y1))} m ${n(x2)} ${n(this.y(y2))} l S Q`);
  }
  rect(x: number, y: number, w: number, h: number, o: { fill?: RGB; stroke?: RGB; width?: number }) {
    const op = o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S';
    this.page.push(`q ${o.fill ? `${rgb(o.fill)} rg ` : ''}${o.stroke ? `${rgb(o.stroke)} RG ${n(o.width ?? 0.5)} w ` : ''}${n(x)} ${n(this.y(y + h))} ${n(w)} ${n(h)} re ${op} Q`);
  }
  /** Linha poligonal / polígono (pontos em coordenadas da página). */
  path(pts: [number, number][], o: { stroke?: RGB; fill?: RGB; width?: number; close?: boolean; dash?: number[] }) {
    if (pts.length < 2) return;
    const d = pts.map(([x, y], i) => `${n(x)} ${n(this.y(y))} ${i ? 'l' : 'm'}`).join(' ');
    const op = o.fill && o.stroke ? 'b' : o.fill ? 'f' : o.close ? 's' : 'S';
    this.page.push(
      `q 1 J 1 j ${o.fill ? `${rgb(o.fill)} rg ` : ''}${o.stroke ? `${rgb(o.stroke)} RG ${n(o.width ?? 1)} w ` : ''}${o.dash ? `[${o.dash.join(' ')}] 0 d ` : ''}${d} ${op} Q`,
    );
  }
  circle(cx: number, cy: number, r: number, o: { fill?: RGB; stroke?: RGB; width?: number }) {
    const k = 0.5523 * r;
    const y = this.y(cy);
    const d = `${n(cx + r)} ${n(y)} m ${n(cx + r)} ${n(y + k)} ${n(cx + k)} ${n(y + r)} ${n(cx)} ${n(y + r)} c ${n(cx - k)} ${n(y + r)} ${n(cx - r)} ${n(y + k)} ${n(cx - r)} ${n(y)} c ${n(cx - r)} ${n(y - k)} ${n(cx - k)} ${n(y - r)} ${n(cx)} ${n(y - r)} c ${n(cx + k)} ${n(y - r)} ${n(cx + r)} ${n(y - k)} ${n(cx + r)} ${n(y)} c`;
    const op = o.fill && o.stroke ? 'b' : o.fill ? 'f' : 's';
    this.page.push(`q ${o.fill ? `${rgb(o.fill)} rg ` : ''}${o.stroke ? `${rgb(o.stroke)} RG ${n(o.width ?? 0.5)} w ` : ''}${d} ${op} Q`);
  }
  /** Regista um JPEG; devolve o nome a usar em `image` (null se não for um JPEG RGB/cinzento válido). */
  addJpeg(bytes: Uint8Array): { name: string; width: number; height: number } | null {
    const info = jpegInfo(bytes);
    if (!info) return null;
    this.images.push({ bytes, ...info });
    return { name: `Im${this.images.length}`, width: info.width, height: info.height };
  }
  /** Regista uma imagem em tons de cinzento, 1 byte por píxel. */
  addGray(bytes: Uint8Array, width: number, height: number): { name: string; width: number; height: number } {
    this.images.push({ bytes, width, height, components: 1, raw: true });
    return { name: `Im${this.images.length}`, width, height };
  }
  /** Desenha uma imagem registada no retângulo (x, y = canto superior esquerdo). */
  image(name: string, x: number, y: number, w: number, h: number) {
    this.page.push(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(this.y(y + h))} cm /${name} Do Q`);
  }
  /** Início/fim de uma zona recortada (só o que está dentro do retângulo é desenhado). */
  clipStart(x: number, y: number, w: number, h: number) {
    this.page.push(`q ${n(x)} ${n(this.y(y + h))} ${n(w)} ${n(h)} re W n`);
  }
  clipEnd() {
    this.page.push('Q');
  }

  /** Bytes do ficheiro PDF. */
  build(info: { title: string; author: string; subject?: string; created: Date }): Uint8Array {
    const objs: string[] = [];
    const add = (s: string) => objs.push(s) - 1 + 1; // número do objeto (1-based)
    const catalog = add('');
    const pagesObj = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const imgObjs = this.images.map((im) => {
      // bytes do JPEG como texto latino-1 (1 carácter = 1 byte; ver a conversão no fim)
      let raw = '';
      for (let i = 0; i < im.bytes.length; i += 0x8000) raw += String.fromCharCode(...im.bytes.subarray(i, i + 0x8000));
      return add(
        `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /${im.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8${im.raw ? '' : ' /Filter /DCTDecode'} /Length ${im.bytes.length} >>\nstream\n${raw}\nendstream`,
      );
    });
    const kids: number[] = [];
    for (const content of this.pages) {
      const body = content.join('\n');
      const c = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
      const used = [...new Set([...body.matchAll(/\/Im(\d+) Do/g)].map((m) => Number(m[1])))].filter((k) => k >= 1 && k <= imgObjs.length);
      const xobj = used.length ? ` /XObject << ${used.map((k) => `/Im${k} ${imgObjs[k - 1]} 0 R`).join(' ')} >>` : '';
      kids.push(
        add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${n(this.size.w)} ${n(this.size.h)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${xobj} >> /Contents ${c} 0 R >>`),
      );
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R /Lang (pt-PT) >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    const d = info.created;
    const p = (v: number) => String(v).padStart(2, '0');
    const date = `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    const infoObj = add(`<< /Title ${hexUtf16(info.title)} /Author ${hexUtf16(info.author)}${info.subject ? ` /Subject ${hexUtf16(info.subject)}` : ''} /Producer (RoadMeasure) /CreationDate (${date}) >>`);

    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(out.length);
      out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${infoObj} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return bytes;
  }
}
