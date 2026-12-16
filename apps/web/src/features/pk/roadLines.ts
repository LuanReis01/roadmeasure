/**
 * Linhas da Rede Rodoviária Nacional usadas como eixos de calibração (por designação, sem ramos).
 * Partilhado entre o processo principal (rrnData) e o Web Worker da calibração OSM (E14).
 */
import type { LonLat } from '@roadmeasure/geo';

export type RrnFeature = { properties: { ref: string; cls: string }; geometry: { type: string; coordinates: LonLat[] | LonLat[][] } };

export const isCalibLine = (p: { ref: string; cls: string }) => !!p.ref && p.cls !== 'RAMO';

export function roadLinesOf(features: RrnFeature[]): Map<string, LonLat[][]> {
  const roadLines = new Map<string, LonLat[][]>();
  for (const f of features) {
    if (!isCalibLine(f.properties)) continue;
    const parts = (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) as LonLat[][];
    for (const coords of parts) {
      if (coords.length < 2) continue;
      const arr = roadLines.get(f.properties.ref);
      if (arr) arr.push(coords);
      else roadLines.set(f.properties.ref, [coords]);
    }
  }
  return roadLines;
}
