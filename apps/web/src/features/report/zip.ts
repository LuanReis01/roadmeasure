/**
 * Arquivo ZIP mínimo (sem compressão — método "stored"), suficiente para ficheiros .xlsx e para a cópia
 * de segurança (ZipBuilder/readZip: um ficheiro de cada vez, para as fotografias não ocuparem a memória).
 * Sem bibliotecas. Datas fixas no formato DOS a partir da data indicada.
 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const dosStamp = (when: Date) => ({
  time: ((when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)) & 0xffff,
  date: (((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()) & 0xffff,
});

export function zipStore(entries: ZipEntry[], when = new Date()): Uint8Array {
  const z = new ZipBuilder(when);
  return concat([...entries.flatMap((e) => z.entry(e)), z.end()]);
}

/** Um ZIP feito ficheiro a ficheiro: `entry` devolve os bytes de cada um e `end` o índice final. */
export class ZipBuilder {
  private centrals: Uint8Array[] = [];
  private offset = 0;
  private readonly stamp: { time: number; date: number };
  constructor(when = new Date()) {
    this.stamp = dosStamp(when);
  }

  entry(e: ZipEntry): Uint8Array[] {
    const { time: dosTime, date: dosDate } = this.stamp;
    const name = new TextEncoder().encode(e.name);
    const crc = crc32(e.data);
    const size = e.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true); // versão necessária
    lh.setUint16(6, 0x0800, true); // nomes em UTF-8
    lh.setUint16(8, 0, true); // stored
    lh.setUint16(10, dosTime, true);
    lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, size, true);
    lh.setUint32(22, size, true);
    lh.setUint16(26, name.length, true);
    lh.setUint16(28, 0, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true);
    ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, size, true);
    ch.setUint32(24, size, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, this.offset, true);
    this.centrals.push(concat([new Uint8Array(ch.buffer), name]));
    this.offset += 30 + name.length + size;
    // limites do formato (sem as extensões ZIP64)
    if (this.offset > 0xffffffff || this.centrals.length > 0xffff) throw new Error('Demasiados dados para um só ficheiro (máximo 4 GB).');
    return [new Uint8Array(lh.buffer), name, e.data];
  }

  end(): Uint8Array {
    const central = concat(this.centrals);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.centrals.length, true);
    end.setUint16(10, this.centrals.length, true);
    end.setUint32(12, central.length, true);
    end.setUint32(16, this.offset, true);
    return concat([central, new Uint8Array(end.buffer)]);
  }
}

/** Índice de um ZIP "stored" em disco: nome → leitura (com verificação) só desse ficheiro. */
export async function readZip(file: Blob): Promise<Map<string, () => Promise<Uint8Array>>> {
  const out = new Map<string, () => Promise<Uint8Array>>();
  const bytes = async (from: number, to: number) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  const dec = new TextDecoder();
  let p = 0;
  while (p + 30 <= file.size) {
    const h = await bytes(p, p + 30);
    const dv = new DataView(h.buffer);
    if (dv.getUint32(0, true) !== 0x04034b50) break;
    if (dv.getUint16(8, true) !== 0 || dv.getUint16(6, true) & 8) throw new Error('O ficheiro ZIP foi comprimido por outro programa. Use a cópia original, sem a abrir nem voltar a comprimir.');
    const crc = dv.getUint32(14, true);
    const size = dv.getUint32(18, true);
    const nl = dv.getUint16(26, true);
    const from = p + 30 + nl + dv.getUint16(28, true);
    const name = dec.decode(await bytes(p + 30, p + 30 + nl));
    if (from + size > file.size) throw new Error('O ficheiro está incompleto (a transferência pode ter sido interrompida).');
    out.set(name, async () => {
      const data = await bytes(from, from + size);
      if (crc32(data) !== crc) throw new Error(`O ficheiro está danificado em ${name}.`);
      return data;
    });
    p = from + size;
  }
  return out;
}

/** Leitura de um ZIP "stored" (usada nos testes para confirmar o conteúdo). */
export function unzipStore(zip: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const out = new Map<string, Uint8Array>();
  let p = 0;
  const dec = new TextDecoder();
  while (p + 4 <= zip.length && dv.getUint32(p, true) === 0x04034b50) {
    const method = dv.getUint16(p + 8, true);
    const crc = dv.getUint32(p + 14, true);
    const size = dv.getUint32(p + 18, true);
    const nl = dv.getUint16(p + 26, true);
    const xl = dv.getUint16(p + 28, true);
    const name = dec.decode(zip.subarray(p + 30, p + 30 + nl));
    const data = zip.subarray(p + 30 + nl + xl, p + 30 + nl + xl + size);
    if (method !== 0) throw new Error(`método de compressão ${method} não suportado`);
    if (crc32(data) !== crc) throw new Error(`CRC inválido em ${name}`);
    out.set(name, data);
    p += 30 + nl + xl + size;
  }
  return out;
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}
