/**
 * E9 — interação no mapa para editar os vértices de um elemento linear (rato e toque):
 * arrastar um ponto move-o; tocar num ponto médio insere um ponto; tocar num ponto seleciona-o
 * (para "Apagar ponto"). O estado fica no elementStore (com "Desfazer").
 */
import type { MapMouseEvent, MapTouchEvent, Map as MlMap, PointLike } from 'maplibre-gl';
import { useElementStore } from '../features/elements/elementStore';
import { ELEMENT_DRAFT_MID, ELEMENT_DRAFT_VERTEX } from './elementLayer';

const hit = (map: MlMap, pt: { x: number; y: number }, layer: string, r = 10) =>
  map.getLayer(layer) ? map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]] as [PointLike, PointLike], { layers: [layer] })[0] : undefined;

let justDragged = false;

/** Clique durante a edição: devolve true se foi tratado (o clique não deve fazer mais nada). */
export function handleVertexEditClick(map: MlMap, e: MapMouseEvent): boolean {
  const st = useElementStore.getState();
  if (!st.pick?.edit) return false;
  if (justDragged) {
    justDragged = false; // o clique que termina um arrasto não conta
    return true;
  }
  const v = hit(map, e.point, ELEMENT_DRAFT_VERTEX);
  if (v) {
    const i = Number(v.properties.i);
    st.vertexSelect(st.pick.edit.selected === i ? null : i);
    return true;
  }
  const m = hit(map, e.point, ELEMENT_DRAFT_MID);
  if (m) {
    st.vertexInsert(Number(m.properties.i), [e.lngLat.lng, e.lngLat.lat]);
    return true;
  }
  st.vertexSelect(null);
  return true;
}

/** Liga o arrasto dos vértices (uma vez, ao criar o mapa). */
export function bindVertexDrag(map: MlMap) {
  let drag: { i: number; moved: boolean } | null = null;
  const start = (e: MapMouseEvent | MapTouchEvent) => {
    const st = useElementStore.getState();
    if (!st.pick?.edit) return;
    if ('points' in e && e.points.length > 1) return; // dois dedos: deixar o mapa aproximar
    const v = hit(map, e.point, ELEMENT_DRAFT_VERTEX, 14);
    if (!v) return;
    e.preventDefault();
    drag = { i: Number(v.properties.i), moved: false };
    map.dragPan.disable();
  };
  const move = (e: MapMouseEvent | MapTouchEvent) => {
    if (!drag) return;
    const st = useElementStore.getState();
    st.vertexMove(drag.i, [e.lngLat.lng, e.lngLat.lat], !drag.moved);
    drag.moved = true;
  };
  const end = () => {
    if (!drag) return;
    justDragged = drag.moved;
    drag = null;
    map.dragPan.enable();
  };
  map.on('mousedown', start);
  map.on('touchstart', start);
  map.on('mousemove', move);
  map.on('touchmove', move);
  map.on('mouseup', end);
  map.on('touchend', end);
  map.on('touchcancel', end);
}
