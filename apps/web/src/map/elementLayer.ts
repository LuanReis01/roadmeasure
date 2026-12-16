/** Camadas do inventário (E9): elementos por categoria (cor) e o desenho em curso. */
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import type { ElementRow } from '../features/measure/db';
import type { ElementPick } from '../features/elements/elementStore';
import { categoryColor } from '../features/elements/catalog';
import { midpoints } from '../features/elements/vertexEdit';
import { DASH_PATTERN, drawSymbol, iconId, parseIconId, typeDash, typeShape } from '../features/elements/symbols';

export const ELEMENT_SRC = 'elements';
const DRAFT_SRC = 'element-draft';
/** Vértices e pontos médios do desenho (edição de vértices). */
export const ELEMENT_DRAFT_VERTEX = 'element-draft-point';
export const ELEMENT_DRAFT_MID = 'element-draft-mid';
const DASHED = ['tracejada', 'mista', 'pontilhada'] as const;
export const ELEMENT_CLICKABLE = ['element-point', 'element-line', ...DASHED.map((d) => `element-line-${d}`)];

/** Cria a pedido as imagens dos símbolos por tipo (E9) que o mapa ainda não tem. */
export function bindElementIcons(map: MlMap) {
  map.on('styleimagemissing', (e: { id: string }) => {
    const p = parseIconId(e.id);
    if (!p || map.hasImage(e.id)) return;
    const s = 44;
    const cv = document.createElement('canvas');
    cv.width = cv.height = s;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    drawSymbol(ctx, p.shape, p.fill, p.stroke, p.selected, s);
    map.addImage(e.id, ctx.getImageData(0, 0, s, s), { pixelRatio: 2 });
  });
}
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function addElementLayers(map: MlMap) {
  if (map.getSource(ELEMENT_SRC)) return;
  map.addSource(ELEMENT_SRC, { type: 'geojson', data: empty });
  map.addSource(DRAFT_SRC, { type: 'geojson', data: empty });
  map.addLayer({
    id: 'element-line-casing',
    type: 'line',
    source: ELEMENT_SRC,
    filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['case', ['get', 'selected'], '#22d3ee', '#0f172a'], 'line-width': ['case', ['get', 'selected'], 8, 6] },
  });
  map.addLayer({
    id: 'element-line',
    type: 'line',
    source: ELEMENT_SRC,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'dash'], 'continua']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 3.5 },
  });
  // traço pelo tipo (descontínua, mista, balizas): uma camada por padrão
  for (const d of DASHED)
    map.addLayer({
      id: `element-line-${d}`,
      type: 'line',
      source: ELEMENT_SRC,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'dash'], d]],
      layout: { 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': 3.5, 'line-dasharray': DASH_PATTERN[d] },
    });
  // símbolo pelo tipo (forma genérica), cor da categoria, contorno pela cor do estado
  map.addLayer({
    id: 'element-point',
    type: 'symbol',
    source: ELEMENT_SRC,
    filter: ['==', ['geometry-type'], 'Point'],
    layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['case', ['get', 'selected'], 1, 0] },
  });
  map.addLayer({ id: 'element-draft-line', type: 'line', source: DRAFT_SRC, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#22d3ee', 'line-width': 3, 'line-dasharray': [2, 1] } });
  map.addLayer({
    id: ELEMENT_DRAFT_MID,
    type: 'circle',
    source: DRAFT_SRC,
    filter: ['==', ['get', 'kind'], 'm'],
    paint: { 'circle-radius': 4, 'circle-color': '#0f172a', 'circle-opacity': 0.7, 'circle-stroke-color': '#22d3ee', 'circle-stroke-width': 1.5 },
  });
  map.addLayer({
    id: ELEMENT_DRAFT_VERTEX,
    type: 'circle',
    source: DRAFT_SRC,
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'kind'], 'm']],
    paint: {
      'circle-radius': ['case', ['get', 'sel'], 8, ['get', 'edit'], 7, 5],
      'circle-color': ['case', ['get', 'sel'], '#f97316', '#22d3ee'],
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 1.5,
    },
  });
}

const STATE_COLOR: Record<string, string> = { bom: '#22c55e', razoavel: '#eab308', mau: '#f97316', 'em-falta': '#ef4444', 'a-verificar': '#94a3b8' };

export function setElementData(map: MlMap, list: ElementRow[], opts: { selectedId: string | null; hidden: string[]; visible: boolean }) {
  const src = map.getSource(ELEMENT_SRC) as GeoJSONSource | undefined;
  if (!src) return;
  const hidden = new Set(opts.hidden);
  const features: Feature[] = opts.visible
    ? list
        .filter((e) => !e.archivedAt && !hidden.has(e.category) && e.coords.length)
        .map((e) => ({
          type: 'Feature',
          geometry: e.geomKind === 'ponto' ? { type: 'Point', coordinates: e.coords[0] } : { type: 'LineString', coordinates: e.coords },
          properties: {
            id: e.id,
            color: categoryColor(e.category),
            stateColor: STATE_COLOR[e.state] ?? '#94a3b8',
            selected: e.id === opts.selectedId,
            icon: iconId(typeShape(e.type), categoryColor(e.category), STATE_COLOR[e.state] ?? '#94a3b8', e.id === opts.selectedId),
            dash: typeDash(e.type),
          },
        }))
    : [];
  src.setData({ type: 'FeatureCollection', features });
}

export function setElementDraft(map: MlMap, pick: ElementPick | null) {
  const src = map.getSource(DRAFT_SRC) as GeoJSONSource | undefined;
  if (!src) return;
  const f: Feature[] = [];
  if (pick) {
    const edit = !!pick.edit;
    pick.coords.forEach((c, i) => f.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { kind: 'v', i, edit, sel: pick.edit?.selected === i } }));
    if (edit) for (const m of midpoints(pick.coords)) f.push({ type: 'Feature', geometry: { type: 'Point', coordinates: m.at }, properties: { kind: 'm', i: m.i } });
    if (pick.coords.length > 1) f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pick.coords }, properties: {} });
  }
  src.setData({ type: 'FeatureCollection', features: f });
}
