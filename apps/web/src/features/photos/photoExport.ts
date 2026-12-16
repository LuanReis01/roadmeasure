/**
 * Exportação das fotografias (E7): ZIP com os ORIGINAIS intactos, a lista (CSV) e as posições
 * (GeoJSON). É também a cópia de segurança das fotografias (a cópia de segurança JSON das medições
 * não inclui imagens).
 */
import { measureDb, type PhotoRow } from '../measure/db';
import { zipStore, type ZipEntry } from '../report/zip';
import { photosCsv, photosGeoJSON, zipName } from './photoModel';

export async function photosZip(list: PhotoRow[]): Promise<{ zip: Uint8Array; missing: string[] }> {
  const live = list.filter((p) => !p.deletedAt);
  const names = new Map<string, string>();
  const entries: ZipEntry[] = [];
  const missing: string[] = [];
  let n = 0;
  for (const p of live) {
    const f = await measureDb.photoFiles.get(`${p.id}:original`);
    if (!f) {
      missing.push(p.fileName);
      continue;
    }
    const name = zipName(p, ++n);
    names.set(p.id, name);
    entries.push({ name, data: f.bytes });
  }
  const enc = new TextEncoder();
  const listed = live.filter((p) => names.has(p.id));
  entries.push({ name: 'fotografias.csv', data: enc.encode(photosCsv(listed, (p) => names.get(p.id)!)) });
  const gj = photosGeoJSON(listed);
  for (const f of gj.features) f.properties!.ficheiro = names.get(String(f.properties!.id));
  entries.push({ name: 'fotografias.geojson', data: enc.encode(JSON.stringify(gj, null, 1)) });
  entries.push({
    name: 'LEIA-ME.txt',
    data: enc.encode(
      'Fotografias exportadas do RoadMeasure.\r\n' +
        'Os ficheiros são os ORIGINAIS, tal como foram recebidos (SHA-256 na lista).\r\n' +
        'Posição: GPS no momento da fotografia, EXIF, ou indicada depois no mapa ("manual", sem precisão).\r\n' +
        'Estrada e PK são ESTIMADOS pelo motor próprio do RoadMeasure; não são valores oficiais.\r\n',
    ),
  });
  return { zip: zipStore(entries), missing };
}

export async function downloadPhotosZip(list: PhotoRow[], baseName: string) {
  const { zip, missing } = await photosZip(list);
  const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return missing;
}

export async function downloadOriginal(p: PhotoRow) {
  const f = await measureDb.photoFiles.get(`${p.id}:original`);
  if (!f) throw new Error('O original não está neste dispositivo.');
  const url = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: f.mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = p.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
