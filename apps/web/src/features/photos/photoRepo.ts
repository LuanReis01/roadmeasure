/**
 * Fotografias georreferenciadas (E7) na base local.
 *
 * - O ORIGINAL é guardado exatamente como foi recebido (bytes + SHA-256) e nunca é alterado nem
 *   apagado automaticamente (decisão D3). "Eliminar" só marca a fotografia como eliminada.
 * - A cópia reduzida (≤ 1600 px, JPEG) serve as miniaturas e a cópia na base central.
 * - A posição vem do GPS (fotografia tirada na aplicação, posição com ≤ 30 s) ou do EXIF
 *   (importada). Sem posição, o técnico pode indicá-la depois no mapa ("localização posterior");
 *   uma posição de GPS/EXIF nunca é substituída.
 * - Estrada e PK são ESTIMADOS pelo motor próprio — nunca apresentados como oficiais.
 */
import { measureDb, type PhotoFileRow, type PhotoPlace, type PhotoRow } from '../measure/db';
import { assertWritable } from '../measure/projects';
import { deviceId, userName } from '../pk/identity';
import { readExif } from './exif';
import { MAX_ORIGINAL_BYTES, choosePosition, travelDirection, type FixLike } from './photoModel';

/** Estrada/PK no local (o motor de PK, injetado para não depender do mapa). */
export type PlaceFinder = (lonLat: [number, number]) => { road: string; pk: number | null; increasingBearing: number | null; quality: string | null } | null;
/** Gera a cópia reduzida (no navegador, por canvas); null se não for possível. */
export type Reducer = (bytes: Uint8Array, mime: string) => Promise<{ bytes: Uint8Array; width: number; height: number; srcWidth: number; srcHeight: number } | null>;

export interface AddPhotoInput {
  projectId: string;
  bytes: Uint8Array;
  mime: string;
  fileName: string;
  source: 'camara' | 'importada';
  fix?: FixLike | null;
  findPlace?: PlaceFinder;
  reduce?: Reducer;
  now?: number;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function place(findPlace: PlaceFinder | undefined, lonLat: [number, number], heading: number | null): PhotoPlace | null {
  if (!findPlace) return null;
  try {
    const r = findPlace(lonLat);
    if (!r) return null;
    return { road: r.road, pk: r.pk, quality: r.quality, sentido: travelDirection(heading, r.increasingBearing) };
  } catch {
    return null;
  }
}

/** Data/hora do EXIF ("AAAA-MM-DDTHH:MM:SS[±hh:mm]") para ISO; sem fuso, é hora local do aparelho. */
function exifTime(s: string | undefined): string | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function addPhoto(input: AddPhotoInput): Promise<PhotoRow> {
  const { bytes, mime } = input;
  if (!mime.startsWith('image/')) throw new Error(`"${input.fileName}" não é uma imagem.`);
  if (!bytes.length) throw new Error(`"${input.fileName}" está vazio.`);
  if (bytes.length > MAX_ORIGINAL_BYTES) throw new Error(`"${input.fileName}" tem mais de ${MAX_ORIGINAL_BYTES / 1024 / 1024} MB.`);
  await assertWritable(input.projectId);
  const now = input.now ?? Date.now();
  const iso = new Date(now).toISOString();
  const exif = mime === 'image/jpeg' ? readExif(bytes) : {};
  const position = choosePosition(input.source, input.fix ?? null, exif, now);
  const heading = position?.source === 'gps' ? (input.fix?.heading ?? null) : null;
  const sha256 = await sha256Hex(bytes);
  let reduced: Awaited<ReturnType<Reducer>> = null;
  try {
    reduced = input.reduce ? await input.reduce(bytes, mime) : null;
  } catch {
    reduced = null; // sem cópia reduzida: o original continua guardado
  }
  const id = crypto.randomUUID();
  const row: PhotoRow = {
    id,
    projectId: input.projectId,
    takenAt: (input.source === 'importada' ? exifTime(exif.takenAt) : null) ?? iso,
    createdAt: iso,
    updatedAt: iso,
    createdBy: userName() || '—',
    deviceId: deviceId(),
    source: input.source,
    fileName: input.fileName || `fotografia-${iso.slice(0, 19).replace(/[-:]/g, '')}.jpg`,
    mime,
    size: bytes.length,
    sha256,
    width: reduced?.srcWidth ?? exif.width ?? null,
    height: reduced?.srcHeight ?? exif.height ?? null,
    position,
    place: position ? place(input.findPlace, [position.lon, position.lat], heading) : null,
    measurementId: null,
    refId: null,
    trackId: null,
    note: '',
    deletedAt: null,
    uploadedAt: null,
    remotePath: null,
    uploadError: null,
  };
  const files: PhotoFileRow[] = [{ id: `${id}:original`, photoId: id, kind: 'original', mime, bytes, width: row.width, height: row.height }];
  if (reduced) files.push({ id: `${id}:reduzida`, photoId: id, kind: 'reduzida', mime: 'image/jpeg', bytes: reduced.bytes, width: reduced.width, height: reduced.height });
  await measureDb.transaction('rw', measureDb.photos, measureDb.photoFiles, measureDb.projects, async () => {
    await assertWritable(input.projectId);
    await measureDb.photos.add(row);
    await measureDb.photoFiles.bulkAdd(files);
  });
  return row;
}

async function editPhoto(id: string, fn: (p: PhotoRow) => Partial<PhotoRow>): Promise<PhotoRow> {
  return measureDb.transaction('rw', measureDb.photos, measureDb.projects, async () => {
    const p = await measureDb.photos.get(id);
    if (!p) throw new Error('Fotografia inexistente.');
    await assertWritable(p.projectId);
    const patch = { ...fn(p), updatedAt: new Date().toISOString(), uploadedAt: null };
    await measureDb.photos.update(id, patch);
    return { ...p, ...patch };
  });
}

/** Localização posterior: só para fotografias sem posição (ou já indicadas à mão). */
export function setManualLocation(id: string, lonLat: [number, number], findPlace?: PlaceFinder): Promise<PhotoRow> {
  return editPhoto(id, (p) => {
    if (p.position && p.position.source !== 'manual') throw new Error('Esta fotografia já tem a posição do GPS/EXIF, que não é substituída.');
    return { position: { lon: lonLat[0], lat: lonLat[1], accuracy: null, source: 'manual', at: new Date().toISOString() }, place: place(findPlace, lonLat, null) };
  });
}

export function clearManualLocation(id: string): Promise<PhotoRow> {
  return editPhoto(id, (p) => {
    if (p.position?.source !== 'manual') throw new Error('Só a localização indicada à mão pode ser retirada.');
    return { position: null, place: null };
  });
}

export function updatePhotoInfo(id: string, info: Partial<Pick<PhotoRow, 'measurementId' | 'refId' | 'trackId' | 'elementId' | 'note'>>): Promise<PhotoRow> {
  if (info.note !== undefined && info.note.length > 2000) throw new Error('Nota demasiado longa (máx. 2000 caracteres).');
  return editPhoto(id, () => info);
}

/** Elimina (só marca): o original fica guardado e a fotografia pode ser reposta. */
export function deletePhoto(id: string): Promise<PhotoRow> {
  return editPhoto(id, () => ({ deletedAt: new Date().toISOString() }));
}

export function restorePhoto(id: string): Promise<PhotoRow> {
  return editPhoto(id, () => ({ deletedAt: null }));
}

export async function photoBytes(id: string, kind: 'original' | 'reduzida' = 'original'): Promise<PhotoFileRow | undefined> {
  return measureDb.photoFiles.get(`${id}:${kind}`);
}

/** Confirma que o original guardado é exatamente o recebido (SHA-256). */
export async function verifyOriginal(id: string): Promise<boolean> {
  const p = await measureDb.photos.get(id);
  const f = await photoBytes(id, 'original');
  return !!p && !!f && (await sha256Hex(f.bytes)) === p.sha256;
}

export async function listPhotos(projectId: string): Promise<PhotoRow[]> {
  const all = await measureDb.photos.where('projectId').equals(projectId).toArray();
  return all.sort((a, b) => b.takenAt.localeCompare(a.takenAt));
}
