/**
 * Leitura mínima de EXIF em JPEG (E7), sem dependências: posição GPS, precisão declarada, hora da
 * fotografia, orientação, dimensões e aparelho. Só lê — o ficheiro nunca é alterado.
 *
 * Um EXIF inválido ou incompleto não dá erro: os campos que não se conseguem ler ficam ausentes
 * (nunca são inventados).
 */

export interface ExifInfo {
  lat?: number;
  lon?: number;
  /** GPSHPositioningError (m), se o aparelho o gravou. */
  accuracy?: number;
  /** Hora da posição GPS (UTC), se gravada. */
  gpsAt?: string;
  /** DateTimeOriginal: "AAAA-MM-DDTHH:MM:SS", com o fuso (OffsetTimeOriginal) se existir. */
  takenAt?: string;
  orientation?: number;
  width?: number;
  height?: number;
  make?: string;
  model?: string;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

class Tiff {
  constructor(
    private v: DataView,
    private base: number,
    private le: boolean,
  ) {}
  u16 = (o: number) => this.v.getUint16(this.base + o, this.le);
  u32 = (o: number) => this.v.getUint32(this.base + o, this.le);
  i32 = (o: number) => this.v.getInt32(this.base + o, this.le);
  get length() {
    return this.v.byteLength - this.base;
  }

  /** Lê um IFD: tag → valores (números ou texto). */
  ifd(off: number): Map<number, number[] | string> {
    const out = new Map<number, number[] | string>();
    if (off <= 0 || off + 2 > this.length) return out;
    const n = this.u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      if (e + 12 > this.length) break;
      const tag = this.u16(e);
      const type = this.u16(e + 2);
      const count = this.u32(e + 4);
      const size = TYPE_SIZE[type];
      if (!size || count > 1e5) continue;
      const total = size * count;
      const at = total <= 4 ? e + 8 : this.u32(e + 8);
      if (at + total > this.length) continue;
      if (type === 2 || type === 7) {
        let s = '';
        for (let k = 0; k < count; k++) {
          const ch = this.v.getUint8(this.base + at + k);
          if (ch === 0) break;
          s += String.fromCharCode(ch);
        }
        out.set(tag, type === 2 ? s.trim() : s);
        continue;
      }
      const vals: number[] = [];
      for (let k = 0; k < count; k++) {
        const p = at + k * size;
        if (type === 1) vals.push(this.v.getUint8(this.base + p));
        else if (type === 3) vals.push(this.u16(p));
        else if (type === 4) vals.push(this.u32(p));
        else if (type === 9) vals.push(this.i32(p));
        else if (type === 5) vals.push(this.u32(p + 4) ? this.u32(p) / this.u32(p + 4) : NaN);
        else if (type === 10) vals.push(this.i32(p + 4) ? this.i32(p) / this.i32(p + 4) : NaN);
      }
      out.set(tag, vals);
    }
    return out;
  }
}

const num = (m: Map<number, number[] | string>, tag: number): number | undefined => {
  const v = m.get(tag);
  return Array.isArray(v) && Number.isFinite(v[0]) ? v[0] : undefined;
};
const str = (m: Map<number, number[] | string>, tag: number): string | undefined => {
  const v = m.get(tag);
  return typeof v === 'string' && v ? v : undefined;
};

function dms(v: number[] | string | undefined): number | undefined {
  if (!Array.isArray(v) || v.length < 3 || !v.slice(0, 3).every(Number.isFinite)) return undefined;
  return v[0] + v[1] / 60 + v[2] / 3600;
}

/** "2027:03:01 10:20:30" → "2027-03-01T10:20:30" (null se não for uma data válida). */
function exifDate(s: string | undefined): string | undefined {
  const m = s?.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m || m[1] === '0000') return undefined;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
}

/** Localiza o bloco TIFF do EXIF (segmento APP1 "Exif\0\0") num JPEG. */
function findTiff(bytes: Uint8Array): Tiff | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4 || v.getUint16(0) !== 0xffd8) return null;
  let o = 2;
  while (o + 4 <= bytes.length) {
    if (bytes[o] !== 0xff) return null;
    const marker = bytes[o + 1];
    if (marker === 0xda || marker === 0xd9) return null; // início da imagem / fim: não há EXIF
    const len = v.getUint16(o + 2);
    if (len < 2) return null;
    if (marker === 0xe1 && o + 10 <= bytes.length && String.fromCharCode(...bytes.subarray(o + 4, o + 10)) === 'Exif\0\0') {
      const base = o + 10;
      if (base + 8 > bytes.length) return null;
      const order = v.getUint16(base);
      if (order !== 0x4949 && order !== 0x4d4d) return null;
      const t = new Tiff(new DataView(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, o + 2 + len)), base, order === 0x4949);
      return t.u16(2) === 42 ? t : null;
    }
    o += 2 + len;
  }
  return null;
}

export function readExif(bytes: Uint8Array): ExifInfo {
  try {
    const t = findTiff(bytes);
    if (!t) return {};
    const out: ExifInfo = {};
    const ifd0 = t.ifd(t.u32(4));
    const exif = t.ifd(num(ifd0, 0x8769) ?? 0);
    const gps = t.ifd(num(ifd0, 0x8825) ?? 0);

    const o = num(ifd0, 0x0112);
    if (o && o >= 1 && o <= 8) out.orientation = o;
    const make = str(ifd0, 0x010f);
    const model = str(ifd0, 0x0110);
    if (make) out.make = make;
    if (model) out.model = model;
    const w = num(exif, 0xa002);
    const h = num(exif, 0xa003);
    if (w && h) {
      out.width = w;
      out.height = h;
    }
    const taken = exifDate(str(exif, 0x9003) ?? str(ifd0, 0x0132));
    if (taken) {
      const off = str(exif, 0x9011);
      out.takenAt = taken + (off && /^[+-]\d{2}:\d{2}$/.test(off) ? off : '');
    }

    let lat = dms(gps.get(2));
    let lon = dms(gps.get(4));
    if (lat !== undefined && lon !== undefined && !(lat === 0 && lon === 0)) {
      if (str(gps, 1)?.toUpperCase() === 'S') lat = -lat;
      if (str(gps, 3)?.toUpperCase() === 'W') lon = -lon;
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        out.lat = lat;
        out.lon = lon;
        const acc = num(gps, 0x1f);
        if (acc !== undefined && acc > 0 && acc < 1e5) out.accuracy = acc;
        const ds = str(gps, 0x1d)?.match(/^(\d{4}):(\d{2}):(\d{2})/);
        const ts = gps.get(7);
        if (ds && Array.isArray(ts) && ts.length >= 3 && ts.every(Number.isFinite)) {
          const d = Date.UTC(+ds[1], +ds[2] - 1, +ds[3], ts[0], ts[1], Math.floor(ts[2]));
          if (Number.isFinite(d)) out.gpsAt = new Date(d).toISOString();
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}
