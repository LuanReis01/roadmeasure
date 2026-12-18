/** Pré-visualização no mapa dos elementos de um ficheiro, antes de importar. */
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import type { ImportedAxis, ImportedMarker } from '@roadmeasure/geo';

const SRC = 'import-preview';

export function showImportPreview(map: MlMap, axes: ImportedAxis[], markers: ImportedMarker[]) {
  const data: FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      ...axes.map((a): Feature => ({ type: 'Feature', properties: { road: a.road }, geometry: { type: 'LineString', coordinates: a.coords } })),
      ...markers.map((m): Feature => ({ type: 'Feature', properties: { road: m.road }, geometry: { type: 'Point', coordinates: m.lonLat } })),
    ],
  };
  const cur = map.getSource(SRC) as GeoJSONSource | undefined;
  if (cur) {
    cur.setData(data);
    return;
  }
  map.addSource(SRC, { type: 'geojson', data });
  map.addLayer({ id: `${SRC}-halo`, type: 'line', source: SRC, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 0.8 } });
  map.addLayer({ id: `${SRC}-line`, type: 'line', source: SRC, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#db2777', 'line-width': 3 } });
  map.addLayer({ id: `${SRC}-point`, type: 'circle', source: SRC, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#db2777', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
}

export function hideImportPreview(map: MlMap) {
  for (const id of [`${SRC}-point`, `${SRC}-line`, `${SRC}-halo`]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}
