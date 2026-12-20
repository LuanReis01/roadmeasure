/**
 * O que se vê por cima da fotografia aérea. As linhas das estradas vêm de outras fontes (OpenStreetMap e
 * Infraestruturas de Portugal) e não coincidem com o alcatrão ao pormenor: duas faixas desencontradas
 * tapavam a pintura que se quer medir. Sobre a fotografia ficam os nomes; as linhas saem ao aproximar.
 */
import type { ExpressionSpecification, FilterSpecification, Map as MlMap } from 'maplibre-gl';

/** Entre estes dois zooms as linhas desaparecem; a partir do 16 já se mede sobre a fotografia. */
export const LINES_FADE = [15, 16] as const;

/** Opacidade normal e, sobre a fotografia, de perto. A estrada escolhida fica só marcada ao de leve. */
const LINES: Record<string, [normal: number, near: number]> = {
  'rrn-casing': [0.55, 0],
  'rrn-line': [0.9, 0],
  'rrn-highlight': [0.85, 0.35],
  'pk-calib-line': [0.55, 0],
};

export const lineOpacity = (id: string, photo: boolean): number | ExpressionSpecification => {
  const [normal, near] = LINES[id];
  return photo ? ['interpolate', ['linear'], ['zoom'], LINES_FADE[0], normal, LINES_FADE[1], near] : normal;
};

export function setLinesOverPhoto(map: Pick<MlMap, 'getLayer' | 'setPaintProperty'>, photo: boolean) {
  for (const id of Object.keys(LINES)) if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', lineOpacity(id, photo));
}

/** Nomes das ruas: cinzentos e sem contorno no estilo do mapa; sobre a fotografia, brancos com contorno escuro. */
export const isStreetName = (id: string) => id.startsWith('highway-name-');
const NAME_PAINT = { 'text-color': ['#666', '#ffffff'], 'text-halo-color': ['rgba(0,0,0,0)', '#0f172a'], 'text-halo-width': [1, 1.6] } as const;

/** @param original pintura da camada no estilo do mapa; @param photoZoom zoom em que entra a fotografia */
export function streetNamePaint(original: Record<string, unknown>, photo: boolean, photoZoom: number): [string, unknown][] {
  return Object.entries(NAME_PAINT).map(([k, [fallback, over]]) => {
    const base = original[k] ?? fallback;
    return [k, photo ? ['step', ['zoom'], base, photoZoom, over] : base];
  });
}

export const isRoadShield = (id: string) => /shield/.test(id);

/** "ER1-7" (Infraestruturas de Portugal) → "ER 1-7" (OpenStreetMap). */
export const osmRef = (ref: string): string | null => (/^(A|IP|IC|EN|ER)\d/.test(ref) ? ref.replace(/^[A-Z]+/, '$& ') : null);

/** Tira a placa do OpenStreetMap às estradas que já levam a etiqueta da rede nacional. */
export function shieldFilter(original: FilterSpecification | undefined, rrnRefs: string[]): FilterSpecification | undefined {
  const refs = [...new Set(rrnRefs.map(osmRef).filter((r) => r !== null))];
  if (!refs.length) return original;
  const other = ['match', ['to-string', ['get', 'ref']], refs, false, true];
  return (original ? ['all', original, other] : other) as FilterSpecification;
}
