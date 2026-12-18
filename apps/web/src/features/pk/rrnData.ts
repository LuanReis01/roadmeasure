/**
 * Geometria da Rede Rodoviária Nacional (IP) em memória, com índice espacial,
 * para identificar a estrada mais próxima e servir de eixo à calibração de PK.
 */
import { SegmentIndex, type LonLat } from '@roadmeasure/geo';
import { RRN_URL } from '../../map/rrnLayer';
import { isCalibLine, isCurrentLine, type RoadSituation } from './roadLines';

export interface RrnProps {
  ref: string;
  cat: string;
  cls: string;
  distrito: string | null;
  gestao: string | null;
  estado: string | null;
  n_vias: string | null;
  sit?: RoadSituation;
  /** Número da estrada no OpenStreetMap (só em sit 'osm'). */
  osmRef?: string;
}

export interface RrnData {
  index: SegmentIndex<RrnProps>;
  /** Linhas por designação (sem ramos), para calibração de PK. */
  roadLines: Map<string, LonLat[][]>;
}

let promise: Promise<RrnData> | null = null;

export function loadRrnData(): Promise<RrnData> {
  promise ??= (async () => {
    const res = await fetch(RRN_URL);
    if (!res.ok) throw new Error(`Rede Rodoviária Nacional indisponível (HTTP ${res.status})`);
    const fc = (await res.json()) as {
      features: { properties: RrnProps; geometry: { type: string; coordinates: LonLat[] | LonLat[][] } }[];
    };
    const lines: { coords: LonLat[]; props: RrnProps }[] = [];
    const roadLines = new Map<string, LonLat[][]>();
    for (const f of fc.features) {
      const parts = (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) as LonLat[][];
      for (const coords of parts) {
        if (coords.length < 2) continue;
        if (isCurrentLine(f.properties)) lines.push({ coords, props: f.properties });
        if (isCalibLine(f.properties)) {
          const arr = roadLines.get(f.properties.ref) ?? [];
          arr.push(coords);
          roadLines.set(f.properties.ref, arr);
        }
      }
    }
    return { index: new SegmentIndex(lines, 0.01), roadLines };
  })().catch((e) => {
    promise = null;
    throw e;
  });
  return promise;
}
