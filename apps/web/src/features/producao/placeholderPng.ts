/**
 * Imagem "pendente": o mesmo PNG no catálogo, nas medições, no PDF e no Excel enquanto não houver
 * desenho validado. É gerada aqui (sem canvas) para ser igual em todo o lado e nunca parecer um
 * desenho técnico.
 */
import { crc32 } from '../report/zip';

const FONT: Record<string, number[]> = {
  // 5×7, uma linha por número (bit 4 = esquerda)
  I: [14, 4, 4, 4, 4, 4, 14],
  M: [17, 27, 21, 21, 17, 17, 17],
  A: [14, 17, 17, 31, 17, 17, 17],
  G: [14, 17, 16, 23, 17, 17, 14],
  E: [31, 16, 16, 30, 16, 16, 31],
  P: [30, 17, 17, 30, 16, 16, 16],
  N: [17, 25, 21, 19, 17, 17, 17],
  D: [30, 17, 17, 17, 17, 17, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
};
export const PLACEHOLDER = { width: 160, height: 120 };

/** PNG em tons de cinzento (8 bits), sem compressão. */
export function encodeGrayPng(px: Uint8Array, width: number, height: number): Uint8Array {
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) raw.set(px.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  if (raw.length > 65535) throw new Error('Imagem demasiado grande para um só bloco.');
  let a = 1;
  let b = 0;
  for (const v of raw) {
    a = (a + v) % 65521;
    b = (b + a) % 65521;
  }
  const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const len = raw.length;
  const z = [0x78, 0x01, 1, len & 255, len >> 8, ~len & 255, (~len >> 8) & 255, ...raw, (b >> 8) & 255, b & 255, (a >> 8) & 255, a & 255];
  const chunk = (type: string, data: number[]) => {
    const body = [...type].map((c) => c.charCodeAt(0)).concat(data);
    return [...u32(data.length), ...body, ...u32(crc32(Uint8Array.from(body)))];
  };
  return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [...u32(width), ...u32(height), 8, 0, 0, 0, 0]), ...chunk('IDAT', z), ...chunk('IEND', [])]);
}

/** Píxeis (tons de cinzento) da imagem pendente. */
export function placeholderPixels(): Uint8Array {
  const { width: W, height: H } = PLACEHOLDER;
  const px = new Uint8Array(W * H).fill(236);
  const set = (x: number, y: number, v: number) => x >= 0 && y >= 0 && x < W && y < H && (px[y * W + x] = v);
  // moldura tracejada
  for (let x = 4; x < W - 4; x++) if (x % 10 < 6) for (const y of [4, 5, H - 6, H - 5]) set(x, y, 150);
  for (let y = 4; y < H - 4; y++) if (y % 10 < 6) for (const x of [4, 5, W - 6, W - 5]) set(x, y, 150);
  const write = (s: string, y0: number, k = 3) => {
    const x0 = Math.round((W - s.length * 6 * k + k) / 2);
    [...s].forEach((ch, i) =>
      FONT[ch].forEach((row, r) => {
        for (let c = 0; c < 5; c++) if (row & (16 >> c)) for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) set(x0 + (i * 6 + c) * k + dx, y0 + r * k + dy, 90);
      }),
    );
  };
  write('IMAGEM', 34);
  write('PENDENTE', 65, 2);
  return px;
}

let cache: Uint8Array | null = null;
export const placeholderPng = (): Uint8Array => (cache ??= encodeGrayPng(placeholderPixels(), PLACEHOLDER.width, PLACEHOLDER.height));
