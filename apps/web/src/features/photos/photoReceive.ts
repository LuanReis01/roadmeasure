/**
 * E7: receber as fotografias dos colegas. Cada membro de um levantamento partilhado lê, no
 * contentor privado `fotografias`, os ficheiros de dados (.json) e as cópias REDUZIDAS (.jpg) que os
 * outros enviaram. O original nunca sai do aparelho de quem tirou a fotografia (D3): aqui fica só a
 * cópia reduzida, e a fotografia é marcada como recebida (sem "Verificar original").
 */
import { measureDb, type LocalProject, type PhotoPlace, type PhotoPosition, type PhotoRow } from '../measure/db';
import { isConnectionError } from '../sync/http';
import type { FileStore } from '../sync/remote';

/** Máximo de fotografias novas descarregadas por sincronização (poupa dados móveis). */
export const PHOTO_RECEIVE_LIMIT = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown, max = 500): string | null => (typeof v === 'string' && v.length <= max ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const id = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null);

function position(v: unknown): PhotoPosition | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const lon = num(o.lon);
  const lat = num(o.lat);
  if (lon == null || lat == null || Math.abs(lon) > 180 || Math.abs(lat) > 90) return null;
  const source = str(o.source, 20);
  return { lon, lat, accuracy: num(o.accuracy), source: (source ?? 'manual') as PhotoPosition['source'], at: str(o.at, 40) ?? '' };
}

function place(v: unknown): PhotoPlace | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const road = str(o.road, 40);
  if (!road) return null;
  const s = o.sentido === 'crescente' || o.sentido === 'decrescente' ? o.sentido : null;
  return { road, pk: num(o.pk), sentido: s, quality: str(o.quality, 40) };
}

/**
 * Dados de uma fotografia recebida, validados campo a campo (nada é aceite às cegas). null se o
 * ficheiro não for uma fotografia válida ou não corresponder ao nome do ficheiro.
 */
export function photoFromRemote(meta: unknown, expectId: string, localProjectId: string, remoteUpdatedAt: string | null): PhotoRow | null {
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as Record<string, unknown>;
  if (m.id !== expectId || !id(m.id)) return null;
  const sha = str(m.sha256, 64);
  const takenAt = str(m.takenAt, 40);
  const fileName = str(m.fileName, 200);
  if (!sha || !/^[0-9a-f]{64}$/.test(sha) || !takenAt || !fileName) return null;
  const red = (m.reduzida ?? {}) as Record<string, unknown>;
  return {
    id: expectId,
    projectId: localProjectId,
    takenAt,
    createdAt: str(m.createdAt, 40) ?? takenAt,
    updatedAt: str(m.updatedAt, 40) ?? takenAt,
    createdBy: str(m.createdBy, 120) ?? '',
    deviceId: str(m.deviceId, 80) ?? '',
    source: m.source === 'importada' ? 'importada' : 'camara',
    fileName,
    mime: str(m.mime, 40) ?? 'image/jpeg',
    size: num(m.size) ?? 0,
    sha256: sha,
    width: num(red.width) ?? num(m.width),
    height: num(red.height) ?? num(m.height),
    position: position(m.position),
    place: place(m.place),
    measurementId: id(m.measurementId),
    elementId: id(m.elementId),
    refId: id(m.refId),
    trackId: id(m.trackId),
    note: str(m.note, 2000) ?? '',
    deletedAt: str(m.deletedAt, 40),
    // já está na base central: não é reenviada por este aparelho
    uploadedAt: remoteUpdatedAt ?? new Date().toISOString(),
    remotePath: str(red.path, 200),
    uploadError: null,
    received: true,
    remoteUpdatedAt,
  };
}

export interface ReceiveReport {
  photosReceived: number;
  photosReceiveFailed: number;
  photosReceiveLeft: number;
}

/**
 * Recebe as fotografias novas (e as alterações das já recebidas) dos levantamentos partilhados.
 * As fotografias deste aparelho nunca são tocadas; uma recebida com alterações locais por enviar
 * também não (o envio trata delas). Uma falha não impede o resto da sincronização.
 */
export async function receivePhotos(files: FileStore, bucket: string, projects: LocalProject[], report: ReceiveReport) {
  if (!files.list) return;
  let budget = PHOTO_RECEIVE_LIMIT;
  for (const p of projects) {
    if (!p.remoteId || p.deletedAt || p.revoked) continue;
    let objects: { name: string; updatedAt: string | null }[];
    try {
      objects = await files.list(bucket, p.remoteId);
    } catch (e) {
      report.photosReceiveFailed++;
      if (isConnectionError(e)) throw e; // sem ligação não vale a pena tentar o resto
      continue;
    }
    const jpgs = new Set(objects.filter((o) => o.name.endsWith('.jpg')).map((o) => o.name.slice(0, -4)));
    for (const o of objects) {
      if (!o.name.endsWith('.json')) continue;
      const pid = o.name.slice(0, -5);
      if (!UUID.test(pid) || !jpgs.has(pid)) continue;
      const cur = await measureDb.photos.get(pid);
      if (cur && !cur.received) continue; // fotografia deste aparelho
      if (cur && (cur.remoteUpdatedAt ?? '') >= (o.updatedAt ?? '') && o.updatedAt) continue; // sem novidades
      if (cur && !cur.uploadedAt) continue; // alterada aqui e ainda por enviar: não sobrepõe
      if (!cur && budget <= 0) {
        report.photosReceiveLeft++;
        continue;
      }
      try {
        const meta = JSON.parse(new TextDecoder().decode(await files.get(bucket, `${p.remoteId}/${pid}.json`)));
        const row = photoFromRemote(meta, pid, p.id, o.updatedAt);
        if (!row) {
          report.photosReceiveFailed++;
          continue;
        }
        if (cur) {
          await measureDb.photos.put(row);
        } else {
          const bytes = await files.get(bucket, `${p.remoteId}/${pid}.jpg`);
          await measureDb.transaction('rw', [measureDb.photos, measureDb.photoFiles], async () => {
            await measureDb.photoFiles.put({ id: `${pid}:reduzida`, photoId: pid, kind: 'reduzida', mime: 'image/jpeg', bytes, width: row.width, height: row.height });
            await measureDb.photos.put(row);
          });
          budget--;
        }
        report.photosReceived++;
      } catch (e) {
        report.photosReceiveFailed++;
        if (isConnectionError(e)) throw e;
      }
    }
  }
}
