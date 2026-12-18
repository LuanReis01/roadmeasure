/** Leitura de um ZIP no navegador (para Shapefile). Só "guardado" e "deflate"; sem cifra nem ZIP64. */
const MAX_OUT = 500_000_000;

export async function unzip(buf: ArrayBuffer): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const v = new DataView(buf);
  let end = buf.byteLength - 22;
  const stop = Math.max(0, end - 65_535);
  while (end >= stop && end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < stop || end < 0) throw new Error('O ficheiro não é um ZIP válido.');
  const n = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array<ArrayBuffer>>();
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP danificado.');
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const full = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (name.endsWith('/') || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
    if (flags & 1) throw new Error('O ZIP está protegido por palavra-passe.');
    if ((total += full) > MAX_OUT) throw new Error('O ZIP é demasiado grande.');
    const at = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = new Uint8Array(buf, at, size);
    if (method === 0) out.set(name, data.slice());
    else if (method === 8) out.set(name, new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()));
    else throw new Error('Compressão do ZIP não suportada.');
  }
  return out;
}
