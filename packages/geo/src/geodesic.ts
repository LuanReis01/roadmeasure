/**
 * Cálculos geodésicos no elipsoide WGS84 (≈ GRS80 / ETRS89) com o algoritmo de Karney
 * (GeographicLib) — precisão sub-milimétrica, sem aproximação esférica.
 */
import { Geodesic } from 'geographiclib-geodesic';
import type { LonLat } from './crs';

const geod = Geodesic.WGS84;

/** Distância geodésica em metros. */
export function geodesicDistance(a: LonLat, b: LonLat): number {
  return geod.Inverse(a[1], a[0], b[1], b[0]).s12 ?? 0;
}

/** Azimute inicial (graus, 0 = Norte, sentido horário) de a para b. */
export function geodesicAzimuth(a: LonLat, b: LonLat): number {
  return geod.Inverse(a[1], a[0], b[1], b[0]).azi1 ?? 0;
}

/** Ponto à distância `dist` (m) de `p` segundo o azimute `azimuth` (graus). */
export function geodesicDestination(p: LonLat, azimuth: number, dist: number): LonLat {
  const r = geod.Direct(p[1], p[0], azimuth, dist);
  return [r.lon2!, r.lat2!];
}

/** Comprimento geodésico de uma polilinha (m). */
export function polylineLength(coords: LonLat[]): number {
  let s = 0;
  for (let i = 1; i < coords.length; i++) s += geodesicDistance(coords[i - 1], coords[i]);
  return s;
}

/** Polígono aproximado de um círculo geodésico (ex.: círculo de precisão GPS). */
export function geodesicCircle(center: LonLat, radius: number, steps = 64): LonLat[] {
  const ring: LonLat[] = [];
  for (let i = 0; i <= steps; i++) ring.push(geodesicDestination(center, (360 * i) / steps, radius));
  return ring;
}

/** Metros por grau na latitude dada (aproximação local, só para ordenação/pesquisa espacial). */
export function metersPerDegree(lat: number): { x: number; y: number } {
  const rad = (lat * Math.PI) / 180;
  // Expansões em série para o elipsoide WGS84
  const y = 111132.92 - 559.82 * Math.cos(2 * rad) + 1.175 * Math.cos(4 * rad);
  const x = 111412.84 * Math.cos(rad) - 93.5 * Math.cos(3 * rad) + 0.118 * Math.cos(5 * rad);
  return { x, y };
}
