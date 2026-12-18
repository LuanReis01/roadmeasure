/**
 * Medição por pontos: decide o que guardar a partir do resultado do caminho pela estrada.
 *  - caminho encontrado → LINHA com a geometria ao longo do eixo da RRN (pode ser editada depois);
 *  - sem caminho (fora da rede, sem ligação, rede indisponível) → DISTÂNCIA em linha reta, com aviso.
 * Função pura (sem mapa nem rede), para poder ser testada.
 */
import { formatLength, type LonLat, type MeasureKind, type RoadPath, type RoadPathFailure } from '@roadmeasure/geo';
import { ROAD_NOTE_PREFIX, type RouteMeta } from './db';

/** Rede usada no cálculo pela estrada (fica nos metadados da medição). */
export const ROAD_NETWORK = 'Rede Rodoviária Nacional (Infraestruturas de Portugal), eixos, com traçados atualizados pelo OpenStreetMap — data/rrn.geojson';

export const ROAD_SNAP_M = 40;

export const ROAD_FAILURE_TEXT: Record<RoadPathFailure, string> = {
  'fora-da-rede': `um dos pontos está a mais de ${ROAD_SNAP_M} m de uma estrada da rede nacional`,
  'sem-ligacao': 'não foi encontrada ligação entre os dois pontos na rede nacional',
  'mesmo-ponto': 'os dois pontos ficam no mesmo sítio da estrada',
};

export interface TwoPointPlan {
  kind: MeasureKind;
  coords: LonLat[];
  name: string;
  notes: string;
  /** Mensagem a mostrar ao utilizador (null = nada a avisar). */
  notice: string | null;
  /** E5: metadados do cálculo (null = guardada em linha reta, não é uma medição pela estrada). */
  route: RouteMeta | null;
}

/**
 * @param result caminho, motivo de falha, ou Error (rede indisponível)
 * @param counts n.º de medições já existentes por tipo (para o nome)
 */
export function planTwoPointMeasurement(start: LonLat, end: LonLat, result: RoadPath | RoadPathFailure | Error, counts: (k: MeasureKind) => number): TwoPointPlan {
  if (typeof result === 'object' && !(result instanceof Error)) {
    const via = result.refs.length ? ` (${result.refs.join(' → ')})` : '';
    return {
      kind: 'linha',
      coords: result.coords,
      name: `Pela estrada ${counts('linha') + 1}${via}`,
      notes:
        `${ROAD_NOTE_PREFIX} (IP)${via}. ` +
        `Pontos encaixados no eixo (afastamento ${result.snapStart.toFixed(1)} m e ${result.snapEnd.toFixed(1)} m). ` +
        'Caminho geométrico mais curto na rede nacional; não considera sentidos de trânsito nem ruas municipais.',
      notice: null,
      route: {
        metodo: 'rrn-caminho-mais-curto',
        rede: ROAD_NETWORK,
        estradas: result.refs,
        inicio: start,
        fim: end,
        encaixeInicio: Math.round(result.snapStart * 10) / 10,
        encaixeFim: Math.round(result.snapEnd * 10) / 10,
        calculadoEm: new Date().toISOString(),
      },
    };
  }
  const why = result instanceof Error ? `a rede de estradas não está disponível (${result.message})` : ROAD_FAILURE_TEXT[result];
  return {
    kind: 'distancia',
    coords: [start, end],
    name: `Distância ${counts('distancia') + 1}`,
    notes: '',
    notice: `Guardada em linha reta: ${why}.`,
    route: null,
  };
}

export const describeRoadPath = (p: RoadPath) => `${formatLength(p.length)} pela estrada`;
