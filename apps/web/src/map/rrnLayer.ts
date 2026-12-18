/**
 * Camada oficial "Rede Rodoviária Nacional" (Infraestruturas de Portugal, CC-BY 4.0).
 * Gerada por scripts/build-rrn.mjs. NÃO contém PK — apenas geometria e classificação.
 */
import type { ExpressionSpecification, Map as MlMap } from 'maplibre-gl';

export const RRN_SOURCE = 'rrn';
export const RRN_LAYERS = ['rrn-casing', 'rrn-line', 'rrn-label', 'rrn-highlight'] as const;
export const RRN_URL = `${import.meta.env.BASE_URL}data/rrn.geojson`;
export const RRN_ATTRIBUTION =
  '<a href="https://dados.gov.pt/datasets/rede-rodoviaria-nacional" target="_blank" rel="noopener">Rede Rodoviária Nacional © Infraestruturas de Portugal (CC-BY)</a>';

/** Cores por classe — legenda partilhada com o painel lateral. */
export const RRN_CLASS_COLORS: Record<string, { color: string; label: string }> = {
  A: { color: '#2563eb', label: 'Autoestrada (A)' },
  IP: { color: '#dc2626', label: 'Itinerário Principal (IP)' },
  IC: { color: '#ea580c', label: 'Itinerário Complementar (IC)' },
  EN: { color: '#ca8a04', label: 'Estrada Nacional (EN)' },
  ER: { color: '#16a34a', label: 'Estrada Regional (ER)' },
  RAMO: { color: '#7c3aed', label: 'Ramo de ligação' },
  OUTRA: { color: '#64748b', label: 'Outra / desclassificada' },
};

/** Os troços que a estrada já não segue ficam no ficheiro (calibração de PK), mas não se desenham. */
const CURRENT: ExpressionSpecification = ['!=', ['get', 'sit'], 'antigo'];

const colorExpr: ExpressionSpecification = [
  'match',
  ['get', 'cls'],
  ...Object.entries(RRN_CLASS_COLORS)
    .filter(([k]) => k !== 'OUTRA')
    .flatMap(([k, v]) => [k, v.color]),
  RRN_CLASS_COLORS.OUTRA.color,
] as unknown as ExpressionSpecification;

/** Largura por zoom; `extra` acrescenta px (contorno/realce). "zoom" tem de estar no interpolate de topo. */
const widthExpr = (extra = 0): ExpressionSpecification => [
  'interpolate',
  ['linear'],
  ['zoom'],
  6,
  ['match', ['get', 'cls'], ['A', 'IP'], 1.6 + extra, 0.8 + extra],
  12,
  ['match', ['get', 'cls'], ['A', 'IP', 'IC'], 3 + extra, 2 + extra],
  17,
  ['match', ['get', 'cls'], ['A', 'IP', 'IC'], 6 + extra, 4 + extra],
];

/** @param beforeId camada do estilo base acima da qual as linhas não devem ficar (rótulos). */
export function addRrnLayers(map: MlMap, beforeId?: string) {
  if (map.getSource(RRN_SOURCE)) return;
  const before = beforeId && map.getLayer(beforeId) ? beforeId : undefined;
  map.addSource(RRN_SOURCE, {
    type: 'geojson',
    data: RRN_URL,
    attribution: RRN_ATTRIBUTION,
    tolerance: 0.25,
  });
  map.addLayer({
    id: 'rrn-casing',
    type: 'line',
    source: RRN_SOURCE,
    filter: CURRENT,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#0f172a', 'line-width': widthExpr(2), 'line-opacity': 0.55 },
  }, before);
  map.addLayer({
    id: 'rrn-line',
    type: 'line',
    source: RRN_SOURCE,
    filter: CURRENT,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': colorExpr, 'line-width': widthExpr(), 'line-opacity': 0.9 },
  }, before);
  map.addLayer({
    id: 'rrn-highlight',
    type: 'line',
    source: RRN_SOURCE,
    filter: ['==', ['get', 'ref'], ''],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#facc15', 'line-width': widthExpr(4), 'line-opacity': 0.85 },
  }, before);
  map.addLayer({
    id: 'rrn-label',
    type: 'symbol',
    source: RRN_SOURCE,
    minzoom: 9,
    filter: ['all', ['!=', ['get', 'cls'], 'RAMO'], CURRENT],
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 350,
      'text-field': ['get', 'ref'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-rotation-alignment': 'viewport',
      'text-padding': 4,
    },
    paint: {
      'text-color': '#ffffff',
      'text-halo-color': colorExpr,
      'text-halo-width': 3,
    },
  });
}

export function setRrnVisible(map: MlMap, visible: boolean) {
  for (const id of RRN_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }
}

export function highlightRoad(map: MlMap, ref: string | null) {
  if (!map.getLayer('rrn-highlight')) return;
  map.setFilter('rrn-highlight', ['all', ['==', ['get', 'ref'], ref ?? ''], CURRENT]);
}
