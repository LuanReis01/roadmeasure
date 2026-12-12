/**
 * Fontes cartográficas. Cada fonte está documentada em docs/INTEGRACOES.md.
 * Para acrescentar uma fonte nova (ex.: Google, Esri, WMTS próprio), adicionar aqui —
 * o MapView não precisa de ser alterado.
 */
import type { RasterSourceSpecification } from 'maplibre-gl';

export const OPENFREEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

export type ImageryId = 'dgt-ortos2021' | 'dgt-ortosat2023';

export interface ImageryDef {
  id: ImageryId;
  label: string;
  description: string;
  source: RasterSourceSpecification;
}

function dgtWms(base: string, layer: string, attribution: string): RasterSourceSpecification {
  return {
    type: 'raster',
    tiles: [
      `${base}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=512&HEIGHT=512&FORMAT=image/jpeg`,
    ],
    tileSize: 512,
    // Limite ao território do Continente (evita pedidos inúteis fora da cobertura)
    bounds: [-9.6, 36.85, -6.15, 42.2],
    minzoom: 6,
    maxzoom: 20,
    attribution,
  };
}

export const IMAGERY: ImageryDef[] = [
  {
    id: 'dgt-ortos2021',
    label: 'Ortofotomapa DGT 2021',
    description: 'Ortofotos oficiais 25 cm (Continente). Melhor para medir marcações.',
    source: dgtWms(
      'https://cartografia.dgterritorio.gov.pt/wms/ortos2021',
      'Ortos2021-RGB',
      '<a href="https://www.dgterritorio.gov.pt/" target="_blank" rel="noopener">© DGT — Ortos2021</a>',
    ),
  },
  {
    id: 'dgt-ortosat2023',
    label: 'Satélite DGT 2023',
    description: 'Imagem de satélite de muito alta resolução, cor verdadeira (Continente).',
    source: dgtWms(
      'https://ortos.dgterritorio.gov.pt/wms/ortosat2023',
      'ortoSat2023-CorVerdadeira',
      '<a href="https://www.dgterritorio.gov.pt/" target="_blank" rel="noopener">© DGT — OrtoSat2023</a>',
    ),
  },
];

export type BaseMode = 'satellite' | 'hybrid' | 'map';

export const BASE_MODES: { id: BaseMode; label: string }[] = [
  { id: 'satellite', label: 'Satélite' },
  { id: 'hybrid', label: 'Híbrido' },
  { id: 'map', label: 'Mapa' },
];

/**
 * Camadas do estilo OpenFreeMap "liberty" que se mantêm visíveis sobre a imagem no modo híbrido:
 * estradas (linhas), nomes/escudos de estradas e localidades.
 */
export function isHybridOverlayLayer(id: string, type: string): boolean {
  if (type === 'symbol') {
    return /^(highway-|road_shield|label_|airport|water_name)/.test(id);
  }
  if (type === 'line') {
    return /^(road_|bridge_|tunnel_)(motorway|trunk|primary|secondary|link)/.test(id) && !id.includes('casing');
  }
  return false;
}
