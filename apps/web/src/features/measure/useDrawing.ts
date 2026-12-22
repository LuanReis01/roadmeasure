/**
 * Interação de desenho no mapa (rato e toque):
 * - clique/toque acrescenta vértice; no 1.º vértice de uma área fecha e conclui;
 * - arrastar um vértice move-o; arrastar/clicar num ponto médio insere um vértice;
 * - clicar num vértice seleciona-o (para apagar);
 * - medição por pontos: o 2.º toque conclui (caminho pela estrada ou linha reta);
 * - teclado: Enter conclui, Esc cancela/desseleciona, Ctrl+Z / Ctrl+Y desfaz/refaz,
 *   Delete/Backspace apaga o vértice selecionado ou o último ponto.
 */
import { useEffect } from 'react';
import type { Map as MlMap, MapLayerMouseEvent, MapLayerTouchEvent, MapMouseEvent, MapTouchEvent } from 'maplibre-gl';
import type { LonLat } from '@roadmeasure/geo';
import { metersPerPixel, useMapStore } from '../../store/mapStore';
import { usePkStore } from '../pk/pkStore';
import { DRAFT_MID, DRAFT_VERTEX, setDraftData } from '../../map/measureLayer';
import { useMeasureStore } from './measureStore';
import { followedNow, routeLine, useLegs } from './lineRoad';

/** Raio de encaixe em píxeis de ecrã (≈ 4,6 m a zoom 18; adequado a toque). */
const SNAP_PX = 20;

/** Encaixa no eixo oficial (RRN) mais próximo, se ativo e a menos de SNAP_PX. */
export function snapPoint(map: MlMap, p: LonLat): LonLat {
  if (!useMeasureStore.getState().snap) return p;
  const rrn = usePkStore.getState().engine?.rrn;
  if (!rrn) return p;
  const hit = rrn.index.nearest(p, SNAP_PX * metersPerPixel(p[1], map.getZoom()));
  return hit ? hit.point : p;
}

/** Rascunho de uma Linha nova a seguir a estrada? */
export function followsRoad(): boolean {
  const { draft: d, followLine } = useMeasureStore.getState();
  return !!d && d.kind === 'linha' && !d.editingId && followLine;
}

export function canFinish(): boolean {
  const d = useMeasureStore.getState().draft;
  if (!d) return false;
  if (d.kind === 'distancia') return d.coords.length === 2;
  if (d.kind === 'rotunda' || d.kind === 'meia-rotunda') return d.coords.length >= 3;
  return d.kind === 'linha' || d.kind === 'percurso' ? d.coords.length >= 2 : d.kind === 'area' ? d.coords.length >= 3 : d.coords.length >= 1;
}

/** `elementId`: a marcação que se está a contornar, para a área aparecer já com o seu desenho. */
export function useDrawing(elementId: string | null) {
  const map = useMapStore((s) => s.map);
  const styleReady = useMapStore((s) => s.styleReady);
  const drawing = useMeasureStore((s) => s.draft !== null);

  // redesenhar o rascunho quando muda (ou o cursor se move)
  useEffect(() => {
    if (!map || !styleReady) return;
    const draw = () => {
      const d = useMeasureStore.getState().draft;
      setDraftData(map, d, useMapStore.getState().cursor, followsRoad() ? followedNow(d!.coords).parts : undefined, elementId);
    };
    // a arrastar um ponto, só se calcula quando ele para
    let timer: ReturnType<typeof setTimeout> | undefined;
    const route = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const d = useMeasureStore.getState().draft;
        if (d && followsRoad()) void routeLine(d.coords);
      }, 120);
    };
    draw();
    route();
    const u1 = useMeasureStore.subscribe((s, p) => {
      if (s.draft === p.draft && s.followLine === p.followLine) return;
      draw();
      route();
    });
    const u3 = useLegs.subscribe(draw);
    const u2 = useMapStore.subscribe((s, p) => s.cursor !== p.cursor && useMeasureStore.getState().draft && draw());
    return () => {
      clearTimeout(timer);
      u1();
      u2();
      u3();
    };
  }, [map, styleReady, elementId]);

  useEffect(() => {
    if (!map || !drawing) return;
    const st = useMeasureStore.getState;
    const canvas = map.getCanvas();
    canvas.style.cursor = 'crosshair';
    map.doubleClickZoom.disable();
    let drag: { i: number; moved: boolean } | null = null;
    let suppressClick = false;

    const hitAt = (pt: { x: number; y: number }, layer: string) =>
      map.queryRenderedFeatures([[pt.x - 8, pt.y - 8], [pt.x + 8, pt.y + 8]], { layers: [layer] })[0];

    const onClick = (e: MapMouseEvent) => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      const d = st().draft;
      if (!d) return;
      const v = hitAt(e.point, DRAFT_VERTEX);
      if (v) {
        const i = Number(v.properties.i);
        if (d.kind === 'area' && i === 0 && d.coords.length >= 3) void st().finish();
        else st().selectVertex(d.selected === i ? null : i);
        return;
      }
      const mid = hitAt(e.point, DRAFT_MID);
      const p = snapPoint(map, [e.lngLat.lng, e.lngLat.lat]);
      if (mid) st().insertVertex(Number(mid.properties.insertAt), p);
      else {
        st().addVertex(p);
        // medição por pontos: o 2.º toque é o ponto final e conclui a medição
        const nd = st().draft;
        if (nd && nd.kind === 'distancia' && !nd.editingId && nd.coords.length === 2) void st().finish();
      }
    };

    const startDrag = (e: MapLayerMouseEvent | MapLayerTouchEvent, mid: boolean) => {
      if ('points' in e && e.points.length !== 1) return;
      const f = e.features?.[0];
      if (!f) return;
      e.preventDefault(); // impede o arrastamento do mapa
      if (mid) {
        const i = Number(f.properties.insertAt);
        st().insertVertex(i, snapPoint(map, [e.lngLat.lng, e.lngLat.lat]));
        drag = { i, moved: true };
      } else {
        drag = { i: Number(f.properties.i), moved: false };
      }
    };
    const onVertexDown = (e: MapLayerMouseEvent | MapLayerTouchEvent) => startDrag(e, false);
    const onMidDown = (e: MapLayerMouseEvent | MapLayerTouchEvent) => startDrag(e, true);
    const onMove = (e: MapMouseEvent | MapTouchEvent) => {
      if (!drag) return;
      const d = st().draft;
      if (!d) return;
      if (!drag.moved) {
        st().checkpoint();
        drag.moved = true;
      }
      const coords = [...d.coords];
      coords[drag.i] = snapPoint(map, [e.lngLat.lng, e.lngLat.lat]);
      st().setCoords(coords);
    };
    const onUp = () => {
      if (drag?.moved) suppressClick = true;
      // o "click" só chega depois do mouseup; limpar a supressão se não chegar
      setTimeout(() => (suppressClick = false), 400);
      drag = null;
    };
    const onEnter = () => (canvas.style.cursor = 'move');
    const onLeave = () => (canvas.style.cursor = 'crosshair');

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select')) return;
      const d = st().draft;
      if (!d) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) st().undo();
      else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) st().redo();
      else if (e.key === 'Enter' && canFinish()) void st().finish();
      else if (e.key === 'Escape') {
        if (d.selected !== null) st().selectVertex(null);
        else if (!d.coords.length || confirm('Cancelar a medição em curso?')) st().cancel();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && d.coords.length) st().removeLast();
      else return;
      e.preventDefault();
    };

    map.on('click', onClick);
    map.on('mousedown', DRAFT_VERTEX, onVertexDown);
    map.on('touchstart', DRAFT_VERTEX, onVertexDown);
    map.on('mousedown', DRAFT_MID, onMidDown);
    map.on('touchstart', DRAFT_MID, onMidDown);
    map.on('mousemove', onMove);
    map.on('touchmove', onMove);
    map.on('mouseup', onUp);
    map.on('touchend', onUp);
    map.on('mouseenter', DRAFT_VERTEX, onEnter);
    map.on('mouseleave', DRAFT_VERTEX, onLeave);
    window.addEventListener('keydown', onKey);
    return () => {
      map.off('click', onClick);
      map.off('mousedown', DRAFT_VERTEX, onVertexDown);
      map.off('touchstart', DRAFT_VERTEX, onVertexDown);
      map.off('mousedown', DRAFT_MID, onMidDown);
      map.off('touchstart', DRAFT_MID, onMidDown);
      map.off('mousemove', onMove);
      map.off('touchmove', onMove);
      map.off('mouseup', onUp);
      map.off('touchend', onUp);
      map.off('mouseenter', DRAFT_VERTEX, onEnter);
      map.off('mouseleave', DRAFT_VERTEX, onLeave);
      window.removeEventListener('keydown', onKey);
      map.doubleClickZoom.enable();
      canvas.style.cursor = '';
    };
  }, [map, drawing]);
}
