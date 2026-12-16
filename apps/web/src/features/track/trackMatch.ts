/**
 * E11 — Trajetória ajustada à rede (geometria DERIVADA) de um percurso GPS.
 * A medição continua a usar a trajetória medida; a ajustada é calculada a pedido, não é gravada
 * e pode ser exportada ao lado das outras camadas (recebidas / filtrada / final).
 * Cada parte entre pausas ou lacunas é ajustada à parte: nunca se "liga" uma lacuna pela rede.
 */
import { create } from 'zustand';
/** Elemento GeoJSON simples (o mesmo formato da exportação das camadas). */
type Feature = { type: 'Feature'; geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> };
import { MATCH_VERSION, buildTrackGeometry, polylineLength, type MatchPoint, type MatchResult, type MatchSegment, type TrackGeometry } from '@roadmeasure/geo';
import type { TrackPointRow, TrackRow } from '../measure/db';

/** Partes contínuas da trajetória medida, com a precisão declarada de cada ponto. */
export function matchParts(points: TrackPointRow[], geom: TrackGeometry): { offset: number; points: MatchPoint[] }[] {
  const acc = new Map(points.map((p) => [p.seq, p.manual === 'adicionado' ? null : p.acc]));
  const cuts = [0, ...geom.breaks, geom.coords.length];
  const out: { offset: number; points: MatchPoint[] }[] = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    const a = cuts[k];
    const b = cuts[k + 1];
    if (b - a < 1) continue;
    out.push({ offset: a, points: geom.coords.slice(a, b).map((c, i) => ({ lonLat: c, accuracy: acc.get(geom.seqs[a + i]) ?? null })) });
  }
  return out;
}

/** Junta os resultados das partes (índices passam a ser da trajetória medida inteira). */
export function mergeMatches(parts: { offset: number; result: MatchResult }[]): MatchResult {
  const segments: MatchSegment[] = parts.flatMap(({ offset, result }) => result.segments.map((s) => ({ ...s, from: s.from + offset, to: s.to + offset })));
  const weights = parts.map((p) => p.result.segments.reduce((n, s) => n + (s.to - s.from + 1), 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const offs = parts.filter((p) => p.result.meanOffset != null);
  const refs: string[] = [];
  for (const p of parts) for (const r of p.result.refs) if (!refs.includes(r)) refs.push(r);
  return {
    version: MATCH_VERSION,
    segments,
    matchedShare: total ? parts.reduce((s, p, i) => s + p.result.matchedShare * weights[i], 0) / total : 0,
    meanOffset: offs.length ? offs.reduce((s, p) => s + p.result.meanOffset!, 0) / offs.length : null,
    maxOffset: offs.length ? Math.max(...offs.map((p) => p.result.maxOffset!)) : null,
    matchedLength: parts.reduce((s, p) => s + p.result.matchedLength, 0),
    inputLength: parts.reduce((s, p) => s + p.result.inputLength, 0),
    refs,
  };
}

export function matchSummary(r: MatchResult): { headline: string; details: string[] } {
  const amb = r.segments.filter((s) => s.status === 'ambiguo').length;
  const none = r.segments.filter((s) => s.status === 'nao-ajustado').length;
  const details: string[] = [];
  if (r.refs.length) details.push(`Estradas: ${r.refs.join(', ')}.`);
  if (r.meanOffset != null) details.push(`Distância das posições à estrada: média ${r.meanOffset.toFixed(1)} m, máxima ${r.maxOffset!.toFixed(1)} m.`);
  if (amb) details.push(`${amb} troço(s) ambíguo(s) (outra estrada próxima quase tão provável): não ajustados.`);
  if (none) {
    const why = [...new Set(r.segments.filter((s) => s.status === 'nao-ajustado').map((s) => s.reason).filter(Boolean))];
    details.push(`${none} troço(s) sem correspondência segura (${why.join('; ')}): não ajustados.`);
  }
  details.push('A rede só tem as estradas nacionais (RRN): ruas municipais nunca são ajustadas.');
  return { headline: `${Math.round(r.matchedShare * 100)} % ajustado à rede · ${(r.matchedLength / 1000).toFixed(2)} km ajustados de ${(r.inputLength / 1000).toFixed(2)} km`, details };
}

/** Camada "ajustada" para a exportação (um elemento por troço, com o estado e o motivo). */
export function matchedFeatures(r: MatchResult): Feature[] {
  return r.segments
    .filter((s) => s.coords.length >= 2)
    .map((s) => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: s.coords },
      properties: {
        camada: 'ajustada',
        estado: s.status,
        motivo: s.reason,
        estradas: s.refs,
        indices_trajetoria_final: [s.from, s.to],
        comprimento_m: Math.round(polylineLength(s.coords) * 100) / 100,
        descricao: s.status === 'ajustado' ? 'Derivada: trajetória ajustada ao eixo da rede (não substitui a medida).' : 'Não ajustado: mantém a trajetória medida.',
        versao_metodo: r.version,
      },
    }));
}

interface MatchState {
  /** Percurso e estado dos pontos a que o resultado corresponde (fica obsoleto se mudarem). */
  key: string | null;
  result: MatchResult | null;
  busy: boolean;
  error: string | null;
  run(track: TrackRow, points: TrackPointRow[]): Promise<void>;
  clear(): void;
}

export const matchKey = (track: TrackRow, points: TrackPointRow[]) => `${track.id}:${track.includeGaps}:${points.length}:${points.reduce((s, p) => s + (p.excluded === true ? 1 : 0) + (p.manual ? 2 : 0) + p.lon + p.lat, 0)}`;

export const useMatchStore = create<MatchState>((set) => ({
  key: null,
  result: null,
  busy: false,
  error: null,
  async run(track, points) {
    set({ busy: true, error: null });
    try {
      const { matchOnRoads } = await import('../measure/roadFollow');
      const geom = buildTrackGeometry(points, track.includeGaps);
      const parts = matchParts(points, geom);
      const results: { offset: number; result: MatchResult }[] = [];
      for (const p of parts) results.push({ offset: p.offset, result: await matchOnRoads(p.points) });
      set({ key: matchKey(track, points), result: mergeMatches(results), busy: false });
    } catch (e) {
      set({ busy: false, error: `Não foi possível ajustar à rede: ${e instanceof Error ? e.message : String(e)}` });
    }
  },
  clear() {
    set({ key: null, result: null, error: null });
  },
}));
