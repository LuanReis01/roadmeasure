/** Liga a escolha da marcação às ferramentas de medição que já existem no mapa. */
import { formatPk, isOrthoKind, type LonLat, type TrackMode } from '@roadmeasure/geo';
import { quantities, type Measurement } from '../measure/db';
import { useMeasureStore } from '../measure/measureStore';
import { findPlace } from '../photos/photoStore';
import { useTrackStore } from '../track/trackStore';
import type { MarkUnit } from './model';
import { usePaintFlow, type Choice, type PaintTool } from './paintFlow';

/** Ferramentas que dão a unidade de cada elemento (a unidade vem do catálogo). */
export const TOOLS: Record<MarkUnit, { tool: PaintTool; label: string }[]> = {
  ml: [
    { tool: 'linha', label: 'Linha no mapa' },
    { tool: 'distancia', label: '2 pontos' },
    { tool: 'track-pe', label: 'Percurso a pé' },
    { tool: 'track-carro', label: 'Percurso de carro' },
    { tool: 'rotunda', label: 'Rotunda' },
    { tool: 'meia-rotunda', label: 'Meia rotunda' },
  ],
  'm²': [{ tool: 'area', label: 'Contornar no mapa' }],
  un: [{ tool: 'pontos', label: 'Marcar no mapa, um a um' }],
};

export async function runTool(choice: Choice, tool: PaintTool) {
  usePaintFlow.getState().go({ at: 'medir', choice, tool });
  if (tool === 'distancia') useMeasureStore.getState().openTwoPoint();
  else if (tool === 'track-pe' || tool === 'track-carro') await useTrackStore.getState().start(tool.slice(6) as TrackMode);
  else useMeasureStore.getState().startDraw(tool);
}

/** Quantidade de uma medida do mapa, na unidade do catálogo. */
export function measuredQty(m: Measurement): { value: number; unit: MarkUnit } {
  // a posição (guias × 2) conta-se na marcação, não aqui: senão dobrava duas vezes
  const q = quantities({ ...m, route: null }).main;
  return { value: q.value, unit: q.unit === 'm' ? 'ml' : q.unit };
}

/** Estrada e PK aproximados do sítio medido; '' quando não se sabe. É só uma sugestão, editável. */
export function placeText(m: Pick<Measurement, 'kind' | 'coords'>): string {
  const ends: LonLat[] = m.kind === 'area' || isOrthoKind(m.kind) ? m.coords.slice(0, 1) : [m.coords[0], m.coords[m.coords.length - 1]];
  const got = ends.flatMap((p) => (p ? [findPlace(p)] : [])).filter((p) => p !== null);
  if (!got.length) return '';
  const roads = [...new Set(got.map((p) => p.road))];
  const pks = roads.length === 1 ? [...new Set(got.flatMap((p) => (p.pk === null ? [] : [formatPk(p.pk)])))] : [];
  return `${roads.join(' / ')}${pks.length ? `, PK ${pks.join(' a ')} (estimado)` : ''}`;
}
