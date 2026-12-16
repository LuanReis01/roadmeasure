/** E8 — camada (só leitura) com as medições e fotografias dos outros levantamentos. */
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';

const SRC = 'other-surveys';
export const OTHER_SURVEYS_CLICKABLE = ['other-surveys-fill', 'other-surveys-line', 'other-surveys-point'];

export function addOtherSurveysLayers(map: MlMap) {
  if (map.getSource(SRC)) return;
  map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  // por baixo das camadas do levantamento ativo (acrescentada antes delas)
  map.addLayer({ id: 'other-surveys-fill', type: 'fill', source: SRC, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#94a3b8', 'fill-opacity': 0.18 } });
  map.addLayer({
    id: 'other-surveys-line',
    type: 'line',
    source: SRC,
    filter: ['in', ['geometry-type'], ['literal', ['LineString', 'Polygon']]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#cbd5e1', 'line-width': 2.5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.9 },
  });
  map.addLayer({
    id: 'other-surveys-point',
    type: 'circle',
    source: SRC,
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': ['case', ['==', ['get', 'kind'], 'fotografia'], 5, 4],
      'circle-color': '#64748b',
      'circle-stroke-color': '#e2e8f0',
      'circle-stroke-width': 1.5,
    },
  });
}

export function setOtherSurveysData(map: MlMap, data: FeatureCollection) {
  // o mapa pode estar a ser desmontado/recriado (sem estilo): nesse caso não há nada a atualizar
  if (!map.style) return;
  (map.getSource(SRC) as GeoJSONSource | undefined)?.setData(data);
}
