/**
 * Linhas da Rede Rodoviária Nacional usadas como eixos de calibração (por designação, sem ramos).
 * Partilhado entre o processo principal (rrnData) e o Web Worker da calibração OSM (E14).
 */
import type { LonLat } from '@roadmeasure/geo';

/**
 * Situação do traçado (scripts/atualizar-tracados.mjs): ausente = linha da IP em vigor; 'antigo' = linha da IP
 * que já não corresponde à estrada; 'osm' = traçado atual, do OpenStreetMap.
 */
export type RoadSituation = 'antigo' | 'osm';
export type RrnFeature = { properties: { ref: string; cls: string; sit?: RoadSituation }; geometry: { type: string; coordinates: LonLat[] | LonLat[][] } };

/** Calibração de PK: sempre as linhas originais da IP, para os PK não mudarem quando um traçado é atualizado. */
export const isCalibLine = (p: { ref: string; cls: string; sit?: RoadSituation }) => !!p.ref && p.cls !== 'RAMO' && p.sit !== 'osm';

/** Mapa, encaixe, GPS e medição pela estrada: só o traçado atual. */
export const isCurrentLine = (p: { sit?: RoadSituation }) => p.sit !== 'antigo';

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
