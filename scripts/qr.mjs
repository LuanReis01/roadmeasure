// Gera o código QR (SVG, para imprimir) de um endereço da aplicação.
// Uso: node scripts/qr.mjs https://luanreis01.github.io/roadmeasure/ docs/acesso/qr-roadmeasure.svg
// Sem serviços externos: usa a mesma biblioteca da aplicação (qrcode-generator, MIT).
import { writeFileSync } from 'node:fs';
import qrcode from 'qrcode-generator';

const [url, out] = process.argv.slice(2);
if (!url || !out || !/^https?:\/\//.test(url)) {
  console.error('Uso: node scripts/qr.mjs <endereço https://…> <ficheiro.svg>');
  process.exit(1);
}
const qr = qrcode(0, 'M');
qr.addData(url, 'Byte');
qr.make();
const m = qr.getModuleCount();
const n = m + 8; // margem de 4 módulos (norma)
let d = '';
for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n + 6}" width="600" height="${Math.round((600 * (n + 6)) / n)}" shape-rendering="crispEdges">
<title>RoadMeasure: ${url}</title>
<rect width="${n}" height="${n + 6}" fill="#fff"/><path d="${d}" fill="#000"/>
<text x="${n / 2}" y="${n + 2.5}" font-family="Arial, sans-serif" font-size="2.4" text-anchor="middle" fill="#000">RoadMeasure</text>
<text x="${n / 2}" y="${n + 5}" font-family="Arial, sans-serif" font-size="1.6" text-anchor="middle" fill="#333">${url.replace(/^https?:\/\//, '')}</text>
</svg>
`;
writeFileSync(out, svg);
console.log(`QR ${m}×${m} módulos → ${out}`);
