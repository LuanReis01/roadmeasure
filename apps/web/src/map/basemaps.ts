/**
 * Fontes cartográficas. Cada fonte está documentada em docs/INTEGRACOES.md.
 * Para acrescentar uma fonte nova (ex.: Google, Esri, WMTS próprio), adicionar aqui —
 * o MapView não precisa de ser alterado.
 */
import type { RasterSourceSpecification } from 'maplibre-gl';

export const OPENFREEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

export type ImageryId = 'dgt-ortos2025';
/** Imagens que a aplicação já não mostra (decisão do utilizador, 2026-12-20: só a mais atual). */
export type RetiredImageryId = 'dgt-ortos2021' | 'dgt-ortosat2023';

/**
 * Zoom em que entram os Ortos2025. Até 12 o serviço responde em branco (limite de 1:50 000);
 * no 13 demora 4 a 10 s por mosaico, no 14 cerca de 1 a 2 s (medido a 18/12/2026).
 */
export const ORTHO_TILE_MIN_ZOOM = 14;

export interface ImageryDef {
  id: ImageryId;
  label: string;
  description: string;
  source: RasterSourceSpecification;
  /** Ano da cobertura. */
  year: number;
  /** Zoom a partir do qual o serviço dá imagem; antes disso mostra-se o mapa. */
  minZoom: number;
  /** Resolução no terreno (m por píxel da imagem). */
  gsd: number;
  /** Pode ser usada para medir em trabalho comercial (ferramentas Rotunda / Meia rotunda). */
  measurable: boolean;
  /** Condições de utilização (resumo, ver docs/INTEGRACOES.md). */
  terms: string;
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
    id: 'dgt-ortos2025',
    label: 'Ortofotomapa DGT 2025',
    description: 'A mais recente: fotografia aérea oficial de março a julho de 2025, 25 cm (Continente). Serve para medir.',
    year: 2025,
    gsd: 0.25,
    minZoom: ORTHO_TILE_MIN_ZOOM,
    measurable: true,
    terms: 'CC BY 4.0: uso livre, também comercial, com a menção "Fonte: Direção-Geral do Território (DGT)".',
    source: dgtWms(
      'https://cartografia.dgterritorio.gov.pt/wms/ortos2025',
      'Ortos2025-RGB',
      'Fonte: <a href="https://www.dgterritorio.gov.pt/" target="_blank" rel="noopener">Direção-Geral do Território (DGT)</a>, ortofotos 2025, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>',
    ),
  },
];

/**
 * Endereços das imagens retiradas: só para reconhecer e apagar as áreas sem rede que foram guardadas com
 * elas (features/offline/areas.ts). Não entram no mapa.
 */
export const RETIRED_IMAGERY: Record<RetiredImageryId, { label: string; tiles: string }> = {
  'dgt-ortos2021': { label: 'Ortofotomapa DGT 2021', tiles: dgtWms('https://cartografia.dgterritorio.gov.pt/wms/ortos2021', 'Ortos2021-RGB', '').tiles![0] },
  'dgt-ortosat2023': { label: 'Satélite DGT 2023', tiles: dgtWms('https://ortos.dgterritorio.gov.pt/wms/ortosat2023', 'ortoSat2023-CorVerdadeira', '').tiles![0] },
};

/** Imagem usada para medir rotundas: a cobertura aérea mais recente com licença compatível. */
export const MEASURE_IMAGERY: ImageryId = 'dgt-ortos2025';

export type BaseMode = 'satellite' | 'hybrid' | 'map';

export const BASE_MODES: { id: BaseMode; label: string }[] = [
  { id: 'satellite', label: 'Satélite' },
  { id: 'hybrid', label: 'Híbrido' },
  { id: 'map', label: 'Mapa' },
];

/**
 * Camadas do estilo OpenFreeMap "liberty" que se mantêm visíveis sobre a imagem no modo híbrido:
 * só nomes e placas. As linhas das estradas tapavam a pintura (ver overPhoto.ts).
 */
export function isHybridOverlayLayer(id: string, type: string): boolean {
  return type === 'symbol' && /^(highway-|road_shield|label_|airport|water_name)/.test(id);
}
