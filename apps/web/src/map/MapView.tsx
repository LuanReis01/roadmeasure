import { useEffect, useRef, useState } from 'react';
import maplibregl, { type FilterSpecification, type Map as MlMap } from 'maplibre-gl';
import { IMAGERY, OPENFREEMAP_STYLE, isHybridOverlayLayer, type BaseMode, type ImageryId } from './basemaps';
import { RRN_SOURCE, addRrnLayers, setRrnVisible } from './rrnLayer';
import { metersPerPixel, useMapStore, type Picked } from '../store/mapStore';
import { usePkStore } from '../features/pk/pkStore';
import { PK_CLICKABLE, addPkLayers, setPkData, setPkDisplay } from './pkLayer';
import { addGpsLayers } from './gpsLayer';
import { SAVED_CLICKABLE, addMeasureLayers } from './measureLayer';
import { addTrackLayers } from './trackLayer';
import { PHOTO_LAYER, addPhotoLayers, setPhotoData } from './photoLayer';
import { usePhotoStore } from '../features/photos/photoStore';
import { ELEMENT_CLICKABLE, addElementLayers, bindElementIcons, setElementData, setElementDraft } from './elementLayer';
import { bindVertexDrag, handleVertexEditClick } from './elementVertexEdit';
import { useElementStore } from '../features/elements/elementStore';
import { useSyncStore } from '../features/sync/syncStore';
import { useTrackStore } from '../features/track/trackStore';
import { useMeasureStore } from '../features/measure/measureStore';
import { useRefUi } from '../features/pk/refUiStore';
import { OTHER_SURVEYS_CLICKABLE, addOtherSurveysLayers, setOtherSurveysData } from './otherSurveysLayer';
import { useOtherSurveys } from '../features/surveys/otherSurveys';
import { serviceOf, viewBlank, watchedSource } from './imageryBlank';
import { isRoadShield, isStreetName, setLinesOverPhoto, shieldFilter, streetNamePaint } from './overPhoto';
import { loadRrnIndex } from '../features/search/searchService';
import { addRecentLayers, preferLocalNames, setRecentVisible, useCartoStore, watchCartography } from './cartography';

/** Portugal Continental */
export const PORTUGAL_BOUNDS: [number, number, number, number] = [-9.6, 36.9, -6.1, 42.2];

const imageryLayerId = (id: ImageryId) => `imagery-${id}`;

/**
 * Posição inicial: lida do URL (#mapa=zoom/lat/lon[/rumo/inclinação]) para permitir partilhar vistas;
 * por defeito, Portugal Continental. Lida uma única vez ao carregar o módulo: ao destruir um mapa,
 * o MapLibre remove o parâmetro "mapa" do URL (acontece no duplo arranque do StrictMode).
 */
function initialCamera() {
  const m = location.hash.match(/mapa=([-\d.]+)\/([-\d.]+)\/([-\d.]+)(?:\/([-\d.]+))?(?:\/([-\d.]+))?/);
  const [z, lat, lon, bearing, pitch] = (m?.slice(1) ?? []).map((v) => (v === undefined ? undefined : Number(v)));
  if (m && Number.isFinite(z) && Math.abs(lat!) <= 90 && Math.abs(lon!) <= 180 && !(lat === 0 && lon === 0)) {
    return { center: [lon!, lat!] as [number, number], zoom: z!, bearing: bearing ?? 0, pitch: pitch ?? 0 };
  }
  return { center: [-8.05, 39.55] as [number, number], zoom: 6 };
}
const INITIAL_CAMERA = initialCamera();

/** Zoom a partir do qual a imagem escolhida substitui o mapa vetorial nos modos Satélite/Híbrido. */
const imageryMinZoom = (id: ImageryId) => IMAGERY.find((i) => i.id === id)!.minZoom;

interface LayerOrig {
  visible: boolean;
  minzoom: number;
  maxzoom: number;
  paint: Record<string, unknown>;
  filter?: FilterSpecification;
}
/** Estado original das camadas do estilo base (para repor no modo "Mapa"). */
const baseOriginal = new WeakMap<MlMap, Map<string, LayerOrig>>();

function applyBaseMode(map: MlMap, mode: BaseMode, imagery: ImageryId) {
  const original = baseOriginal.get(map);
  if (!original) return;
  for (const layer of map.getStyle().layers) {
    if (layer.id.startsWith('rrn-') || layer.id.startsWith('osm-recente-')) continue;
    if (layer.id.startsWith('imagery-')) {
      const on = mode !== 'map' && layer.id === imageryLayerId(imagery);
      map.setLayoutProperty(layer.id, 'visibility', on ? 'visible' : 'none');
      continue;
    }
    const o = original.get(layer.id);
    if (!o) continue;
    // Camadas que se mantêm sobre a imagem (estradas, nomes) ou fundo de relevo
    const keepOverImagery = layer.id === 'natural_earth' || (mode === 'hybrid' && isHybridOverlayLayer(layer.id, layer.type));
    let maxzoom = o.maxzoom;
    if (mode !== 'map' && !keepOverImagery) {
      // Abaixo do zoom da imagem (e fora da cobertura) mostra-se o mapa vetorial; acima, só a imagem.
      maxzoom = Math.min(o.maxzoom, imageryMinZoom(imagery));
    }
    map.setLayerZoomRange(layer.id, o.minzoom, maxzoom);
    map.setLayoutProperty(layer.id, 'visibility', o.visible ? 'visible' : 'none');
    if (isStreetName(layer.id)) for (const [k, v] of streetNamePaint(o.paint, mode === 'hybrid', imageryMinZoom(imagery))) map.setPaintProperty(layer.id, k as 'text-color', v as string);
  }
  setLinesOverPhoto(map, mode !== 'map');
}

/** Estradas com etiqueta da rede nacional: sem a placa repetida do mapa base. */
function setShields(map: MlMap, rrnRefs: string[]) {
  for (const [id, o] of baseOriginal.get(map) ?? []) if (isRoadShield(id) && map.getLayer(id)) map.setFilter(id, shieldFilter(o.filter, rrnRefs));
}

export default function MapView() {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const { setMap, setStyleReady, setCursor, setZoom, setPicked, setRrnStatus } = useMapStore.getState();
  const pkVersion = usePkStore((s) => s.version);
  const showTicks = usePkStore((s) => s.showTicks);
  const showMarkers = usePkStore((s) => s.showMarkers);
  const tickMinZoom = usePkStore((s) => s.tickMinZoom);
  const showAxes = usePkStore((s) => s.showAxes);
  const baseMode = useMapStore((s) => s.baseMode);
  const imagery = useMapStore((s) => s.imagery);
  const showRrn = useMapStore((s) => s.showRrn);
  const styleReady = useMapStore((s) => s.styleReady);
  const map = useMapStore((s) => s.map);
  const photos = usePhotoStore((s) => s.list);
  const selectedPhoto = usePhotoStore((s) => s.selectedId);
  const elements = useElementStore((s) => s.list);
  const selectedElement = useElementStore((s) => s.selectedId);
  const elementPick = useElementStore((s) => s.pick);
  const hiddenCats = useElementStore((s) => s.hidden);
  const elementsVisible = useElementStore((s) => s.visible);
  const activeProject = useSyncStore((s) => s.activeProject);

  useEffect(() => {
    const m = new maplibregl.Map({
      container: container.current!,
      style: OPENFREEMAP_STYLE,
      // centro/zoom fixos (não "bounds"): com o contentor ainda sem tamanho, fitBounds daria zoom 0 em (0,0)
      ...INITIAL_CAMERA,
      maxPitch: 70,
      attributionControl: { compact: true },
      hash: 'mapa',
    });
    // aproximar/afastar/norte: na barra flutuante (components/MapRail.tsx), com botões maiores para toque
    m.addControl(new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 140 }), 'bottom-right');
    // R2: em ecrãs pequenos a atribuição ocupava 3–4 linhas. Fica visível ao abrir e recolhe-se
    // sozinha passados 10 s (como o MapLibre já faz ao arrastar o mapa); o botão "i" volta a mostrá-la.
    const collapseAttrib = setTimeout(() => {
      if (m.getContainer().clientWidth >= 640) return;
      m.getContainer().querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
    }, 10_000);
    m.once('remove', () => clearTimeout(collapseAttrib));

    m.on('style.load', () => {
      const layers = m.getStyle().layers;
      baseOriginal.set(
        m,
        new Map(
          layers.map((l) => [
            l.id,
            {
              visible: (l.layout as { visibility?: string } | undefined)?.visibility !== 'none',
              minzoom: (l as { minzoom?: number }).minzoom ?? 0,
              maxzoom: (l as { maxzoom?: number }).maxzoom ?? 24,
              paint: (l.paint ?? {}) as Record<string, unknown>,
              filter: (l as { filter?: FilterSpecification }).filter,
            },
          ]),
        ),
      );
      // Imagem por baixo de todas as camadas vetoriais (logo após o fundo e relevo)
      const firstVector = layers.find((l) => l.type !== 'background' && l.type !== 'raster')?.id;
      for (const def of IMAGERY) {
        m.addSource(def.id, watchedSource(def.source));
        // A escalas pequenas o WMS da DGT devolve imagem vazia (branca): não pedir mosaicos.
        m.addLayer(
          { id: imageryLayerId(def.id), type: 'raster', source: def.id, minzoom: def.minZoom, layout: { visibility: 'none' } },
          firstVector,
        );
      }
      preferLocalNames(m);
      addRecentLayers(m, layers.find((l) => l.id.startsWith('highway-name'))?.id);
      setRrnStatus('loading');
      addRrnLayers(m, layers.find((l) => l.id.startsWith('highway-name'))?.id);
      const s = useMapStore.getState();
      applyBaseMode(m, s.baseMode, s.imagery);
      setRrnVisible(m, s.showRrn);
      addPkLayers(m);
      addOtherSurveysLayers(m);
      addMeasureLayers(m);
      addTrackLayers(m);
      addElementLayers(m);
      addPhotoLayers(m);
      addGpsLayers(m);
      setStyleReady(true);
    });

    // serviço da imagem em falha (ex.: certificado expirado do servidor): ≥ 3 mosaicos recusados em 20 s
    const imageryIds = new Set<string>(IMAGERY.map((i) => i.id));
    const fails = new Map<string, number[]>();
    m.on('sourcedata', (e) => {
      if (imageryIds.has(e.sourceId) && (e as unknown as { tile?: unknown }).tile && useMapStore.getState().imageryDown === e.sourceId) {
        fails.delete(e.sourceId);
        useMapStore.getState().setImageryDown(null);
      }
      if (e.sourceId === RRN_SOURCE && useMapStore.getState().rrnStatus === 'loading' && m.isSourceLoaded(RRN_SOURCE)) {
        setRrnStatus('ready');
      }
    });
    // serviço que responde com imagens em branco (não dá erro): avaliado quando o mapa acaba de carregar
    m.on('idle', () => {
      const s = useMapStore.getState();
      const def = IMAGERY.find((i) => i.id === s.imagery)!;
      s.setImageryBlank(s.baseMode !== 'map' && m.getZoom() >= def.minZoom && viewBlank(m, serviceOf(def.source)));
    });
    m.on('error', (e) => {
      const msg = e.error?.message ?? String(e.error);
      const src = (e as unknown as { sourceId?: string }).sourceId;
      if (src === RRN_SOURCE) setRrnStatus('error');
      if (src && imageryIds.has(src)) {
        const now = Date.now();
        const list = [...(fails.get(src) ?? []).filter((t) => now - t < 20000), now];
        fails.set(src, list);
        if (list.length >= 3) useMapStore.getState().setImageryDown(src as ImageryId);
      }
      // Falhas pontuais de mosaicos não bloqueiam; só o estilo base é crítico.
      if (!m.isStyleLoaded() && !src) setError(`Não foi possível carregar o mapa base: ${msg}`);
      console.warn('[mapa]', src ?? '', msg);
    });

    m.on('mousemove', (e) => setCursor([e.lngLat.lng, e.lngLat.lat]));
    m.on('mouseout', () => setCursor(null));
    bindVertexDrag(m);
    bindElementIcons(m);
    m.on('move', () => setZoom(m.getZoom()));
    setZoom(m.getZoom());

    // Clique em qualquer ponto: identificar estrada + PK (raio ≈ 12 px, entre 15 e 500 m)
    m.on('click', (e) => {
      // durante o desenho de uma medição o clique pertence à ferramenta de desenho
      if (useMeasureStore.getState().draft) return;
      // na revisão de um percurso o clique pertence à revisão
      if (useTrackStore.getState().reviewing) return;
      // registo de referência PK em modo "escolher no mapa"
      if (useRefUi.getState().picking) {
        useRefUi.getState().setPoint([e.lngLat.lng, e.lngLat.lat], 'mapa');
        return;
      }
      const box: [[number, number], [number, number]] = [[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]];
      // E7: indicar o local de uma fotografia sem posição
      // E9: desenho da posição de um elemento
      if (useElementStore.getState().pick) {
        if (handleVertexEditClick(m, e)) return;
        void useElementStore.getState().addPickPoint([e.lngLat.lng, e.lngLat.lat]);
        return;
      }
      if (usePhotoStore.getState().picking) {
        void usePhotoStore.getState().pickAt([e.lngLat.lng, e.lngLat.lat]);
        return;
      }
      const elHit = m.getLayer(ELEMENT_CLICKABLE[0]) ? m.queryRenderedFeatures(box, { layers: ELEMENT_CLICKABLE })[0] : undefined;
      if (elHit) {
        useElementStore.getState().select(String(elHit.properties.id));
        return;
      }
      const photo = m.getLayer(PHOTO_LAYER) ? m.queryRenderedFeatures(box, { layers: [PHOTO_LAYER] })[0] : undefined;
      if (photo) {
        usePhotoStore.getState().select(String(photo.properties.id));
        return;
      }
      const meas = m.getLayer(SAVED_CLICKABLE[0]) ? m.queryRenderedFeatures(box, { layers: SAVED_CLICKABLE })[0] : undefined;
      if (meas) {
        useMeasureStore.getState().select(String(meas.properties.id));
        return;
      }
      // E8: outro levantamento (só leitura) — mostra de onde vem, sem selecionar nada
      const other = m.getLayer(OTHER_SURVEYS_CLICKABLE[0]) ? m.queryRenderedFeatures(box, { layers: OTHER_SURVEYS_CLICKABLE })[0] : undefined;
      if (other) {
        const el = document.createElement('div');
        el.className = 'text-xs text-slate-800';
        const add = (t: string, cls: string) => {
          const d = document.createElement('div');
          d.className = cls;
          d.textContent = t;
          el.appendChild(d);
        };
        add(`Levantamento "${other.properties.survey}"`, 'font-semibold');
        add(String(other.properties.title ?? ''), '');
        add(String(other.properties.detail ?? ''), 'text-slate-600');
        add('Só leitura: para alterar, torne este levantamento o ativo.', 'mt-1 text-slate-500');
        new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setDOMContent(el).addTo(m);
        return;
      }
      const ll: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      const maxDist = Math.min(500, Math.max(15, 12 * metersPerPixel(ll[1], m.getZoom())));
      // referência observada > marco importado > marca calculada (a ordem de PK_CLICKABLE)
      const hits = m.getLayer('pk-ref') ? m.queryRenderedFeatures(box, { layers: PK_CLICKABLE }) : [];
      const hit = PK_CLICKABLE.map((id) => hits.find((h) => h.layer.id === id)).find(Boolean);
      const at = hit ? (hit.geometry as unknown as { coordinates: [number, number] }).coordinates : ll;
      if (hit?.layer.id === 'pk-ref') setPicked({ lngLat: at, maxDist, refId: String(hit.properties.refId) });
      else if (hit?.layer.id === 'pk-marker') setPicked({ lngLat: at, maxDist, marker: hit.properties as Picked['marker'] });
      else setPicked({ lngLat: at, maxDist });
    });
    for (const id of ['rrn-line', PHOTO_LAYER, ...ELEMENT_CLICKABLE, ...PK_CLICKABLE, ...SAVED_CLICKABLE, ...OTHER_SURVEYS_CLICKABLE]) {
      m.on('mouseenter', id, () => !useMeasureStore.getState().draft && (m.getCanvas().style.cursor = 'pointer'));
      m.on('mouseleave', id, () => !useMeasureStore.getState().draft && (m.getCanvas().style.cursor = ''));
    }

    setMap(m);
    if (import.meta.env.DEV) {
      // inspeção em desenvolvimento (não incluído no build de produção)
      Object.assign(window, { __map: m, __stores: { measure: useMeasureStore, pk: usePkStore, map: useMapStore, track: useTrackStore } });
    }
    return () => {
      setStyleReady(false);
      setMap(null);
      m.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (map && styleReady) applyBaseMode(map, baseMode, imagery);
  }, [map, styleReady, baseMode, imagery]);

  // E7: fotografias do projeto ativo
  useEffect(() => {
    void usePhotoStore.getState().load();
    void useElementStore.getState().load();
    void useOtherSurveys.getState().load();
  }, [activeProject]);
  // E8: outros levantamentos (recarregados no fim de cada sincronização)
  const otherData = useOtherSurveys((s) => s.data);
  const syncBusy = useSyncStore((s) => s.busy);
  useEffect(() => {
    if (!syncBusy) void useOtherSurveys.getState().load();
  }, [syncBusy]);
  useEffect(() => {
    if (map && styleReady) setOtherSurveysData(map, otherData);
  }, [map, styleReady, otherData]);
  useEffect(() => {
    if (map && styleReady) setPhotoData(map, photos, selectedPhoto);
  }, [map, styleReady, photos, selectedPhoto]);
  useEffect(() => {
    if (map && styleReady) setElementData(map, elements, { selectedId: selectedElement, hidden: hiddenCats, visible: elementsVisible });
  }, [map, styleReady, elements, selectedElement, hiddenCats, elementsVisible]);
  useEffect(() => {
    if (map && styleReady) setElementDraft(map, elementPick);
  }, [map, styleReady, elementPick]);

  // Dados de PK (reconstruídos sempre que os conjuntos mudam)
  useEffect(() => {
    if (!map || !styleReady) return;
    const engine = usePkStore.getState().engine;
    setPkData(map, engine?.ticksGeoJSON(100) ?? null, engine?.markersGeoJSON() ?? null, engine?.refsGeoJSON() ?? null, engine?.calibLinesGeoJSON() ?? null, engine?.axesGeoJSON() ?? null);
  }, [map, styleReady, pkVersion]);

  useEffect(() => {
    if (map && styleReady) setPkDisplay(map, { showTicks, showMarkers, tickMinZoom, showAxes });
  }, [map, styleReady, showTicks, showMarkers, tickMinZoom, showAxes]);

  useEffect(() => {
    if (!map || !styleReady) return;
    setRrnVisible(map, showRrn);
    if (!showRrn) return setShields(map, []);
    let alive = true;
    void loadRrnIndex().then((roads) => alive && setShields(map, roads.map((r) => r.ref)), () => undefined); // sem a lista, ficam as duas
    return () => {
      alive = false;
    };
  }, [map, styleReady, showRrn]);

  // ruas e nomes: versão nova do mapa aplicada com a aplicação aberta
  useEffect(() => {
    if (map && styleReady) return watchCartography(map);
  }, [map, styleReady]);
  const showRecent = useCartoStore((s) => s.showRecent);
  useEffect(() => {
    if (map && styleReady) setRecentVisible(map, showRecent, baseMode);
  }, [map, styleReady, showRecent, baseMode]);

  const imageryDown = useMapStore((s) => s.imageryDown);
  const baseModeNow = useMapStore((s) => s.baseMode);
  const imageryNow = useMapStore((s) => s.imagery);
  const imageryBlank = useMapStore((s) => s.imageryBlank);
  const downLabel = IMAGERY.find((i) => i.id === imageryDown)?.label;

  return (
    <div className="absolute inset-0">
      {/* h-full em vez de absolute: o MapLibre impõe position: relative no contentor */}
      <div ref={container} className="h-full w-full" aria-label="Mapa" />
      {imageryDown && imageryDown === imageryNow && baseModeNow !== 'map' && (
        <div role="alert" className="absolute left-2 right-[4.5rem] top-2 z-20 rounded-lg border border-amber-500/70 bg-slate-900/95 px-3 py-2 text-xs text-amber-100 shadow-xl sm:right-auto sm:max-w-md pointer-coarse:text-sm">
          <b>{downLabel}: o serviço da DGT não está a responder.</b> A imagem não carrega (por exemplo, certificado do servidor da DGT expirado). O resto da aplicação funciona; os dados não são afetados.
          <button onClick={() => useMapStore.getState().setBaseMode('map')} className="mt-1.5 block rounded bg-slate-700 px-2.5 py-1.5 font-medium text-slate-100 hover:bg-slate-600">
            Mudar para Mapa
          </button>
        </div>
      )}
      {imageryBlank && imageryDown !== imageryNow && baseModeNow !== 'map' && (
        <div role="alert" className="absolute left-2 right-[4.5rem] top-2 z-20 rounded-lg border border-amber-500/70 bg-slate-900/95 px-3 py-2 text-xs text-amber-100 shadow-xl sm:right-auto sm:max-w-md pointer-coarse:text-sm">
          <b>{IMAGERY.find((i) => i.id === imageryNow)?.label}: sem imagem nesta zona.</b> O serviço da DGT respondeu com a imagem em branco. Os seus dados não são afetados.
          <button onClick={() => useMapStore.getState().setBaseMode('map')} className="mt-1.5 block rounded bg-slate-700 px-2.5 py-1.5 font-medium text-slate-100 hover:bg-slate-600">
            Mudar para Mapa
          </button>
        </div>
      )}
      {error && (
        <div className="absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded border border-red-700 bg-red-950/95 px-4 py-2 text-sm text-red-100 shadow">
          {error}
        </div>
      )}
    </div>
  );
}
