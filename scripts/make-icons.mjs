/**
 * Gera os ícones da aplicação instalável (apps/web/public/icons) sem bibliotecas de imagem:
 * desenho vetorial simples (estrada em perspetiva, eixo tracejado, régua de medição) rasterizado
 * com 4×4 amostras por píxel e gravado em PNG (zlib do Node).
 *   node scripts/make-icons.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = 'apps/web/public/icons';
const BG = [15, 23, 42]; // slate-900
const ROAD = [71, 85, 105]; // slate-600
const EDGE = [226, 232, 240]; // slate-200
const AXIS = [250, 204, 21]; // amarelo
const RULER = [56, 189, 248]; // sky-400

// formas em coordenadas 0..1 (y para baixo)
const poly = (pts) => (x, y) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const roundRect = (r) => (x, y) => {
  const dx = Math.max(r - x, x - (1 - r), 0);
  const dy = Math.max(r - y, y - (1 - r), 0);
  return dx * dx + dy * dy <= r * r;
};

function shapes(pad) {
  // pad: margem (ícone "maskable" precisa de zona segura)
  const s = (v) => pad + v * (1 - 2 * pad);
  const P = (pts) => poly(pts.map(([x, y]) => [s(x), s(y)]));
  const out = [
    [P([[0.36, 0.12], [0.64, 0.12], [0.92, 0.9], [0.08, 0.9]]), ROAD],
    [P([[0.36, 0.12], [0.375, 0.12], [0.12, 0.9], [0.08, 0.9]]), EDGE],
    [P([[0.625, 0.12], [0.64, 0.12], [0.92, 0.9], [0.88, 0.9]]), EDGE],
  ];
  // tracejado do eixo (mais largo em baixo)
  for (const [a, b] of [[0.14, 0.24], [0.33, 0.46], [0.56, 0.72]]) {
    const w = (t) => 0.008 + 0.02 * t;
    out.push([P([[0.5 - w(a), a], [0.5 + w(a), a], [0.5 + w(b), b], [0.5 - w(b), b]]), AXIS]);
  }
  // régua de medição: traço com extremidades
  out.push([P([[0.18, 0.79], [0.82, 0.79], [0.82, 0.82], [0.18, 0.82]]), RULER]);
  out.push([P([[0.17, 0.74], [0.2, 0.74], [0.2, 0.87], [0.17, 0.87]]), RULER]);
  out.push([P([[0.8, 0.74], [0.83, 0.74], [0.83, 0.87], [0.8, 0.87]]), RULER]);
  return out;
}

function render(size, { pad = 0.08, rounded = true } = {}) {
  const sh = shapes(pad);
  const bg = rounded ? roundRect(0.2) : () => true;
  const px = Buffer.alloc(size * size * 4);
  const N = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const u = (x + (sx + 0.5) / N) / size;
          const v = (y + (sy + 0.5) / N) / size;
          if (!bg(u, v)) continue;
          let c = BG;
          for (const [f, col] of sh) if (f(u, v)) c = col;
          r += c[0]; g += c[1]; b += c[2]; a += 255;
        }
      }
      const n = N * N;
      const k = (y * size + x) * 4;
      const cov = a / 255;
      px[k] = cov ? Math.round(r / cov) : 0;
      px[k + 1] = cov ? Math.round(g / cov) : 0;
      px[k + 2] = cov ? Math.round(b / cov) : 0;
      px[k + 3] = Math.round(a / n);
    }
  }
  return png(size, px);
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bits
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/icon-192.png`, render(192));
writeFileSync(`${OUT}/icon-512.png`, render(512));
// "maskable": fundo cheio e desenho dentro da zona segura (80 % central)
writeFileSync(`${OUT}/maskable-512.png`, render(512, { pad: 0.18, rounded: false }));
// iOS (ecrã principal): fundo cheio, o sistema arredonda os cantos
writeFileSync(`${OUT}/apple-touch-icon.png`, render(180, { pad: 0.1, rounded: false }));
writeFileSync(`${OUT}/favicon-32.png`, render(32, { pad: 0.02 }));
console.log('Ícones gerados em', OUT);
