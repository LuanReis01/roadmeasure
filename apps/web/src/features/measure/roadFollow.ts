/**
 * Caminho pela estrada para a medição por pontos (lado da interface).
 * O grafo vive num Web Worker (ver roadWorker.ts), criado só quando é preciso.
 */
import type { LonLat, RoadPath, RoadPathFailure } from '@roadmeasure/geo';
import { RRN_URL } from '../../map/rrnLayer';
import RoadWorker from './roadWorker?worker&inline';
import type { RoadWorkerIn, RoadWorkerOut } from './roadWorker';
import { ROAD_SNAP_M } from './roadMeasure';

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let nextId = 1;
const pending = new Map<number, (r: RoadPath | RoadPathFailure) => void>();

/** Começa (uma vez) a preparar a rede de estradas em segundo plano. */
export function prepareRoadGraph(): Promise<void> {
  if (ready) return ready;
  ready = new Promise<void>((resolve, reject) => {
    worker = new RoadWorker();
    worker.onmessage = (e: MessageEvent<RoadWorkerOut>) => {
      const m = e.data;
      if (m.type === 'ready') resolve();
      else if (m.type === 'error') {
        reject(new Error(m.message));
        worker?.terminate();
        worker = null;
        ready = null;
      } else {
        pending.get(m.id)?.(m.result);
        pending.delete(m.id);
      }
    };
    worker.onerror = (e) => reject(new Error(e.message || 'Falha ao preparar a rede de estradas'));
    worker.postMessage({ type: 'init', url: new URL(RRN_URL, location.href).href } satisfies RoadWorkerIn);
  });
  ready.catch(() => {});
  return ready;
}

/** Caminho pela rede nacional entre dois pontos (ou o motivo para recorrer à linha reta). */
export async function roadPath(a: LonLat, b: LonLat): Promise<RoadPath | RoadPathFailure> {
  await prepareRoadGraph();
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    worker!.postMessage({ type: 'route', id, a, b, snapTol: ROAD_SNAP_M } satisfies RoadWorkerIn);
  });
}
