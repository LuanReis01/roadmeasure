/**
 * Camadas do percurso GPS (em gravação ou em revisão): trajetória contabilizada, pausas e lacunas
 * (não contabilizadas), pontos usados/rejeitados/alterados e ponto inicial.
 */
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { isUsed, type MatchResult, type TrackGeometry } from '@roadmeasure/geo';
import type { TrackPointRow } from '../features/measure/db';

export const TRACK_SRC = 'track';
export const TRACK_POINT = 'track-point';
const MATCH_SRC = 'track-matched';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
const COLOR = '#f97316';

export function addTrackLayers(map: MlMap) {
  if (map.getSource(TRACK_SRC)) return;
  map.addSource(TRACK_SRC, { type: 'geojson', data: empty });
  map.addLayer({
    id: 'track-line',
    type: 'line',
    source: TRACK_SRC,
    filter: ['==', ['get', 'kind'], 'line'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': COLOR, 'line-width': 4 },
  });
  // E11: trajetória ajustada à rede (derivada) — azul tracejado, por baixo dos pontos
  map.addSource(MATCH_SRC, { type: 'geojson', data: empty });
  map.addLayer({
    id: 'track-matched',
    type: 'line',
    source: MATCH_SRC,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#0ea5e9', 'line-width': 3, 'line-dasharray': [2, 1.2] },
  });
  map.addLayer({
    id: 'track-break',
    type: 'line',
    source: TRACK_SRC,
    filter: ['==', ['get', 'kind'], 'break'],
    paint: { 'line-color': ['case', ['==', ['get', 'type'], 'lacuna'], '#ef4444', '#94a3b8'], 'line-width': 2, 'line-dasharray': [2, 2] },
  });
  map.addLayer({
    id: TRACK_POINT,
    type: 'circle',
    source: TRACK_SRC,
    filter: ['==', ['get', 'kind'], 'point'],
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 8, ['get', 'used'], 3.5, 2.5],
      'circle-color': [
        'case',
        ['get', 'selected'],
        '#22d3ee',
        ['==', ['get', 'manual'], 'adicionado'],
        '#22c55e',
        ['==', ['get', 'manual'], 'movido'],
        '#a855f7',
        ['get', 'used'],
        COLOR,
        '#64748b',
      ],
      'circle-stroke-color': ['case', ['get', 'used'], '#ffffff', '#1e293b'],
      'circle-stroke-width': ['case', ['get', 'selected'], 2, 1],
    },
  });
  map.addLayer({
    id: 'track-start',
    type: 'circle',
    source: TRACK_SRC,
    filter: ['==', ['get', 'kind'], 'start'],
    paint: { 'circle-radius': 7, 'circle-color': '#ffffff', 'circle-stroke-color': COLOR, 'circle-stroke-width': 3 },
  });
}

/** Desenha o percurso. `showAll`: mostra todos os pontos (revisão); senão só a trajetória e o início. */
export function setTrackData(map: MlMap, points: TrackPointRow[] | null, geom: TrackGeometry | null, opts: { showAll: boolean; selectedSeq: number | null }) {
  const src = map.getSource(TRACK_SRC) as GeoJSONSource | undefined;
  if (!src) return;
  if (!points || !geom) return src.setData(empty);
  const features: Feature[] = [];
  // troços contínuos contabilizados + segmentos de quebra
  const breaks = new Map(geom.breaks.map((b, k) => [b, geom.breakKinds[k]]));
  let run: number[][] = [];
  geom.coords.forEach((c, i) => {
    const brk = breaks.get(i);
    if (brk) {
      if (run.length >= 2) features.push({ type: 'Feature', properties: { kind: 'line' }, geometry: { type: 'LineString', coordinates: run } });
      features.push({ type: 'Feature', properties: { kind: 'break', type: brk }, geometry: { type: 'LineString', coordinates: [geom.coords[i - 1], c] } });
      run = [];
    }
    run.push(c);
  });
  if (run.length >= 2) features.push({ type: 'Feature', properties: { kind: 'line' }, geometry: { type: 'LineString', coordinates: run } });
  if (geom.coords.length) features.push({ type: 'Feature', properties: { kind: 'start' }, geometry: { type: 'Point', coordinates: geom.coords[0] } });
  if (opts.showAll) {
    for (const p of points)
      features.push({
        type: 'Feature',
        properties: { kind: 'point', seq: p.seq, used: isUsed(p), manual: p.manual ?? '', selected: p.seq === opts.selectedSeq },
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      });
  }
  src.setData({ type: 'FeatureCollection', features });
}

/** E11: só os troços ajustados (os outros já se veem na trajetória medida). */
export function setMatchedData(map: MlMap, r: MatchResult | null) {
  const src = map.getSource(MATCH_SRC) as GeoJSONSource | undefined;
  if (!src) return;
  if (!r) return src.setData(empty);
  src.setData({
    type: 'FeatureCollection',
    features: r.segments.filter((x) => x.status === 'ajustado' && x.coords.length >= 2).map((x) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: x.coords } })),
  });
}
