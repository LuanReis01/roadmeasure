/// <reference lib="webworker" />
/**
 * E14: processo em segundo plano para a calibração dos marcos OSM do motor PK (≈ 1 s num computador,
 * vários segundos num telemóvel), para a interface não congelar ao arrancar nem quando as
 * referências mudam. Mesmo código de calibração do processo principal (calibrateReferences).
 */
import { calibrateReferences, type LonLat, type ObservedRef } from '@roadmeasure/geo';
import { roadLinesOf, type RrnFeature } from './roadLines';
import { serializeCalib, type SerializedCalib } from './osmCalibData';
import { OSM_CALIB_OPTS } from './osmPk';

export type OsmCalibWorkerIn = { type: 'calib'; id: number; url: string; refs: ObservedRef[] };
export type OsmCalibWorkerOut = { type: 'calib'; id: number; result: SerializedCalib } | { type: 'error'; id: number; message: string };

let lines: Promise<Map<string, LonLat[][]>> | null = null;
const post = (m: OsmCalibWorkerOut, transfer: ArrayBuffer[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<OsmCalibWorkerIn>) => {
  const m = e.data;
  try {
    lines ??= fetch(m.url).then(async (res) => {
      if (!res.ok) throw new Error(`Rede Rodoviária Nacional indisponível (HTTP ${res.status})`);
      return roadLinesOf(((await res.json()) as { features: RrnFeature[] }).features);
    });
    const roadLines = await lines.catch((err) => {
      lines = null;
      throw err;
    });
    const calib = calibrateReferences(roadLines, m.refs, OSM_CALIB_OPTS);
    const { data, transfer } = serializeCalib(calib);
    post({ type: 'calib', id: m.id, result: data }, transfer);
  } catch (err) {
    post({ type: 'error', id: m.id, message: (err as Error).message });
  }
};
