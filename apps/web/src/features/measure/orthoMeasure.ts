/**
 * Rotunda / meia rotunda sobre a ortofoto: imagem a usar, condições para medir e metadados guardados
 * com cada medição (fonte, ano, resolução, zoom, incerteza). O cálculo é o de @roadmeasure/geo
 * (circle.ts); aqui só se junta o contexto do mapa.
 */
import { centroidLonLat, orthoCurve, pointSigma, type LonLat } from '@roadmeasure/geo';
import { IMAGERY, MEASURE_IMAGERY, type BaseMode, type ImageryId } from '../../map/basemaps';
import { metersPerPixel, useMapStore } from '../../store/mapStore';
import type { OrthoMeta } from './db';

/** Zoom a partir do qual um píxel do ecrã é menor do que a resolução da ortofoto (≈ 0,25 m). */
export const ORTHO_MIN_ZOOM = 18;
/** Abaixo deste zoom não se deixa concluir (cada píxel do ecrã vale > ~1 m). */
export const ORTHO_HARD_MIN_ZOOM = 16;

export const measureImagery = () => IMAGERY.find((i) => i.id === MEASURE_IMAGERY)!;

/** Põe o mapa na ortofoto usada para medir (modo Satélite, sem as linhas do mapa por cima). */
export function showMeasureImagery(): void {
  const s = useMapStore.getState();
  if (s.imagery !== MEASURE_IMAGERY) s.setImagery(MEASURE_IMAGERY);
  if (s.baseMode !== 'satellite') s.setBaseMode('satellite');
}

/** Problema que impede medir com a imagem/zoom atuais (null = pode medir). */
export function orthoBlocker(
  baseMode: BaseMode,
  imagery: ImageryId,
  zoom: number,
  imageryDown: ImageryId | null = null,
  points: LonLat[] = [],
  imageryBlank = false,
): string | null {
  if (baseMode === 'map') return 'O mapa não mostra a ortofoto: mude para Satélite.';
  if (imageryDown === imagery) return 'A ortofoto não está a carregar (serviço da DGT em falha): não é possível medir sem ver a imagem.';
  const img = IMAGERY.find((i) => i.id === imagery);
  if (!img?.measurable) return `A imagem "${img?.label ?? imagery}" é só de consulta (licença). Use o ${measureImagery().label}.`;
  const b = img.source.bounds;
  if (b && points.some(([x, y]) => x < b[0] || y < b[1] || x > b[2] || y > b[3])) return 'Fora da cobertura da ortofoto (só Portugal Continental).';
  if (imageryBlank) return 'A DGT não está a fornecer a ortofoto desta zona (imagem em branco): não é possível medir sem ver a imagem.';
  if (zoom < ORTHO_HARD_MIN_ZOOM) return `Aproxime o mapa (zoom ${ORTHO_HARD_MIN_ZOOM} ou mais) para marcar os pontos com rigor.`;
  return null;
}

/** Metadados guardados com a medição (estimativa por imagem aérea). */
export function buildOrthoMeta(kind: 'rotunda' | 'meia-rotunda', coords: LonLat[], zoom: number, imageryId: ImageryId, now = new Date()): OrthoMeta {
  const img = IMAGERY.find((i) => i.id === imageryId) ?? measureImagery();
  const lat = coords.length ? centroidLonLat(coords)[1] : 39.5;
  const mpp = metersPerPixel(lat, zoom);
  const sigma = pointSigma(img.gsd, mpp);
  const c = orthoCurve(kind, coords, sigma);
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    metodo: 'ortofoto-circulo',
    estimativa: true,
    imagem: { id: img.id, nome: img.label, ano: img.year, resolucaoM: img.gsd },
    zoom: Math.round(zoom * 100) / 100,
    metrosPorPixel: r3(mpp),
    incertezaPontoM: r3(sigma),
    comprimentoM: r3(c.length),
    incertezaM: r3(c.uncertainty),
    anguloGraus: Math.round(c.sweepDeg * 10) / 10,
    afastamentoM: r3(c.fit?.rms ?? 0),
    calculadoEm: now.toISOString(),
  };
}
