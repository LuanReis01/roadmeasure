/**
 * Ficheiro da cópia de segurança: um ZIP com `dados.json` (backup.ts), as fotografias, as referências de
 * PK e os conjuntos de PK importados. Tudo se faz no aparelho; nada é enviado.
 */
import { pkDb, saveDataset } from '../pk/db';
import { exportPackage, importPackage } from '../pk/refsDb';
import type { SyncPackage } from '../pk/refsModel';
import { readZip, ZipBuilder } from '../report/zip';
import { decodeDataset, encodeDataset } from '../sync/datasetShare';
import { measureDb } from '../measure/db';
import { exportBackup, importBackup, type MeasureBackup, type PhotoFileInfo, type ProjFileInfo, type RestoreResult } from './backup';

const DATA = 'dados.json';
const REFS = 'referencias-pk.json';
const DATASETS = /^conjuntos-pk\/(.+)\.json\.gz$/;
const DATASET_STATE = 'conjuntos-pk/estado.json';
const originalName = (id: string) => `conjuntos-pk/${id}.original`;
const photoName = (f: Pick<PhotoFileInfo, 'photoId' | 'kind' | 'mime'>) => `fotografias/${f.photoId}-${f.kind}.${f.mime === 'image/png' ? 'png' : f.mime === 'image/jpeg' ? 'jpg' : 'img'}`;
const docName = (f: Pick<ProjFileInfo, 'projectId' | 'hash'>) => `documentos/${f.projectId}-${f.hash}`;
const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const parse = <T>(b: Uint8Array) => JSON.parse(new TextDecoder().decode(b)) as T;

export interface BackupSummary {
  blob: Blob;
  fileName: string;
  data: MeasureBackup;
  refs: number;
  datasets: number;
}

/** Espaço das fotografias guardadas neste aparelho (sem as ler todas de uma vez). */
export async function photosSize(): Promise<{ count: number; bytes: number }> {
  let bytes = 0;
  await measureDb.photoFiles.each((f) => void (bytes += f.bytes.byteLength));
  return { count: await measureDb.photos.count(), bytes };
}

export async function createBackupFile(o: { photos: boolean }): Promise<BackupSummary> {
  const data = await exportBackup({ photos: o.photos });
  const zip = new ZipBuilder();
  const parts: Blob[] = [];
  // cada ficheiro passa logo a Blob: o navegador guarda-o fora da memória da página
  const add = (name: string, bytes: Uint8Array) => void parts.push(new Blob(zip.entry({ name, data: bytes }) as BlobPart[]));
  add(DATA, json(data));
  const refs = await exportPackage();
  add(REFS, json(refs));
  // os recebidos de um projeto não vão: voltam sozinhos a quem tem acesso
  const datasets = (await pkDb.datasets.toArray()).filter((d) => !d.received);
  for (const d of datasets) {
    add(`conjuntos-pk/${d.id}.json.gz`, await encodeDataset(d.id));
    const original = await pkDb.files.get(d.id);
    if (original) add(originalName(d.id), new Uint8Array(await original.blob.arrayBuffer()));
  }
  if (datasets.length) add(DATASET_STATE, json(Object.fromEntries(datasets.map((d) => [d.id, { enabled: d.enabled, preferred: !!d.preferred }]))));
  for (const f of data.photoFiles ?? []) {
    const row = await measureDb.photoFiles.get(f.id);
    if (row) add(photoName(f), row.bytes);
  }
  for (const f of data.projFiles ?? []) {
    const row = await measureDb.projFiles.get(f.id);
    if (row) add(docName(f), row.bytes);
  }
  parts.push(new Blob([zip.end() as BlobPart]));
  return { blob: new Blob(parts, { type: 'application/zip' }), fileName: `roadmeasure-copia-${data.exportedAt.slice(0, 10)}.zip`, data, refs: refs.refs.length, datasets: datasets.length };
}

export interface RestoreSummary extends RestoreResult {
  refsAdded: number;
  datasetsAdded: number;
}

/** Repõe uma cópia (.zip) ou uma das antigas (.json). Nada é apagado. */
export async function restoreBackupFile(file: Blob): Promise<RestoreSummary> {
  const isZip = new TextDecoder().decode(await file.slice(0, 2).arrayBuffer()) === 'PK';
  if (!isZip) {
    let old: unknown;
    try {
      old = JSON.parse(await file.text());
    } catch {
      throw new Error('O ficheiro não é uma cópia de segurança do RoadMeasure.');
    }
    return { ...(await importBackup(old)), refsAdded: 0, datasetsAdded: 0 };
  }
  const zip = await readZip(file);
  const data = await zip.get(DATA)?.();
  if (!data) throw new Error('O ficheiro não é uma cópia de segurança do RoadMeasure.');
  const r = await importBackup(parse(data), async (f) => (await zip.get(photoName(f))?.()) ?? null, { docBytes: async (f) => (await zip.get(docName(f))?.()) ?? null });
  const refs = await zip.get(REFS)?.();
  const merged = refs ? await importPackage(parse<SyncPackage>(refs)) : null;
  const states = await zip.get(DATASET_STATE)?.();
  const state = states ? parse<Record<string, { enabled: boolean; preferred: boolean }>>(states) : {};
  let datasetsAdded = 0;
  for (const [name, read] of zip) {
    const id = DATASETS.exec(name)?.[1];
    if (!id || (await pkDb.datasets.get(id))) continue;
    const { dataset, markers, axes } = await decodeDataset(await read(), id);
    // desligado se o mesmo ficheiro já cá estiver importado, para não haver marcas repetidas
    const same = !!dataset.fileHash && (await pkDb.datasets.filter((d) => d.enabled && d.fileHash === dataset.fileHash).count()) > 0;
    const original = await zip.get(originalName(id))?.();
    const file = original ? new File([original as BlobPart], dataset.fileName || dataset.name) : null;
    // `replaces` só depois: guardar uma versão nova desligaria a anterior
    await saveDataset({ ...dataset, replaces: null, enabled: !same && (state[id]?.enabled ?? true), preferred: !same && (state[id]?.preferred ?? false) }, markers, axes, file);
    if (dataset.replaces) await pkDb.datasets.update(id, { replaces: dataset.replaces });
    datasetsAdded++;
  }
  return { ...r, refsAdded: merged?.added ?? 0, datasetsAdded };
}
