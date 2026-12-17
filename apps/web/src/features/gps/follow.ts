/**
 * Seguir a posição no mapa. Funções puras, testadas em `test/gps-seguir.test.ts`.
 *
 * Modo "carro" (rumo para cima): o mapa roda para que o sentido do deslocamento fique virado para
 * cima, com inclinação e a posição abaixo do centro. O rumo vem do aparelho quando há velocidade;
 * sem rumo do aparelho, calcula-se entre posições afastadas o suficiente para não rodar o mapa com
 * o ruído do GPS. Parado, mantém-se o último rumo (o mapa não gira sozinho).
 */
import { geodesicAzimuth, geodesicDistance, type LonLat } from '@roadmeasure/geo';
import type { GpsFix } from './gpsStore';

/** Sem posições há mais do que isto, a posição mostrada já não é atual (igual a `signalQuality`). */
export const STALE_MS = 15_000;

export const isStale = (fix: GpsFix, now = Date.now()) => now - (fix.receivedAt ?? fix.timestamp) > STALE_MS;

/** Velocidade mínima (m/s ≈ 5 km/h) para confiar no rumo dado pelo aparelho. */
export const MIN_HEADING_SPEED = 1.4;
/** Deslocamento mínimo (m) para calcular o rumo entre duas posições. */
export const MIN_COURSE_DIST = 8;

/** Inclinação e posição vertical (fração da altura abaixo do centro) no modo carro. */
export const DRIVE_PITCH = 50;
export const DRIVE_OFFSET = 0.22;
export const DRIVE_ZOOM = 17;

export interface CourseState {
  /** Rumo atual (graus, 0 = norte), ou null se ainda não houver. */
  bearing: number | null;
  /** Posição a partir da qual se mede o deslocamento (quando o aparelho não dá rumo). */
  anchor: LonLat | null;
}

/** Atualiza o rumo do modo carro com uma posição nova. */
export function nextCourse(state: CourseState, fix: GpsFix): CourseState {
  const moving = fix.speed !== null && fix.speed >= MIN_HEADING_SPEED;
  if (moving && fix.heading !== null) return { bearing: norm(fix.heading), anchor: fix.lonLat };
  if (!state.anchor) return { bearing: state.bearing, anchor: fix.lonLat };
  // parado segundo o aparelho: não rodar com o ruído
  if (fix.speed !== null && fix.speed < MIN_HEADING_SPEED / 2) return state;
  const d = geodesicDistance(state.anchor, fix.lonLat);
  if (d < Math.max(MIN_COURSE_DIST, fix.accuracy)) return state;
  return { bearing: norm(geodesicAzimuth(state.anchor, fix.lonLat)), anchor: fix.lonLat };
}

const norm = (b: number) => ((b % 360) + 360) % 360;

/** Duração da animação até à posição nova: acompanha o intervalo entre posições (máx. 1 s). */
export function easeDuration(prevAt: number | null, at: number): number {
  if (prevAt === null) return 600;
  return Math.max(250, Math.min(1000, at - prevAt));
}
