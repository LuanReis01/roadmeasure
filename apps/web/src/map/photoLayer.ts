/** Camada das fotografias do projeto ativo (E7): ponto por fotografia com posição. */
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import type { PhotoRow } from '../features/measure/db';
import { photosGeoJSON } from '../features/photos/photoModel';

export const PHOTO_SRC = 'photos';
export const PHOTO_LAYER = 'photo-point';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function addPhotoLayers(map: MlMap) {
  if (map.getSource(PHOTO_SRC)) return;
  map.addSource(PHOTO_SRC, { type: 'geojson', data: empty });
  map.addLayer({
    id: PHOTO_LAYER,
    type: 'circle',
    source: PHOTO_SRC,
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 8, 5.5],
      // posição indicada depois no mapa: cor diferente (sem precisão)
      'circle-color': ['case', ['get', 'selected'], '#22d3ee', ['==', ['get', 'origem_posicao'], 'manual'], '#a855f7', '#ec4899'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 1.5,
    },
  });
}

export function setPhotoData(map: MlMap, list: PhotoRow[], selectedId: string | null) {
  const src = map.getSource(PHOTO_SRC) as GeoJSONSource | undefined;
  if (!src) return;
  const gj = photosGeoJSON(list);
  for (const f of gj.features) f.properties!.selected = f.properties!.id === selectedId;
  src.setData(gj);
}
