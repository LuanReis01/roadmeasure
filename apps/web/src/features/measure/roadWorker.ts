/// <reference lib="webworker" />
/**
 * Processo em segundo plano: carrega a Rede Rodoviária Nacional e constrói o grafo de estradas
 * (1–4 s num telemóvel) sem congelar a interface; depois responde aos pedidos de caminho.
 */
import { RoadGraph, matchTrack, roadPathBetween, type LonLat, type MatchPoint, type MatchResult, type RoadPath, type RoadPathFailure } from '@roadmeasure/geo';
import { isCurrentLine, type RoadSituation } from '../pk/roadLines';

type Props = { ref: string; cls: string; sit?: RoadSituation };
export type RoadWorkerIn =
  | { type: 'init'; url: string }
  | { type: 'route'; id: number; a: LonLat; b: LonLat; snapTol: number }
  /** E11: correspondência de um percurso com a rede (geometria derivada). */
  | { type: 'match'; id: number; points: MatchPoint[] };
export type RoadWorkerOut =
  | { type: 'ready'; ms: number }
  | { type: 'error'; message: string }
  | { type: 'route'; id: number; result: RoadPath | RoadPathFailure }
  | { type: 'match'; id: number; result: MatchResult };

let graph: RoadGraph<Props> | null = null;
const queue: Extract<RoadWorkerIn, { type: 'route' | 'match' }>[] = [];
const post = (m: RoadWorkerOut) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

function answer(q: Extract<RoadWorkerIn, { type: 'route' | 'match' }>) {
  if (q.type === 'match') post({ type: 'match', id: q.id, result: matchTrack(graph!, q.points) });
  else post({ type: 'route', id: q.id, result: roadPathBetween(graph!, q.a, q.b, q.snapTol) });
}

self.onmessage = async (e: MessageEvent<RoadWorkerIn>) => {
  const m = e.data;
  if (m.type === 'route' || m.type === 'match') {
    if (graph) answer(m);
    else queue.push(m);
    return;
  }
  try {
    const t0 = performance.now();
    const res = await fetch(m.url);
    if (!res.ok) throw new Error(`Rede Rodoviária Nacional indisponível (HTTP ${res.status})`);
    const fc = (await res.json()) as { features: { properties: Props; geometry: { type: string; coordinates: LonLat[] | LonLat[][] } }[] };
    const lines: { coords: LonLat[]; props: Props }[] = [];
    for (const f of fc.features) {
      if (!isCurrentLine(f.properties)) continue;
      const parts = (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) as LonLat[][];
      for (const coords of parts) if (coords.length >= 2) lines.push({ coords, props: f.properties });
    }
    graph = new RoadGraph(lines, (p) => p.ref ?? '');
    post({ type: 'ready', ms: Math.round(performance.now() - t0) });
    while (queue.length) answer(queue.shift()!);
  } catch (err) {
    post({ type: 'error', message: (err as Error).message });
  }
};
