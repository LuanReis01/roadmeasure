/**
 * Ficheiro das posições GPS de um percurso (base central, contentor "gps-percursos"):
 * JSON comprimido (gzip) com TODAS as posições recebidas — aceites e rejeitadas, com o motivo —
 * e as decisões da revisão (excluir/incluir, mover com a posição original, pontos acrescentados).
 * E4: inclui também o histórico das edições (`edits`, campo opcional: ficheiros antigos não o têm,
 * e versões anteriores da aplicação ignoram-no — por isso a versão do formato não muda).
 */
import type { TrackEditRow, TrackPointRow, TrackRow } from '../measure/db';

export const RAW_FORMAT = 'roadmeasure-percurso-gps';
export const RAW_VERSION = 1;
export const RAW_BUCKET = 'gps-percursos';
export const RAW_MIME = 'application/gzip';

export interface RawTrackFile {
  format: typeof RAW_FORMAT;
  version: number;
  exportedAt: string;
  track: Pick<TrackRow, 'id' | 'name' | 'mode' | 'status' | 'opts' | 'includeGaps' | 'startedAt' | 'endedAt' | 'createdBy' | 'deviceId' | 'rev'>;
  points: Omit<TrackPointRow, 'id'>[];
  edits?: TrackEditRow[];
}

export const rawPath = (remoteProjectId: string, trackId: string) => `${remoteProjectId}/${trackId}.json.gz`;

export async function pipe(bytes: Uint8Array, t: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(t);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodeRaw(t: TrackRow, points: TrackPointRow[], edits: TrackEditRow[] = []): Promise<Uint8Array> {
  const file: RawTrackFile = {
    format: RAW_FORMAT,
    version: RAW_VERSION,
    exportedAt: new Date().toISOString(),
    track: { id: t.id, name: t.name, mode: t.mode, status: t.status, opts: t.opts, includeGaps: t.includeGaps, startedAt: t.startedAt, endedAt: t.endedAt, createdBy: t.createdBy, deviceId: t.deviceId, rev: t.rev },
    points: points.map(({ id: _id, ...p }) => p),
    edits,
  };
  return pipe(new TextEncoder().encode(JSON.stringify(file)), new CompressionStream('gzip'));
}

export async function decodeRaw(bytes: Uint8Array): Promise<RawTrackFile> {
  const f = JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip')))) as RawTrackFile;
  if (f?.format !== RAW_FORMAT || !Array.isArray(f.points)) throw new Error('O ficheiro não é um percurso GPS do RoadMeasure.');
  if (f.version > RAW_VERSION) throw new Error('Percurso gravado por uma versão mais recente do RoadMeasure.');
  return f;
}
