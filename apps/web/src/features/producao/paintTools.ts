/** Liga a escolha da marcação às ferramentas de medição que já existem no mapa. */
import { formatPk, isOrthoKind, type LonLat, type MeasureKind, type TrackMode } from '@roadmeasure/geo';
import { quantities, type Measurement } from '../measure/db';
import type { LineRole } from '../measure/lineRole';
import { useMeasureStore } from '../measure/measureStore';
import { startTwoPoint } from '../measure/twoPoint';
import { findPlace } from '../photos/photoStore';
import { useTrackStore } from '../track/trackStore';
import type { CatalogItem, LinePosition, MarkUnit } from './model';
import { usePaintFlow, type Choice, type PaintTool } from './paintFlow';
import { rememberMark, useToolMark } from './toolMark';

const isTrack = (t: PaintTool): t is `track-${TrackMode}` => t === 'track-pe' || t === 'track-carro';
const modeOf = (t: `track-${TrackMode}`) => t.slice(6) as TrackMode;

/** Abre a ferramenta sem marcação: a medida fica só no mapa. */
async function measureOnly(tool: PaintTool) {
  usePaintFlow.getState().close();
  const s = useMeasureStore.getState();
  if (isTrack(tool)) {
    s.closeTwoPoint();
    await useTrackStore.getState().start(modeOf(tool));
  } else if (tool === 'distancia') startTwoPoint();
  else s.startDraw(tool as MeasureKind);
}

/**
 * Começa a medir linhas com o que se escolheu no ecrã da ferramenta. `role` null = só medir.
 * `road`: seguir a estrada entre os pontos (Linha e 2 pontos).
 */
export async function beginLine(tool: PaintTool, role: LineRole | null, types: Partial<Record<LinePosition, CatalogItem>>, road?: boolean) {
  const need: LinePosition[] = role === 'ambos' ? ['guias', 'eixo'] : role ? [role] : [];
  for (const p of need) {
    const item = types[p];
    if (!item) throw new Error('Falta escolher o tipo de linha.');
    useToolMark.getState().setLine(p, item);
  }
  if (tool === 'linha' || tool === 'distancia') {
    // antes de abrir: os 2 pontos preparam logo a rede de estradas
    if (tool === 'distancia' && road !== undefined) useMeasureStore.getState().setFollowRoad(road);
    await measureOnly(tool);
    // depois de abrir: a ferramenta começa sempre à mão e sem posição
    useMeasureStore.getState().setRole(role);
    if (tool === 'linha' && road) useMeasureStore.getState().setFollowLine(true);
    return;
  }
  if (!role) return measureOnly(tool);
  // as duas coisas num percurso têm ecrã próprio, porque o tipo do eixo pode mudar pelo caminho
  if (role === 'ambos') return usePaintFlow.getState().go({ at: 'estrada', ...(isTrack(tool) ? { mode: modeOf(tool) } : {}) });
  await runTool({ item: types[role]!, variant: '', position: role }, tool);
}

/** Começa a contornar uma área ou a contar elementos. `choice` null = só medir. */
export async function beginMark(tool: 'area' | 'pontos', choice: Choice | null) {
  if (tool === 'area') useToolMark.getState().setArea(choice);
  if (!choice) return measureOnly(tool);
  rememberMark(tool, choice);
  await runTool(choice, tool);
}

export async function runTool(choice: Choice, tool: PaintTool) {
  usePaintFlow.getState().go({ at: 'medir', choice, tool });
  if (tool === 'distancia') useMeasureStore.getState().openTwoPoint();
  else if (isTrack(tool)) await useTrackStore.getState().start(modeOf(tool));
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
