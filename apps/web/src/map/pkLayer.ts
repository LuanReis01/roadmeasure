/**
 * Camada de PK: marcas a cada 100 m geradas a partir dos eixos calibrados (com destaque do km
 * inteiro) e marcos importados/manuais. Cor = qualidade da fonte.
 */
import type { ExpressionSpecification, GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { FeatureCollection, LineString, Point } from 'geojson';
import { CALIB_COLOR, QUALITY_COLOR, STATE_COLOR } from '../features/pk/pkEngine';
import { OSM_ATTRIBUTION } from '../features/pk/osmPk';

export const PK_TICKS = 'pk-ticks';
export const PK_MARKERS = 'pk-markers';
export const PK_REFS = 'pk-refs';
export const PK_CALIB = 'pk-calib';
export const PK_AXES = 'pk-axes';
const AXIS_LAYERS = ['pk-axis-line', 'pk-axis-label'];
export const AXIS_COLOR = '#a855f7';
const TICK_LAYERS = ['pk-calib-line', 'pk-tick-minor', 'pk-tick-major', 'pk-tick-label-minor', 'pk-tick-label-major'];
const MARKER_LAYERS = ['pk-marker', 'pk-marker-label', 'pk-ref', 'pk-ref-label'];
/** Ordem de prioridade no clique: referência observada, marco importado, marca calculada. */
export const PK_CLICKABLE = ['pk-ref', 'pk-marker', 'pk-tick-major', 'pk-tick-minor'];

/**
 * Rótulo identifica a origem quando não é oficial: calculado a partir de referências observadas
 * ou de fonte não oficial (ex.: marcos do OpenStreetMap). PK oficiais não levam sufixo.
 */
const isRecal: ExpressionSpecification = ['==', ['get', 'recal'], true];
const CALC_SUFFIX: ExpressionSpecification = ['case', isRecal, ' (recal.)', ['match', ['get', 'quality'], 'observado', ' (calc.)', 'nao-oficial', ' (não oficial)', '']];

const empty: FeatureCollection<Point> = { type: 'FeatureCollection', features: [] };
const emptyLines: FeatureCollection<LineString> = { type: 'FeatureCollection', features: [] };

const qualityColor: ExpressionSpecification = [
  'case',
  isRecal,
  STATE_COLOR.recalibrado,
  ['match', ['get', 'quality'], 'oficial', QUALITY_COLOR.oficial, 'manual', QUALITY_COLOR.manual, 'observado', QUALITY_COLOR.observado, QUALITY_COLOR['nao-oficial']],
];

export function addPkLayers(map: MlMap) {
  if (map.getSource(PK_TICKS)) return;
  map.addSource(PK_TICKS, { type: 'geojson', data: empty });
  // atribuição exigida pela ODbL quando os marcos do OpenStreetMap estão ativos (fonte não oficial de PK)
  map.addSource(PK_MARKERS, { type: 'geojson', data: empty, attribution: OSM_ATTRIBUTION });
  map.addSource(PK_REFS, { type: 'geojson', data: empty });
  map.addSource(PK_CALIB, { type: 'geojson', data: emptyLines });
  map.addSource(PK_AXES, { type: 'geojson', data: emptyLines });

  // eixos dos conjuntos importados; a tracejado os que não têm PK
  map.addLayer({
    id: 'pk-axis-line',
    type: 'line',
    source: PK_AXES,
    minzoom: 8,
    layout: { 'line-cap': 'butt' },
    paint: {
      'line-color': AXIS_COLOR,
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 14, 2.5, 18, 4],
      'line-opacity': 0.85,
      'line-dasharray': ['case', ['get', 'hasPk'], ['literal', [1, 0]], ['literal', [3, 1.5]]],
    },
  });
  map.addLayer({
    id: 'pk-axis-label',
    type: 'symbol',
    source: PK_AXES,
    minzoom: 13,
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 350, 'text-field': ['get', 'road'], 'text-font': ['Noto Sans Bold'], 'text-size': 11 },
    paint: { 'text-color': '#ffffff', 'text-halo-color': '#6b21a8', 'text-halo-width': 2 },
  });

  // troços calibrados a partir de referências observadas: cor = qualidade; quebrados = tracejado vermelho
  map.addLayer({
    id: 'pk-calib-line',
    type: 'line',
    source: PK_CALIB,
    minzoom: 9,
    layout: { 'line-cap': 'round' },
    paint: {
      'line-color': ['case', ['get', 'broken'], '#ef4444', ['match', ['get', 'quality'], 'boa', CALIB_COLOR.boa, 'razoavel', CALIB_COLOR.razoavel, CALIB_COLOR.fraca]],
      'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2, 16, 5],
      'line-opacity': 0.55,
      'line-dasharray': ['case', ['get', 'broken'], ['literal', [1.5, 1.5]], ['literal', [1, 0]]],
    },
  });

  map.addLayer({
    id: 'pk-tick-minor',
    type: 'circle',
    source: PK_TICKS,
    filter: ['!', ['get', 'major']],
    paint: { 'circle-radius': 2.5, 'circle-color': '#ffffff', 'circle-stroke-color': qualityColor, 'circle-stroke-width': 1.5 },
  });
  map.addLayer({
    id: 'pk-tick-major',
    type: 'circle',
    source: PK_TICKS,
    filter: ['get', 'major'],
    paint: { 'circle-radius': 4.5, 'circle-color': qualityColor, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 },
  });
  map.addLayer({
    id: 'pk-tick-label-minor',
    type: 'symbol',
    source: PK_TICKS,
    filter: ['!', ['get', 'major']],
    layout: {
      'text-field': ['concat', ['get', 'label'], CALC_SUFFIX],
      'text-font': ['Noto Sans Regular'],
      'text-size': 10,
      'text-offset': [0, 1.1],
      'text-anchor': 'top',
      'text-padding': 1,
    },
    paint: { 'text-color': '#ffffff', 'text-halo-color': '#0f172a', 'text-halo-width': 1.5 },
  });
  map.addLayer({
    id: 'pk-tick-label-major',
    type: 'symbol',
    source: PK_TICKS,
    filter: ['get', 'major'],
    layout: {
      'text-field': ['concat', ['get', 'road'], ' — PK ', ['get', 'label'], CALC_SUFFIX],
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
      'text-offset': [0, 1.2],
      'text-anchor': 'top',
      'text-padding': 2,
    },
    paint: { 'text-color': '#ffffff', 'text-halo-color': qualityColor, 'text-halo-width': 2.5 },
  });

  map.addLayer({
    id: 'pk-marker',
    type: 'circle',
    source: PK_MARKERS,
    minzoom: 11,
    paint: {
      'circle-radius': 6,
      'circle-color': '#0f172a',
      'circle-stroke-color': qualityColor,
      'circle-stroke-width': 3,
    },
  });
  map.addLayer({
    id: 'pk-marker-label',
    type: 'symbol',
    source: PK_MARKERS,
    minzoom: 13,
    layout: {
      'text-field': ['concat', ['get', 'label'], CALC_SUFFIX],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-offset': [0, -1.3],
      'text-anchor': 'bottom',
    },
    paint: { 'text-color': '#ffffff', 'text-halo-color': '#0f172a', 'text-halo-width': 2 },
  });

  // Referências OBSERVADAS (registadas pelos utilizadores): círculo grande com contorno branco,
  // cor = estado (validada / por validar / com problemas / rejeitada). As marcas CALCULADAS são pontos pequenos.
  map.addLayer({
    id: 'pk-ref',
    type: 'circle',
    source: PK_REFS,
    minzoom: 9,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 4, 15, 8],
      'circle-color': [
        'match',
        ['get', 'severity'],
        'erro',
        '#ef4444',
        'rejeitada',
        '#64748b',
        ['match', ['get', 'status'], 'validada', '#0891b2', '#f59e0b'],
      ],
      'circle-stroke-color': ['match', ['get', 'severity'], 'aviso', '#f59e0b', '#ffffff'],
      'circle-stroke-width': ['match', ['get', 'severity'], 'aviso', 3, 2],
      'circle-opacity': ['match', ['get', 'severity'], 'rejeitada', 0.5, 1],
    },
  });
  map.addLayer({
    id: 'pk-ref-label',
    type: 'symbol',
    source: PK_REFS,
    minzoom: 12,
    layout: {
      'text-field': ['concat', '◆ ', ['get', 'label']],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-offset': [0, -1.4],
      'text-anchor': 'bottom',
      'text-allow-overlap': true,
    },
    paint: { 'text-color': '#ffffff', 'text-halo-color': ['match', ['get', 'severity'], 'rejeitada', '#475569', '#0e7490'], 'text-halo-width': 2 },
  });
}

export function setPkData(
  map: MlMap,
  ticks: FeatureCollection<Point> | null,
  markers: FeatureCollection<Point> | null,
  refs: FeatureCollection<Point> | null = null,
  calib: FeatureCollection<LineString> | null = null,
  axes: FeatureCollection<LineString> | null = null,
) {
  (map.getSource(PK_TICKS) as GeoJSONSource | undefined)?.setData(ticks ?? empty);
  (map.getSource(PK_MARKERS) as GeoJSONSource | undefined)?.setData(markers ?? empty);
  (map.getSource(PK_REFS) as GeoJSONSource | undefined)?.setData(refs ?? empty);
  (map.getSource(PK_CALIB) as GeoJSONSource | undefined)?.setData(calib ?? emptyLines);
  (map.getSource(PK_AXES) as GeoJSONSource | undefined)?.setData(axes ?? emptyLines);
}

/**
 * Visibilidade e zoom mínimo. As marcas do km inteiro aparecem 2 níveis antes;
 * os rótulos das marcas de 100 m só a partir do zoom 16 (antes não cabem).
 */
export function setPkDisplay(map: MlMap, o: { showTicks: boolean; showMarkers: boolean; tickMinZoom: number; showAxes: boolean }) {
  const vis = (on: boolean) => (on ? 'visible' : 'none');
  for (const id of TICK_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(o.showTicks));
  for (const id of MARKER_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(o.showMarkers));
  for (const id of AXIS_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(o.showAxes));
  const z = o.tickMinZoom;
  if (map.getLayer('pk-tick-minor')) {
    map.setLayerZoomRange('pk-tick-minor', z, 24);
    map.setLayerZoomRange('pk-tick-major', Math.max(8, z - 2), 24);
    map.setLayerZoomRange('pk-tick-label-major', Math.max(8, z - 2), 24);
    map.setLayerZoomRange('pk-tick-label-minor', Math.max(16, z), 24);
  }
}
