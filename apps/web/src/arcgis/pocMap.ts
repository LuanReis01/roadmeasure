/**
 * Prova de conceito: mapa ArcGIS Maps SDK for JavaScript (experimental, independente do mapa
 * MapLibre da aplicação). Cálculos de PK e medições continuam a ser do RoadMeasure; o ArcGIS
 * só desenha, captura geometrias e (para comparação) calcula comprimentos/áreas geodésicos.
 */
import esriConfig from '@arcgis/core/config.js';
import EsriMap from '@arcgis/core/Map.js';
import MapView from '@arcgis/core/views/MapView.js';
import Basemap from '@arcgis/core/Basemap.js';
import WMSLayer from '@arcgis/core/layers/WMSLayer.js';
import WebTileLayer from '@arcgis/core/layers/WebTileLayer.js';
import GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer.js';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer.js';
import Graphic from '@arcgis/core/Graphic.js';
import Polyline from '@arcgis/core/geometry/Polyline.js';
import Polygon from '@arcgis/core/geometry/Polygon.js';
import Point from '@arcgis/core/geometry/Point.js';
import TileInfo from '@arcgis/core/layers/support/TileInfo.js';
import SketchViewModel from '@arcgis/core/widgets/Sketch/SketchViewModel.js';
import Locate from '@arcgis/core/widgets/Locate.js';
import * as projectOp from '@arcgis/core/geometry/operators/projectOperator.js';
import SpatialReference from '@arcgis/core/geometry/SpatialReference.js';
import * as geodeticLengthOp from '@arcgis/core/geometry/operators/geodeticLengthOperator.js';
import * as geodeticAreaOp from '@arcgis/core/geometry/operators/geodeticAreaOperator.js';
import { measure, type LonLat } from '@roadmeasure/geo';
import { RRN_CLASS_COLORS, RRN_URL } from '../map/rrnLayer';

const WGS84 = new SpatialReference({ wkid: 4326 });
/** Converte qualquer geometria da vista para WGS84 (operador de projeção do SDK). */
const toWgs84 = (g: Parameters<typeof projectOp.projectExecute>[0]) => (g.spatialReference?.wkid === 4326 ? g : projectOp.projectExecute(g, WGS84)!);

export type BasemapId = 'dgt-ortos2021' | 'dgt-ortosat2023' | 'osm' | 'hibrido-dgt' | 'esri-imagery' | 'esri-hybrid' | 'esri-topo';

export const BASEMAPS: { id: BasemapId; label: string; kind: 'satélite' | 'cartográfico' | 'híbrido'; esri: boolean; note: string }[] = [
  { id: 'dgt-ortos2021', label: 'Ortofotomapa DGT 2021 (WMS)', kind: 'satélite', esri: false, note: 'Oficial, gratuito, sem chave.' },
  { id: 'dgt-ortosat2023', label: 'Satélite DGT 2023 (WMS)', kind: 'satélite', esri: false, note: 'Oficial, gratuito, sem chave.' },
  { id: 'hibrido-dgt', label: 'Híbrido: ortofoto DGT + rede IP com rótulos', kind: 'híbrido', esri: false, note: 'Sem chave.' },
  { id: 'osm', label: 'OpenStreetMap (raster)', kind: 'cartográfico', esri: false, note: 'Só para teste: política de uso dos mosaicos OSM.' },
  { id: 'esri-imagery', label: 'Esri World Imagery', kind: 'satélite', esri: true, note: 'Requer sessão Location Platform.' },
  { id: 'esri-hybrid', label: 'Esri Imagery + rótulos (híbrido)', kind: 'híbrido', esri: true, note: 'Requer sessão Location Platform.' },
  { id: 'esri-topo', label: 'Esri Topographic', kind: 'cartográfico', esri: true, note: 'Requer sessão Location Platform.' },
];

const DGT = '<a href="https://www.dgterritorio.gov.pt/">© DGT</a>';
const dgtWms = (url: string, layer: string, title: string) =>
  new WMSLayer({ url, sublayers: [{ name: layer }], title, copyright: DGT, imageFormat: 'image/jpeg' } as ConstructorParameters<typeof WMSLayer>[0]);

function makeBasemap(id: BasemapId): Basemap {
  switch (id) {
    case 'dgt-ortos2021':
    case 'hibrido-dgt':
      return new Basemap({ baseLayers: [dgtWms('https://cartografia.dgterritorio.gov.pt/wms/ortos2021', 'Ortos2021-RGB', 'DGT Ortos2021')], title: id });
    case 'dgt-ortosat2023':
      return new Basemap({ baseLayers: [dgtWms('https://ortos.dgterritorio.gov.pt/wms/ortosat2023', 'ortoSat2023-CorVerdadeira', 'DGT OrtoSat2023')], title: id });
    case 'osm':
      return new Basemap({
        baseLayers: [new WebTileLayer({ urlTemplate: 'https://tile.openstreetmap.org/{level}/{col}/{row}.png', copyright: '© OpenStreetMap contributors' })],
        title: id,
      });
    case 'esri-imagery':
      return new Basemap({ style: { id: 'arcgis/imagery/standard' } } as ConstructorParameters<typeof Basemap>[0]);
    case 'esri-hybrid':
      return new Basemap({ style: { id: 'arcgis/imagery' } } as ConstructorParameters<typeof Basemap>[0]);
    case 'esri-topo':
      return new Basemap({ style: { id: 'arcgis/topographic' } } as ConstructorParameters<typeof Basemap>[0]);
  }
}

/** Pede ao SERVIDOR um token de sessão de mapa base (a chave nunca chega ao navegador). */
export async function enableEsriBasemaps(): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/arcgis/basemap-session?styleFamily=arcgis').catch(() => null);
  if (!res) return { ok: false, message: 'Servidor RoadMeasure indisponível.' };
  const body = (await res.json().catch(() => ({}))) as { sessionToken?: string; endTime?: number; error?: string };
  if (!body.sessionToken) return { ok: false, message: body.error ?? `HTTP ${res.status}` };
  esriConfig.apiKeys.basemapStyles = body.sessionToken;
  return { ok: true, message: `Sessão ativa até ${body.endTime ? new Date(body.endTime).toLocaleTimeString('pt-PT') : '—'}.` };
}

export interface Measured {
  id: string;
  kind: 'linha' | 'area';
  coords: LonLat[];
  roadmeasure: { length: number; area: number };
  arcgis: { length: number; area: number };
}

export interface PocCallbacks {
  onRoadClick(attrs: Record<string, unknown> | null, lonLat: LonLat): void;
  onMeasured(m: Measured): void;
  onLocate(p: { lonLat: LonLat; accuracy: number }): void;
  onError(msg: string): void;
}

export class PocMap {
  readonly view: MapView;
  readonly map: EsriMap;
  readonly rrn: GeoJSONLayer;
  readonly selection = new GraphicsLayer({ title: 'Estrada selecionada' });
  readonly pk = new GraphicsLayer({ title: 'PK (observados e calculados)' });
  readonly sketchLayer = new GraphicsLayer({ title: 'Desenhos' });
  readonly imported = new GraphicsLayer({ title: 'Eixos importados' });
  readonly sketch: SketchViewModel;
  private seq = 0;

  constructor(container: HTMLDivElement, private cb: PocCallbacks) {
    this.rrn = new GeoJSONLayer({
      url: RRN_URL,
      title: 'Rede Rodoviária Nacional (IP, CC-BY 4.0)',
      copyright: 'Rede Rodoviária Nacional © Infraestruturas de Portugal (CC-BY)',
      outFields: ['*'],
      renderer: {
        type: 'unique-value',
        field: 'cls',
        defaultSymbol: { type: 'simple-line', color: RRN_CLASS_COLORS.OUTRA.color, width: 1.5 },
        uniqueValueInfos: Object.entries(RRN_CLASS_COLORS).map(([value, c]) => ({
          value,
          label: c.label,
          symbol: { type: 'simple-line', color: c.color, width: value === 'A' || value === 'IP' ? 3 : value === 'RAMO' ? 1 : 2 },
        })),
      },
      labelingInfo: [
        {
          labelExpressionInfo: { expression: '$feature.ref' },
          labelPlacement: 'center-along',
          symbol: { type: 'text', color: 'white', haloColor: '#0f172a', haloSize: 1.5, font: { size: 10, weight: 'bold' } },
          minScale: 150000,
        },
      ],
    } as ConstructorParameters<typeof GeoJSONLayer>[0]);
    this.map = new EsriMap({ basemap: makeBasemap('dgt-ortos2021'), layers: [this.rrn, this.imported, this.selection, this.pk, this.sketchLayer] });
    // Web Mercator fixo: sem isto a vista adota o 1.º sistema do WMS (EPSG:4326) e a imagem fica deformada
    const webMercator = new SpatialReference({ wkid: 3857 });
    this.view = new MapView({
      container,
      map: this.map,
      center: [-8.2, 39.6],
      zoom: 7,
      spatialReference: webMercator,
      // um mapa base WMS não tem níveis de zoom: usar os níveis Web Mercator normais (botões +/− e zoom)
      constraints: { snapToZoom: false, lods: TileInfo.create({ spatialReference: webMercator, numLODs: 23 }).lods },
    });

    const locate = new Locate({ view: this.view, useHeadingEnabled: false, goToOverride: (view, opts) => view.goTo(opts.target, { duration: 600 }) } as ConstructorParameters<typeof Locate>[0]);
    this.view.ui.add(locate, 'top-left');
    locate.on('locate', (e: { position: GeolocationPosition }) =>
      this.cb.onLocate({ lonLat: [e.position.coords.longitude, e.position.coords.latitude], accuracy: e.position.coords.accuracy }),
    );
    locate.on('locate-error', (e: { error: { message?: string } }) => this.cb.onError(`GPS: ${e.error?.message ?? 'erro'}`));

    this.sketch = new SketchViewModel({ view: this.view, layer: this.sketchLayer, defaultCreateOptions: { mode: 'click' } } as ConstructorParameters<typeof SketchViewModel>[0]);
    this.sketch.on('create', (e) => {
      if (e.state === 'complete' && e.graphic) this.measureGraphic(e.graphic);
    });
    this.sketch.on('update', (e: { state: string; graphics: Graphic[] }) => {
      if (e.state === 'complete') for (const g of e.graphics) this.measureGraphic(g);
    });

    this.view.on('click', async (e) => {
      if (this.sketch.state === 'active') return;
      const g84 = toWgs84(e.mapPoint) as Point;
      const ll: LonLat = [g84.x, g84.y];
      const hit = await this.view.hitTest(e, { include: [this.rrn] });
      const g = hit.results.find((r) => r.type === 'graphic') as { graphic: Graphic } | undefined;
      if (g) return this.cb.onRoadClick(g.graphic.attributes as Record<string, unknown>, ll);
      // linhas finas: tolerância de ~8 px através de uma consulta espacial à camada
      const q = await this.rrn.queryFeatures({
        geometry: e.mapPoint,
        distance: 8 * this.view.resolution,
        units: 'meters',
        where: "cls <> 'RAMO'",
        outFields: ['*'],
        returnGeometry: false,
      });
      this.cb.onRoadClick((q.features[0]?.attributes as Record<string, unknown>) ?? null, ll);
    });
  }

  setBasemap(id: BasemapId) {
    this.map.basemap = makeBasemap(id);
    this.rrn.labelsVisible = true;
    this.rrn.opacity = id === 'hibrido-dgt' ? 1 : 0.9;
  }

  showRoad(axes: LonLat[][]) {
    this.selection.removeAll();
    if (!axes.length) return;
    const line = new Polyline({ paths: axes, spatialReference: { wkid: 4326 } });
    this.selection.add(new Graphic({ geometry: line, symbol: { type: 'simple-line', color: [34, 211, 238, 0.9], width: 6 } as unknown as Graphic['symbol'] }));
    void this.view.goTo(line.extent!.clone().expand(1.15), { duration: 800 });
  }

  showPk(refs: { lonLat: LonLat; label: string; status: string }[], ticks: { lonLat: LonLat; label: string; major: boolean }[]) {
    this.pk.removeAll();
    for (const t of ticks)
      this.pk.add(
        new Graphic({
          geometry: new Point({ x: t.lonLat[0], y: t.lonLat[1], spatialReference: { wkid: 4326 } }),
          symbol: { type: 'simple-marker', size: t.major ? 6 : 4, color: 'white', outline: { color: '#0f172a', width: 1 } } as unknown as Graphic['symbol'],
          attributes: { tipo: 'PK calculado', pk: t.label },
        }),
      );
    for (const t of ticks.filter((x) => x.major))
      this.pk.add(
        new Graphic({
          geometry: new Point({ x: t.lonLat[0], y: t.lonLat[1], spatialReference: { wkid: 4326 } }),
          symbol: { type: 'text', text: `${t.label} (calc.)`, color: 'white', haloColor: '#0f172a', haloSize: 1.5, yoffset: 10, font: { size: 10 } } as unknown as Graphic['symbol'],
        }),
      );
    for (const r of refs) {
      const pt = new Point({ x: r.lonLat[0], y: r.lonLat[1], spatialReference: { wkid: 4326 } });
      const color = r.status === 'validada' ? '#0891b2' : r.status === 'rejeitada' ? '#64748b' : '#f59e0b';
      this.pk.add(new Graphic({ geometry: pt, symbol: { type: 'simple-marker', style: 'diamond', size: 14, color, outline: { color: 'white', width: 2 } } as unknown as Graphic['symbol'], attributes: { tipo: 'PK observado', pk: r.label } }));
      this.pk.add(new Graphic({ geometry: pt, symbol: { type: 'text', text: `◆ ${r.label}`, color: 'white', haloColor: '#0e7490', haloSize: 2, yoffset: 14, font: { size: 11, weight: 'bold' } } as unknown as Graphic['symbol'] }));
    }
  }

  showImported(roadLines: Map<string, LonLat[][]>) {
    this.imported.removeAll();
    const all: LonLat[][] = [];
    for (const [road, lines] of roadLines) {
      all.push(...lines);
      this.imported.add(
        new Graphic({
          geometry: new Polyline({ paths: lines, spatialReference: { wkid: 4326 } }),
          symbol: { type: 'simple-line', color: [236, 72, 153, 0.95], width: 3, style: 'short-dash' } as unknown as Graphic['symbol'],
          attributes: { estrada: road },
        }),
      );
    }
    if (all.length) void this.view.goTo(new Polyline({ paths: all, spatialReference: { wkid: 4326 } }).extent!.clone().expand(1.2), { duration: 800 });
  }

  draw(kind: 'polyline' | 'polygon') {
    this.sketch.create(kind);
  }

  private measureGraphic(g: Graphic) {
    const geo = toWgs84(g.geometry!) as Polyline | Polygon;
    const isLine = geo.type === 'polyline';
    const coords = ((isLine ? (geo as Polyline).paths[0] : (geo as Polygon).rings[0]) ?? []).map((c) => [c[0], c[1]] as LonLat);
    const rm = measure(isLine ? 'linha' : 'area', coords);
    const arc = {
      length: geodeticLengthOp.geodeticLengthExecute(isLine ? geo : new Polyline({ paths: [(geo as Polygon).rings[0]], spatialReference: geo.spatialReference }), { curveType: 'geodesic' }),
      area: isLine ? 0 : Math.abs(geodeticAreaOp.geodeticAreaExecute(geo, { curveType: 'geodesic' })),
    };
    const id = (g.attributes?.id as string) ?? `g${++this.seq}`;
    g.attributes = { ...(g.attributes ?? {}), id };
    this.cb.onMeasured({ id, kind: isLine ? 'linha' : 'area', coords, roadmeasure: { length: rm.length, area: rm.area }, arcgis: arc });
  }

  async ready() {
    if (!projectOp.projectIsLoaded()) await projectOp.projectLoad();
    if (!geodeticLengthOp.geodeticLengthIsLoaded()) await geodeticLengthOp.geodeticLengthLoad();
    if (!geodeticAreaOp.geodeticAreaIsLoaded()) await geodeticAreaOp.geodeticAreaLoad();
    await this.view.when();
  }

  destroy() {
    this.view.destroy();
  }
}

/** GeoJSON (WGS84, RFC 7946) das geometrias desenhadas, com as medições dos dois motores. */
export function measuredToGeoJSON(items: Measured[]) {
  return {
    type: 'FeatureCollection',
    features: items.map((m) => ({
      type: 'Feature',
      geometry: m.kind === 'linha' ? { type: 'LineString', coordinates: m.coords } : { type: 'Polygon', coordinates: [m.coords] },
      properties: {
        id: m.id,
        tipo: m.kind,
        comprimento_m_roadmeasure: +m.roadmeasure.length.toFixed(3),
        comprimento_m_arcgis: +m.arcgis.length.toFixed(3),
        area_m2_roadmeasure: m.kind === 'area' ? +m.roadmeasure.area.toFixed(3) : null,
        area_m2_arcgis: m.kind === 'area' ? +m.arcgis.area.toFixed(3) : null,
        origem: 'RoadMeasure — prova de conceito ArcGIS',
      },
    })),
  };
}
