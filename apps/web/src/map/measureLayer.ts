/**
 * Camadas das medições: guardadas (com rótulo da quantidade) e em desenho (vértices arrastáveis,
 * pontos médios para inserir vértices, comprimento de cada segmento e linha-guia até ao cursor).
 */
import type { FillLayerSpecification, GeoJSONSource, LineLayerSpecification, Map as MlMap, SymbolLayerSpecification } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { Route, formatArea, formatLength, isOrthoKind, measure, openRing, orthoCurve, type LonLat } from '@roadmeasure/geo';
import { ROLE_LABEL, drawnRole, hasEixo, hasGuias, roleOf } from '../features/measure/lineRole';
import type { linksByMeasurement } from '../features/producao/docRepo';
import type { Measurement } from '../features/measure/db';
import { quantities } from '../features/measure/db';
import type { Draft } from '../features/measure/measureStore';
import { patternLines, patternOf, pxAt22 } from '../features/producao/markPattern';

export const SAVED_SRC = 'measure-saved';
export const DRAFT_SRC = 'measure-draft';
export const DRAFT_VERTEX = 'measure-draft-vertex';
export const DRAFT_MID = 'measure-draft-mid';
export const SAVED_CLICKABLE = ['measure-mark-band', 'measure-saved-line', 'measure-saved-fill', 'measure-saved-point'];

const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
const COLOR = '#facc15';
const COLOR_SEL = '#22d3ee';
const DRAFT = '#f43f5e';
const FONT = ['Noto Sans Bold'];

const labelLayout = (size: number): SymbolLayerSpecification['layout'] => ({
  'text-field': ['get', 'label'],
  'text-font': FONT,
  'text-size': size,
  'text-allow-overlap': true,
  'text-ignore-placement': true,
});

/** Fundo escuro por baixo do desenho, para o branco e o amarelo se verem em qualquer pavimento. */
const GROUND = '#1f2937';
/** De longe os traços juntavam-se numa mancha: a área fica só com a cor da marcação. */
const HATCH_ZOOM = 17;
type Expr = LineLayerSpecification['paint'];
// as áreas sem desenho não levam estas propriedades: `get` sozinho daria erro na expressão
const HATCHED = ['==', ['get', 'hatched'], true];
const inkOr = (color: unknown) => ['case', ['has', 'ink'], ['to-color', ['get', 'ink']], ['to-color', color]];
/** Enchimento da área: cor da marcação ao longe, fundo escuro com os traços por cima ao perto. */
const areaFill = (color: unknown, opacity: number) =>
  ({
    'fill-color': ['interpolate', ['linear'], ['zoom'], HATCH_ZOOM - 0.5, inkOr(color), HATCH_ZOOM, ['case', HATCHED, ['to-color', GROUND], inkOr(color)]],
    'fill-opacity': ['interpolate', ['linear'], ['zoom'], HATCH_ZOOM - 0.5, ['case', ['has', 'ink'], 0.45, opacity], HATCH_ZOOM, ['case', HATCHED, 0.5, ['has', 'ink'], 0.8, opacity]],
  }) as unknown as FillLayerSpecification['paint'];
/** Traços do desenho com a largura real no terreno (nunca menos de 1,2 píxeis). */
const hatchPaint = {
  'line-color': ['get', 'ink'],
  'line-width': ['interpolate', ['exponential', 2], ['zoom'], ...[17, 18, 19, 20, 21, 22].flatMap((z) => [z, ['max', 1.2, ['*', ['get', 'w'], 2 ** (z - 22)]]])],
} as unknown as Expr;

/** Área com o desenho da marcação: o que o contorno passa a levar e os traços por dentro dele. */
function drawnMark(elementId: string | null | undefined, coords: LonLat[]): { area: { ink?: string; hatched?: boolean }; hatch: Feature | null } {
  const p = coords.length >= 3 ? patternOf(elementId) : null;
  if (!p) return { area: {}, hatch: null };
  const lines = patternLines(p, coords);
  return {
    area: { ink: p.ink, hatched: lines.length > 0 },
    hatch: lines.length ? { type: 'Feature', properties: { ink: p.ink, w: pxAt22(p.width, coords[0][1]) }, geometry: { type: 'MultiLineString', coordinates: lines } } : null,
  };
}

export function addMeasureLayers(map: MlMap) {
  if (map.getSource(SAVED_SRC)) return;
  map.addSource(SAVED_SRC, { type: 'geojson', data: empty });
  map.addSource(DRAFT_SRC, { type: 'geojson', data: empty });
  const sel = ['case', ['get', 'selected'], COLOR_SEL, COLOR] as unknown as string;

  // eixo e guias (representação, não é um desenho à escala): faixa escura por baixo e as linhas por cima
  const isMark = (k: string) => ['==', ['get', 'mark'], k] as unknown as boolean;
  const bandWidth = (wide: number, narrow: number) => ['case', ['get', 'wide'], wide, narrow];
  map.addLayer({
    id: 'measure-mark-band',
    type: 'line',
    source: SAVED_SRC,
    filter: isMark('band'),
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': ['case', ['get', 'selected'], '#0e7490', '#1f2937'],
      'line-opacity': 0.75,
      'line-width': ['interpolate', ['linear'], ['zoom'], 13, bandWidth(14, 9), 17, bandWidth(22, 12), 20, bandWidth(40, 18)] as unknown as number,
    },
  });
  // guias: uma linha de cada lado; eixo: uma linha tracejada ao meio
  const side = (px: number) => ['*', ['get', 'side'], px];
  map.addLayer({
    id: 'measure-mark-guias',
    type: 'line',
    source: SAVED_SRC,
    filter: isMark('guias'),
    layout: { 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 2.5, 'line-offset': ['interpolate', ['linear'], ['zoom'], 13, side(5), 17, side(8), 20, side(16)] as unknown as number },
  });
  map.addLayer({ id: 'measure-mark-eixo', type: 'line', source: SAVED_SRC, filter: isMark('eixo'), layout: { 'line-join': 'round' }, paint: { 'line-color': COLOR, 'line-width': 3, 'line-dasharray': [3, 1.5] } });

  // guardadas
  map.addLayer({ id: 'measure-saved-fill', type: 'fill', source: SAVED_SRC, filter: ['all', ['!', ['has', 'mark']], ['==', ['geometry-type'], 'Polygon']], paint: areaFill(sel, 0.25) });
  map.addLayer({ id: 'measure-saved-hatch', type: 'line', source: SAVED_SRC, minzoom: HATCH_ZOOM, filter: isMark('hatch'), paint: hatchPaint });
  map.addLayer({
    id: 'measure-saved-line',
    type: 'line',
    source: SAVED_SRC,
    filter: ['all', ['!', ['has', 'mark']], ['in', ['geometry-type'], ['literal', ['LineString', 'Polygon']]]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['case', ['get', 'selected'], COLOR_SEL, ['has', 'ink'], ['get', 'ink'], COLOR], 'line-width': ['case', ['get', 'selected'], 4, 3] },
  });
  map.addLayer({
    id: 'measure-saved-point',
    type: 'circle',
    source: SAVED_SRC,
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['!', ['has', 'label']]],
    paint: { 'circle-radius': 5, 'circle-color': sel, 'circle-stroke-color': '#111827', 'circle-stroke-width': 1.5 },
  });
  map.addLayer({
    id: 'measure-saved-label',
    type: 'symbol',
    source: SAVED_SRC,
    filter: ['has', 'label'],
    layout: labelLayout(12),
    paint: { 'text-color': '#111827', 'text-halo-color': sel, 'text-halo-width': 2.5 },
  });

  // em desenho
  map.addLayer({ id: 'measure-draft-fill', type: 'fill', source: DRAFT_SRC, filter: ['==', ['get', 'kind'], 'shape'], paint: areaFill(DRAFT, 0.15) });
  map.addLayer({ id: 'measure-draft-hatch', type: 'line', source: DRAFT_SRC, minzoom: HATCH_ZOOM, filter: ['==', ['get', 'kind'], 'hatch'], paint: hatchPaint });
  map.addLayer({
    id: 'measure-draft-line',
    type: 'line',
    source: DRAFT_SRC,
    filter: ['in', ['get', 'kind'], ['literal', ['shape', 'line']]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': DRAFT, 'line-width': 3 },
  });
  map.addLayer({
    id: 'measure-draft-guide',
    type: 'line',
    source: DRAFT_SRC,
    filter: ['==', ['get', 'kind'], 'guide'],
    paint: { 'line-color': DRAFT, 'line-width': 2, 'line-dasharray': [2, 2] },
  });
  map.addLayer({
    id: DRAFT_MID,
    type: 'circle',
    source: DRAFT_SRC,
    filter: ['==', ['get', 'kind'], 'mid'],
    paint: { 'circle-radius': 5, 'circle-color': '#ffffff', 'circle-opacity': 0.8, 'circle-stroke-color': DRAFT, 'circle-stroke-width': 1.5 },
  });
  map.addLayer({
    id: DRAFT_VERTEX,
    type: 'circle',
    source: DRAFT_SRC,
    filter: ['==', ['get', 'kind'], 'vertex'],
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 9, ['get', 'first'], 8, 7],
      'circle-color': ['case', ['get', 'selected'], COLOR_SEL, ['get', 'first'], '#ffffff', DRAFT],
      'circle-stroke-color': ['case', ['get', 'first'], DRAFT, '#ffffff'],
      'circle-stroke-width': 2,
    },
  });
  map.addLayer({
    id: 'measure-draft-label',
    type: 'symbol',
    source: DRAFT_SRC,
    filter: ['==', ['get', 'kind'], 'label'],
    layout: { ...labelLayout(11), 'text-offset': [0, -1.1] },
    paint: { 'text-color': '#ffffff', 'text-halo-color': DRAFT, 'text-halo-width': 2 },
  });
}

/** Ponto a meio do comprimento de uma linha (para o rótulo). */
function midAlong(coords: LonLat[]): LonLat {
  if (coords.length < 2) return coords[0];
  const r = new Route(coords);
  return r.pointAt(r.length / 2);
}
/** Divide uma trajetória nos troços contínuos (as quebras não são desenhadas). */
export function splitAtBreaks(coords: LonLat[], breaks: number[]): LonLat[][] {
  const set = new Set(breaks);
  const out: LonLat[][] = [[]];
  coords.forEach((c, i) => {
    if (set.has(i)) out.push([]);
    out[out.length - 1].push(c);
  });
  return out;
}
function centroid(ring: LonLat[]): LonLat {
  const pts = openRing(ring);
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

/** Marcação com desenho próprio que uma área já tem na folha. */
export const markOf = (paint: ReturnType<typeof linksByMeasurement> | undefined, id: string) => paint?.get(id)?.find((x) => patternOf(x.line.elementId))?.line.elementId ?? null;

export function setSavedMeasurements(map: MlMap, list: Measurement[], selectedId: string | null, hiddenId: string | null, paint?: ReturnType<typeof linksByMeasurement>) {
  const src = map.getSource(SAVED_SRC) as GeoJSONSource | undefined;
  if (!src) return;
  const features: Feature[] = [];
  for (const m of list) {
    if (m.id === hiddenId || !m.coords.length) continue;
    const props = { id: m.id, selected: m.id === selectedId };
    const q = quantities(m);
    const qty = q.extra ? `${formatValue(q.main.value, q.main.unit)} · ${formatValue(q.extra.value, q.extra.unit)}` : formatValue(q.main.value, q.main.unit);
    const role = roleOf(m);
    const label = `${m.name}${role ? ` · ${ROLE_LABEL[role]}` : ''}\n${qty}`;
    const lines = (paint?.get(m.id) ?? []).map((x) => x.line);
    const drawn = drawnRole(m, lines);
    /** Uma linha simples ou, quando se sabe o que é, as guias e/ou o eixo sobre uma faixa escura. */
    const pushLine = (coordinates: LonLat[]) => {
      const geometry = { type: 'LineString' as const, coordinates };
      const add = (o: object) => features.push({ type: 'Feature', properties: { ...props, ...o }, geometry });
      if (!drawn) return void add({});
      add({ mark: 'band', wide: hasGuias(drawn) });
      if (hasGuias(drawn)) for (const side of [-1, 1]) add({ mark: 'guias', side });
      if (hasEixo(drawn)) add({ mark: 'eixo' });
    };
    if (m.kind === 'percurso' && m.coords.length >= 2) {
      const parts = splitAtBreaks(m.coords, m.breaks ?? []).filter((p) => p.length >= 2);
      for (const part of parts) pushLine(part);
      // rótulo no troço mais longo (não no intervalo de uma pausa)
      const longest = parts.reduce((a, b) => (new Route(b).length > new Route(a).length ? b : a), parts[0] ?? m.coords);
      features.push({ type: 'Feature', properties: { ...props, label }, geometry: { type: 'Point', coordinates: midAlong(longest) } });
    } else if (m.kind === 'distancia' && m.coords.length === 2) {
      pushLine(m.coords);
      for (const p of m.coords) features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: p } });
      features.push({ type: 'Feature', properties: { ...props, label }, geometry: { type: 'Point', coordinates: midAlong(m.coords) } });
    } else if (m.kind === 'linha' && m.coords.length >= 2) {
      pushLine(m.coords);
      features.push({ type: 'Feature', properties: { ...props, label }, geometry: { type: 'Point', coordinates: midAlong(m.coords) } });
    } else if (m.kind === 'area' && m.coords.length >= 3) {
      const ring = openRing(m.coords);
      const mark = drawnMark(markOf(paint, m.id), ring);
      features.push({ type: 'Feature', properties: { ...props, ...mark.area }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
      if (mark.hatch) features.push({ ...mark.hatch, properties: { ...props, ...mark.hatch.properties, mark: 'hatch' } });
      features.push({ type: 'Feature', properties: { ...props, label }, geometry: { type: 'Point', coordinates: centroid(ring) } });
    } else if (isOrthoKind(m.kind) && m.coords.length >= 2) {
      // rotunda: o círculo ajustado; meia rotunda: o arco (os pontos marcados por cima)
      const c = orthoCurve(m.kind, m.coords);
      const line = c.outline.length >= 2 ? c.outline : m.coords;
      pushLine(line);
      for (const p of m.coords) features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: p } });
      const at = m.kind === 'rotunda' && c.center ? c.center : midAlong(line);
      features.push({ type: 'Feature', properties: { ...props, label }, geometry: { type: 'Point', coordinates: at } });
    } else if (m.kind === 'pontos') {
      for (const p of m.coords) features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: p } });
      features.push({ type: 'Feature', properties: { ...props, label }, geometry: { type: 'Point', coordinates: centroid(m.coords) } });
    }
  }
  src.setData({ type: 'FeatureCollection', features });
}

export function formatValue(v: number, unit: 'm' | 'm²' | 'un'): string {
  if (unit === 'm') return formatLength(v);
  if (unit === 'm²') return formatArea(v);
  return `${v.toLocaleString('pt-PT')} un`;
}

/**
 * `parts`: traçado pela estrada de cada troço (entre dois pontos do rascunho), em vez da linha reta.
 * `elementId`: marcação que se está a contornar, para a desenhar já dentro da área.
 */
export function setDraftData(map: MlMap, draft: Draft | null, cursor: LonLat | null, parts?: LonLat[][], elementId?: string | null) {
  const src = map.getSource(DRAFT_SRC) as GeoJSONSource | undefined;
  if (!src) return;
  if (!draft) return src.setData(empty);
  const c = draft.coords;
  const features: Feature[] = [];
  const closed = draft.kind === 'area' && c.length >= 3;
  if (isOrthoKind(draft.kind)) {
    // rotunda / meia rotunda: o círculo ou arco ajustado (a cheio) e a ordem dos pontos (tracejado)
    const r = orthoCurve(draft.kind, c);
    if (r.outline.length >= 2) {
      features.push({ type: 'Feature', properties: { kind: 'line' }, geometry: { type: 'LineString', coordinates: r.outline } });
      const at = draft.kind === 'rotunda' && r.center ? r.center : r.outline[Math.floor(r.outline.length / 2)];
      features.push({ type: 'Feature', properties: { kind: 'label', label: formatLength(r.length) }, geometry: { type: 'Point', coordinates: at } });
    } else if (c.length >= 2) features.push({ type: 'Feature', properties: { kind: 'guide' }, geometry: { type: 'LineString', coordinates: c } });
    for (let i = 0; i + 1 < c.length; i++) {
      const a = c[i];
      const b = c[i + 1];
      features.push({ type: 'Feature', properties: { kind: 'mid', insertAt: i + 1 }, geometry: { type: 'Point', coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] } });
    }
  } else if (draft.kind !== 'pontos') {
    if (closed) {
      const mark = drawnMark(elementId, c);
      features.push({ type: 'Feature', properties: { kind: 'shape', ...mark.area }, geometry: { type: 'Polygon', coordinates: [[...c, c[0]]] } });
      if (mark.hatch) features.push({ ...mark.hatch, properties: { ...mark.hatch.properties, kind: 'hatch' } });
    } else if (c.length >= 2) features.push({ type: 'Feature', properties: { kind: 'line' }, geometry: { type: 'LineString', coordinates: parts ? parts.flat() : c } });
    if (cursor && c.length >= 1 && !(draft.kind === 'distancia' && c.length >= 2)) {
      const guide = draft.kind === 'area' && c.length >= 2 ? [c[c.length - 1], cursor, c[0]] : [c[c.length - 1], cursor];
      features.push({ type: 'Feature', properties: { kind: 'guide' }, geometry: { type: 'LineString', coordinates: guide } });
    }
    // segmentos: rótulo do comprimento e ponto médio para inserir vértice
    const res = measure(draft.kind, c);
    const n = closed ? c.length : c.length - 1;
    for (let i = 0; i < n; i++) {
      const a = c[i];
      const b = c[(i + 1) % c.length];
      const mid: LonLat = parts ? midAlong(parts[i]) : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const len = parts ? new Route(parts[i]).length : res.segments[i];
      if (draft.kind !== 'distancia') features.push({ type: 'Feature', properties: { kind: 'mid', insertAt: i + 1 }, geometry: { type: 'Point', coordinates: mid } });
      if (len !== undefined)
        features.push({ type: 'Feature', properties: { kind: 'label', label: formatLength(len) }, geometry: { type: 'Point', coordinates: mid } });
    }
  }
  c.forEach((p, i) =>
    features.push({
      type: 'Feature',
      properties: { kind: 'vertex', i, first: i === 0 && draft.kind === 'area', selected: draft.selected === i },
      geometry: { type: 'Point', coordinates: p },
    }),
  );
  src.setData({ type: 'FeatureCollection', features });
}
