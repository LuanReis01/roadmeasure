/**
 * E14: calibração dos marcos OSM fora do processo principal.
 * A calibração (≈ 1 s num computador, mais num telemóvel) corre num Web Worker; o resultado volta
 * em forma serializável e é reconstruído aqui sem recalcular nada. O motor só o usa se a chave das
 * referências coincidir (ver osmCalibKey); sem Worker, ou em caso de falha, calcula como antes.
 */
import type { ObservedRef, RefCalibration } from '@roadmeasure/geo';
import { deserializeCalib } from './osmCalibData';
import { RRN_URL } from '../../map/rrnLayer';
import type { OsmCalibWorkerIn, OsmCalibWorkerOut } from './osmCalibWorker';

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (c: RefCalibration) => void; reject: (e: Error) => void }>();

/**
 * Calibra os marcos OSM num Web Worker. Rejeita se não houver Worker ou se ele falhar
 * (o chamador calcula então no processo principal, como antes).
 */
export function calibrateOsmInWorker(refs: ObservedRef[]): Promise<RefCalibration> {
  if (typeof Worker === 'undefined') return Promise.reject(new Error('Sem Web Worker'));
  return import('./osmCalibWorker?worker&inline').then(
    ({ default: W }) =>
      new Promise<RefCalibration>((resolve, reject) => {
        if (!worker) {
          worker = new W();
          worker.onmessage = (e: MessageEvent<OsmCalibWorkerOut>) => {
            const m = e.data;
            const p = pending.get(m.id);
            pending.delete(m.id);
            if (!p) return;
            if (m.type === 'error') p.reject(new Error(m.message));
            else p.resolve(deserializeCalib(m.result));
          };
          worker.onerror = (e) => {
            const err = new Error(e.message || 'Falha na calibração em segundo plano');
            for (const p of pending.values()) p.reject(err);
            pending.clear();
            worker?.terminate();
            worker = null;
          };
        }
        const id = nextId++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ type: 'calib', id, url: new URL(RRN_URL, location.href).href, refs } satisfies OsmCalibWorkerIn);
      }),
  );
}
