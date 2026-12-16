/**
 * Regras das fotografias georreferenciadas (E7), sem acesso à base: escolha da posição, sentido da
 * marcha, dimensões da cópia reduzida, textos e exportação (GeoJSON/CSV).
 */
import type { FeatureCollection, Point } from 'geojson';
import type { PhotoPosition, PhotoRow } from '../measure/db';
import type { ExifInfo } from './exif';
import { formatPk } from '@roadmeasure/geo';

/** Uma posição GPS mais antiga do que isto não é atribuída à fotografia (o técnico pode ter andado). */
export const PHOTO_FIX_MAX_AGE_MS = 30_000;
/** Lado maior da cópia reduzida (D3: a cópia na nuvem não esgota o 1 GB grátis). */
export const REDUCED_MAX_SIDE = 1600;
export const REDUCED_QUALITY = 0.8;
/** Tamanho máximo de um original aceite (evita encher o armazenamento do telemóvel por engano). */
export const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024;

export interface FixLike {
  lonLat: [number, number];
  accuracy: number;
  heading: number | null;
  timestamp: number;
  receivedAt?: number;
}

/**
 * Posição a gravar com a fotografia:
 * - tirada na aplicação: a posição GPS atual, se recebida há ≤ 30 s (com a precisão declarada);
 * - importada: a posição do EXIF (com a precisão do EXIF, se existir);
 * - caso contrário null — "sem localização", que o técnico pode indicar depois no mapa.
 * Nunca se usa uma posição antiga nem se inventa uma precisão.
 */
export function choosePosition(source: 'camara' | 'importada', fix: FixLike | null, exif: ExifInfo, now = Date.now()): PhotoPosition | null {
  if (source === 'camara' && fix && now - (fix.receivedAt ?? fix.timestamp) <= PHOTO_FIX_MAX_AGE_MS) {
    return { lon: fix.lonLat[0], lat: fix.lonLat[1], accuracy: fix.accuracy, source: 'gps', at: new Date(fix.timestamp).toISOString() };
  }
  if (exif.lat !== undefined && exif.lon !== undefined) {
    return { lon: exif.lon, lat: exif.lat, accuracy: exif.accuracy ?? null, source: 'exif', at: exif.gpsAt ?? exif.takenAt ?? new Date(now).toISOString() };
  }
  // tirada na aplicação sem GPS recente: o EXIF da câmara (se o navegador o mantiver) ainda serve
  return null;
}

/** Sentido da marcha relativamente à quilometragem: rumo GPS vs rumo do PK crescente. */
export function travelDirection(heading: number | null | undefined, increasingBearing: number | null | undefined): 'crescente' | 'decrescente' | null {
  if (heading == null || increasingBearing == null || !Number.isFinite(heading) || !Number.isFinite(increasingBearing)) return null;
  const d = Math.abs((((heading - increasingBearing) % 360) + 540) % 360 - 180);
  if (d < 60) return 'crescente';
  if (d > 120) return 'decrescente';
  return null; // perpendicular à estrada: não se decide
}

/** Dimensões da cópia reduzida (mantém a proporção; nunca aumenta). */
export function fitWithin(w: number, h: number, max = REDUCED_MAX_SIDE): { width: number; height: number } {
  if (!(w > 0 && h > 0)) return { width: 0, height: 0 };
  const k = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

export const POSITION_LABEL: Record<PhotoPosition['source'], string> = { gps: 'GPS no momento da fotografia', exif: 'EXIF da fotografia', manual: 'Indicada depois no mapa (localização posterior)' };

export function positionText(p: PhotoRow['position']): string {
  if (!p) return 'Sem localização';
  const acc = p.accuracy != null ? ` · ±${Math.round(p.accuracy)} m` : ' · precisão desconhecida';
  return `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}${p.source === 'manual' ? '' : acc} (${POSITION_LABEL[p.source]})`;
}

export function placeText(p: PhotoRow['place']): string {
  if (!p) return '';
  const pk = p.pk != null ? ` · PK ${formatPk(p.pk)} (estimado)` : '';
  return `${p.road}${pk}${p.sentido ? ` · sentido ${p.sentido}` : ''}`;
}

export function photosGeoJSON(list: PhotoRow[]): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: list
      .filter((p) => p.position && !p.deletedAt)
      .map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.position!.lon, p.position!.lat] },
        properties: {
          id: p.id,
          ficheiro: p.fileName,
          hora: p.takenAt,
          origem_posicao: p.position!.source,
          precisao_m: p.position!.accuracy,
          estrada: p.place?.road ?? null,
          pk_estimado_m: p.place?.pk ?? null,
          sentido: p.place?.sentido ?? null,
          medicao: p.measurementId,
          elemento: p.elementId ?? null,
          referencia_pk: p.refId,
          percurso: p.trackId,
          nota: p.note,
          sha256: p.sha256,
        },
      })),
  };
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Lista (CSV com ";", para o Excel em pt-PT), incluindo as fotografias sem localização. */
export function photosCsv(list: PhotoRow[], fileFor: (p: PhotoRow) => string): string {
  const head = ['ficheiro', 'hora', 'origem', 'latitude', 'longitude', 'precisao_m', 'origem_posicao', 'estrada', 'pk_estimado_m', 'sentido', 'medicao', 'elemento', 'referencia_pk', 'percurso', 'nota', 'sha256'];
  const rows = list
    .filter((p) => !p.deletedAt)
    .map((p) =>
      [fileFor(p), p.takenAt, p.source, p.position?.lat ?? '', p.position?.lon ?? '', p.position?.accuracy ?? '', p.position?.source ?? 'sem localização', p.place?.road ?? '', p.place?.pk ?? '', p.place?.sentido ?? '', p.measurementId ?? '', p.elementId ?? '', p.refId ?? '', p.trackId ?? '', p.note, p.sha256]
        .map(csvCell)
        .join(';'),
    );
  return '﻿' + [head.join(';'), ...rows].join('\r\n') + '\r\n';
}

/** Nome do ficheiro dentro do ZIP (único, com a extensão do original). */
export function zipName(p: PhotoRow, n: number): string {
  const ext = (p.fileName.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? (p.mime === 'image/png' ? '.png' : '.jpg')).toLowerCase();
  const stamp = p.takenAt.slice(0, 19).replace(/[-:]/g, '').replace('T', '_');
  return `fotografias/${String(n).padStart(3, '0')}_${stamp}${ext}`;
}
