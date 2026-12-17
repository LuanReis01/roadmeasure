import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { geodesicCircle, geodesicDestination } from '@roadmeasure/geo';
import type { GpsFix } from '../features/gps/gpsStore';

const SRC = 'gps';
/** Camadas do GPS, de baixo para cima (ficam sempre por cima das outras). */
export const GPS_LAYERS = ['gps-accuracy', 'gps-accuracy-line', 'gps-heading', 'gps-halo', 'gps-point'] as const;
/** Cor da posição: azul se atual, cinzenta se antiga (sem posições há mais de 15 s). */
const LIVE = (live: string, stale: string) => ['case', ['==', ['get', 'stale'], true], stale, live] as unknown as string;
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function addGpsLayers(map: MlMap) {
  if (map.getSource(SRC)) return;
  map.addSource(SRC, { type: 'geojson', data: empty });
  map.addLayer({ id: 'gps-accuracy', type: 'fill', source: SRC, filter: ['==', ['get', 'kind'], 'accuracy'], paint: { 'fill-color': LIVE('#3b82f6', '#94a3b8'), 'fill-opacity': 0.15 } });
  map.addLayer({
    id: 'gps-accuracy-line',
    type: 'line',
    source: SRC,
    filter: ['==', ['get', 'kind'], 'accuracy'],
    paint: { 'line-color': LIVE('#3b82f6', '#94a3b8'), 'line-width': 1, 'line-opacity': 0.6 },
  });
  map.addLayer({
    id: 'gps-heading',
    type: 'line',
    source: SRC,
    filter: ['==', ['get', 'kind'], 'heading'],
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#1d4ed8', 'line-width': 3 },
  });
  // auréola: a posição vê-se bem sobre o ortofotomapa e com o círculo de precisão pequeno
  map.addLayer({
    id: 'gps-halo',
    type: 'circle',
    source: SRC,
    filter: ['==', ['get', 'kind'], 'position'],
    paint: { 'circle-radius': 18, 'circle-color': LIVE('#3b82f6', '#94a3b8'), 'circle-opacity': 0.25, 'circle-stroke-color': LIVE('#1d4ed8', '#64748b'), 'circle-stroke-width': 1, 'circle-stroke-opacity': 0.5 },
  });
  map.addLayer({
    id: 'gps-point',
    type: 'circle',
    source: SRC,
    filter: ['==', ['get', 'kind'], 'position'],
    paint: { 'circle-radius': 9, 'circle-color': LIVE('#2563eb', '#64748b'), 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
  });
}

/**
 * Garante que as camadas do GPS são as últimas (por cima de tudo). Camadas acrescentadas depois do
 * arranque (por exemplo, a correspondência de um percurso) ficavam por cima da posição.
 */
function keepOnTop(map: MlMap) {
  const order = map.getLayersOrder();
  const n = GPS_LAYERS.length;
  if (order.slice(-n).every((id, i) => id === GPS_LAYERS[i])) return;
  for (const id of GPS_LAYERS) if (map.getLayer(id)) map.moveLayer(id);
}

/**
 * Desenha a posição. `stale`: a última posição tem mais de 15 s (cinzenta, sem seta de rumo),
 * para nunca parecer atual uma posição que já não está a ser atualizada.
 */
export function setGpsData(map: MlMap, fix: GpsFix | null, stale = false) {
  const src = map.getSource(SRC) as GeoJSONSource | undefined;
  if (!src) return;
  if (!fix) return src.setData(empty);
  keepOnTop(map);
  const features: Feature[] = [
    { type: 'Feature', properties: { kind: 'accuracy', stale }, geometry: { type: 'Polygon', coordinates: [geodesicCircle(fix.lonLat, Math.max(fix.accuracy, 0.5))] } },
    { type: 'Feature', properties: { kind: 'position', stale }, geometry: { type: 'Point', coordinates: fix.lonLat } },
  ];
  if (!stale && fix.heading !== null && (fix.speed ?? 0) > 0.5) {
    const tip = geodesicDestination(fix.lonLat, fix.heading, Math.max(15, fix.accuracy));
    features.push({ type: 'Feature', properties: { kind: 'heading' }, geometry: { type: 'LineString', coordinates: [fix.lonLat, tip] } });
  }
  src.setData({ type: 'FeatureCollection', features });
}
