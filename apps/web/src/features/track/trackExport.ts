/**
 * E4: exportação das camadas de um percurso em GeoJSON, separadas e identificadas:
 *  - "recebidas": TODAS as posições tal como o GPS as entregou (posição original, mesmo nos pontos
 *    movidos), com a decisão do filtro e o motivo;
 *  - "filtrada": a trajetória só com as decisões do filtro (sem nenhuma edição manual);
 *  - "final": a trajetória medida (filtro + decisões manuais da revisão);
 *  - "editados": pontos movidos (posição nova e original) e pontos acrescentados à mão.
 * Inclui o indicador de confiança e o histórico das edições. Nada é inventado: a camada "final" é a
 * que a medição usa, e as outras permitem verificar de onde veio.
 */
import { ADAPTIVE_VERSION, buildTrackGeometry, measure, trackConfidence, type LonLat, type MatchResult, type TrackPoint } from '@roadmeasure/geo';
import { matchedFeatures } from './trackMatch';
import { measureDb, type TrackEditRow, type TrackPointRow, type TrackRow } from '../measure/db';
import { download } from '../pk/refsExport';
import { trackEdits, trackPoints } from './trackDb';

export const TRACK_LAYERS_FORMAT = 'roadmeasure-percurso-camadas';
export const TRACK_LAYERS_VERSION = 1;

type Feature = { type: 'Feature'; geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> };

const received = (p: TrackPoint): LonLat => p.orig ?? [p.lon, p.lat];

/** Divide a geometria pelas quebras (pausas/lacunas não contadas) em troços. */
function parts(coords: LonLat[], breaks: number[]): LonLat[][] {
  const out: LonLat[][] = [];
  let cur: LonLat[] = [];
  coords.forEach((c, i) => {
    if (breaks.includes(i) && cur.length) {
      out.push(cur);
      cur = [];
    }
    cur.push(c);
  });
  if (cur.length) out.push(cur);
  return out.filter((x) => x.length >= 2);
}

function line(layer: string, coords: LonLat[], breaks: number[], props: Record<string, unknown>): Feature {
  const r = measure('percurso', coords, breaks);
  return {
    type: 'Feature',
    geometry: { type: 'MultiLineString', coordinates: parts(coords, breaks) },
    properties: { camada: layer, comprimento_m: Math.round(r.length * 100) / 100, nao_contado_m: Math.round(r.excludedLength * 100) / 100, vertices: coords.length, ...props },
  };
}

/** Coleção GeoJSON com as camadas do percurso (função pura, testável sem descarga). */
export function trackLayers(t: TrackRow, points: TrackPointRow[], edits: TrackEditRow[], matched: MatchResult | null = null) {
  const gps = points.filter((p) => p.manual !== 'adicionado');
  // filtro puro: posições recebidas, decisões do filtro, sem decisões manuais
  const filtered = buildTrackGeometry(
    gps.map((p) => ({ ...p, lon: received(p)[0], lat: received(p)[1], excluded: null, manual: null, orig: null })),
    false,
  );
  const fin = buildTrackGeometry(points, t.includeGaps);
  const conf = trackConfidence(points, t.includeGaps);
  const features: Feature[] = [
    ...gps.map(
      (p): Feature => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: received(p) },
        properties: {
          camada: 'recebidas',
          seq: p.seq,
          parte: p.part,
          hora: new Date(p.t).toISOString(),
          precisao_declarada_m: p.acc,
          velocidade_ms: p.speed,
          rumo: p.heading,
          altitude: p.alt,
          filtro: p.status,
          motivo: p.reason,
          lacuna: p.gap,
          avisos: p.flags ?? [],
          decisao_manual: p.excluded === null ? null : p.excluded ? 'excluido' : 'incluido',
          movido: p.manual === 'movido',
        },
      }),
    ),
    line('filtrada', filtered.coords, filtered.breaks, { descricao: 'Só as decisões do filtro, sobre as posições recebidas (sem edições manuais).' }),
    line('final', fin.coords, fin.breaks, { descricao: 'Trajetória medida: filtro + decisões manuais da revisão.', lacunas_contadas: t.includeGaps }),
    ...points
      .filter((p) => p.manual)
      .map(
        (p): Feature => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
          properties: { camada: 'editados', seq: p.seq, edicao: p.manual, posicao_recebida: p.manual === 'movido' ? p.orig : null, usado: p.excluded !== true },
        }),
      ),
    // E11: só quando foi calculada (derivada; não substitui a final)
    ...(matched ? matchedFeatures(matched) : []),
  ];
  return {
    type: 'FeatureCollection' as const,
    properties: {
      formato: TRACK_LAYERS_FORMAT,
      versao: TRACK_LAYERS_VERSION,
      exportado: new Date().toISOString(),
      percurso: { id: t.id, nome: t.name, modo: t.mode, inicio: t.startedAt, fim: t.endedAt, autor: t.createdBy, dispositivo: t.deviceId },
      filtro: { ...t.opts, regras_adaptativas: t.opts.adaptive ?? null, versao_atual_regras: ADAPTIVE_VERSION },
      confianca: { nivel: conf.level, motivos: conf.reasons.map((r) => r.text), metricas: conf.metrics, nota: 'Indicador baseado nos dados recebidos; a precisão é a declarada pelo aparelho e não é uma garantia.' },
      historico: edits.map((e) => ({ hora: e.at, utilizador: e.user, dispositivo: e.deviceId, acao: e.action, ponto: e.seq, antes: e.before, depois: e.after, alteradas: e.changed, nota: e.note })),
    },
    features,
  };
}

export async function downloadTrackLayers(trackId: string, matched: MatchResult | null = null) {
  const t = await measureDb.tracks.get(trackId);
  if (!t) return;
  const fc = trackLayers(t, await trackPoints(trackId), await trackEdits(trackId), matched);
  const safe = t.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'percurso';
  download(JSON.stringify(fc, null, 1), `${safe}_camadas.geojson`, 'application/geo+json');
}
