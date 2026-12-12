import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { geodesicCircle, geodesicDestination } from '@roadmeasure/geo';
import type { GpsFix } from '../features/gps/gpsStore';

const SRC = 'gps';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function addGpsLayers(map: MlMap) {
  if (map.getSource(SRC)) return;
  map.addSource(SRC, { type: 'geojson', data: empty });
  map.addLayer({ id: 'gps-accuracy', type: 'fill', source: SRC, filter: ['==', ['get', 'kind'], 'accuracy'], paint: { 'fill-color': '#3b82f6', 'fill-opacity': 0.15 } });
  map.addLayer({
    id: 'gps-accuracy-line',
    type: 'line',
    source: SRC,
    filter: ['==', ['get', 'kind'], 'accuracy'],
    paint: { 'line-color': '#3b82f6', 'line-width': 1, 'line-opacity': 0.6 },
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
    paint: { 'circle-radius': 18, 'circle-color': '#3b82f6', 'circle-opacity': 0.25, 'circle-stroke-color': '#1d4ed8', 'circle-stroke-width': 1, 'circle-stroke-opacity': 0.5 },
  });
  map.addLayer({
    id: 'gps-point',
    type: 'circle',
    source: SRC,
    filter: ['==', ['get', 'kind'], 'position'],
    paint: { 'circle-radius': 9, 'circle-color': '#2563eb', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
  });
}

export function setGpsData(map: MlMap, fix: GpsFix | null) {
  const src = map.getSource(SRC) as GeoJSONSource | undefined;
  if (!src) return;
  if (!fix) return src.setData(empty);
  const features: Feature[] = [
    { type: 'Feature', properties: { kind: 'accuracy' }, geometry: { type: 'Polygon', coordinates: [geodesicCircle(fix.lonLat, Math.max(fix.accuracy, 0.5))] } },
    { type: 'Feature', properties: { kind: 'position' }, geometry: { type: 'Point', coordinates: fix.lonLat } },
  ];
  if (fix.heading !== null && (fix.speed ?? 0) > 0.5) {
    const tip = geodesicDestination(fix.lonLat, fix.heading, Math.max(15, fix.accuracy));
    features.push({ type: 'Feature', properties: { kind: 'heading' }, geometry: { type: 'LineString', coordinates: [fix.lonLat, tip] } });
  }
  src.setData({ type: 'FeatureCollection', features });
}
