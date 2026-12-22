/**
 * Partilha de conjuntos de eixos e PK com os membros de um projeto (migração 0014).
 *
 *  - Nada é partilhado sozinho: quem importou escolhe o conjunto e o projeto.
 *  - Vão os eixos, os marcos e a origem; o ficheiro original nunca sai do aparelho.
 *  - Quem recebe fica com uma cópia para uso sem rede. Se perder o acesso (deixou de ser partilhado,
 *    saiu do projeto), a cópia é retirada na sincronização seguinte, com aviso.
 *  - Um conjunto importado neste aparelho nunca é apagado nem alterado pela sincronização.
 */
import { scoped } from '../../store/account';
import type { LonLat } from '@roadmeasure/geo';
import { deleteDataset, pkDb, saveDataset, type DatasetShare, type PkAxisRow, type PkDataset, type PkMarkerRow } from '../pk/db';
import { MAX_AXES } from '../pk/importPlan';
import { RAW_MIME, pipe } from '../track/rawFile';
import { RemoteError, type Remote, type SharedDataset } from './remote';

export const DATASET_BUCKET = 'conjuntos-pk';
export const MAX_SHARE_BYTES = 20 * 1024 * 1024;
const FORMAT = 'roadmeasure-conjunto-pk';
const VERSION = 1;
const NOTICES = scoped('roadmeasure.pk.avisosPartilha');

export interface DatasetReport {
  received: number;
  /** Nomes dos conjuntos retirados por falta de acesso. */
  removed: string[];
  failed: number;
  error: string | null;
  /** O estado das partilhas mudou neste aparelho. */
  changed: boolean;
  /** A base central ainda não tem a migração 0014. */
  unavailable: boolean;
}
export const emptyDatasetReport = (): DatasetReport => ({ received: 0, removed: [], failed: 0, error: null, changed: false, unavailable: false });

export const datasetPath = (project: string, dataset: string) => `${project}/${dataset}.json.gz`;
const isMissing = (e: unknown) => e instanceof RemoteError && (e.status === 404 || e.code === 'PGRST202');
const NOT_READY = 'A partilha de conjuntos ainda não está ativa na base central (falta a migração 0014).';

// ── avisos de conjuntos retirados (ficam até serem lidos) ──
export function shareNotices(): string[] {
  try {
    return JSON.parse(localStorage.getItem(NOTICES) ?? '[]') as string[];
  } catch {
    return [];
  }
}
export const clearShareNotices = () => localStorage.removeItem(NOTICES);

// ── ficheiro ──
type Payload = { dataset: PkDataset; markers: Omit<PkMarkerRow, 'datasetId'>[]; axes: Omit<PkAxisRow, 'datasetId'>[] };

export async function encodeDataset(id: string): Promise<Uint8Array> {
  const ds = await pkDb.datasets.get(id);
  if (!ds) throw new Error('Este conjunto já não existe neste aparelho.');
  const { enabled: _e, preferred: _p, shares: _s, received: _r, ...dataset } = ds;
  const strip = <T extends { id?: number; datasetId: string }>({ id: _id, datasetId: _d, ...x }: T) => x;
  const markers = (await pkDb.markers.where('datasetId').equals(id).toArray()).map(strip);
  const axes = (await pkDb.axes.where('datasetId').equals(id).toArray()).map(strip);
  return pipe(new TextEncoder().encode(JSON.stringify({ format: FORMAT, version: VERSION, dataset, markers, axes })), new CompressionStream('gzip'));
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const lonLat = (p: unknown): p is LonLat => Array.isArray(p) && fin(p[0]) && fin(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

/** Lê e verifica um conjunto recebido: um ficheiro estragado nunca chega ao motor de PK. */
export async function decodeDataset(bytes: Uint8Array, expectedId: string): Promise<Payload> {
  const f = JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip')))) as Payload & { format: string; version: number };
  if (f?.format !== FORMAT || !Array.isArray(f.markers) || !Array.isArray(f.axes) || f.dataset?.id !== expectedId) throw new Error('O ficheiro recebido não é um conjunto de PK válido.');
  if (f.version > VERSION) throw new Error('Conjunto partilhado por uma versão mais recente do RoadMeasure. Atualize a aplicação.');
  const d = f.dataset;
  const okMarker = (m: Payload['markers'][number]) => typeof m?.road === 'string' && fin(m.pk) && lonLat([m.lon, m.lat]);
  const okAxis = (a: Payload['axes'][number]) =>
    typeof a?.road === 'string' && Array.isArray(a.coords) && a.coords.length >= 2 && a.coords.every(lonLat) && (a.pkStart === null || fin(a.pkStart)) && (a.pkEnd === null || fin(a.pkEnd)) &&
    (a.calib === undefined || (Array.isArray(a.calib) && a.calib.every((c) => Array.isArray(c) && Number.isInteger(c[0]) && c[0] >= 0 && c[0] < a.coords.length && fin(c[1]))));
  if (typeof d.name !== 'string' || !['oficial', 'nao-oficial'].includes(d.classification) || f.axes.length > MAX_AXES || !f.markers.every(okMarker) || !f.axes.every(okAxis))
    throw new Error('O conjunto recebido tem dados inválidos e não foi guardado.');
  return f;
}

// ── partilhar e deixar de partilhar ──
export async function shareDataset(remote: Remote, id: string, project: string) {
  const api = remote.datasets;
  if (!api || !remote.files) throw new Error(NOT_READY);
  const ds = await pkDb.datasets.get(id);
  if (!ds) throw new Error('Este conjunto já não existe neste aparelho.');
  if (ds.received) throw new Error('Só quem importou o conjunto o pode partilhar.');
  try {
    if (!(await api.list()).some((s) => s.datasetId === id && s.projectId === project)) {
      const bytes = await encodeDataset(id);
      if (bytes.length > MAX_SHARE_BYTES) throw new Error(`O conjunto é demasiado grande para partilhar (${Math.round(bytes.length / 1048576)} MB; máximo 20 MB). Importe só as estradas ou a zona de que precisa.`);
      await remote.files.put(DATASET_BUCKET, datasetPath(project, id), bytes, RAW_MIME);
      await api.share(project, id, { name: ds.name.slice(0, 200), entity: ds.entity.slice(0, 200), license: (ds.license ?? '').slice(0, 500), bytes: bytes.length });
    }
  } catch (e) {
    throw isMissing(e) || /bucket not found/i.test((e as Error).message) ? new Error(NOT_READY) : e;
  }
}

/** Devolve um aviso se a partilha acabou mas o ficheiro não pôde ser apagado do servidor. */
export async function unshareDataset(remote: Remote, id: string, project: string): Promise<string | null> {
  if (!remote.datasets) throw new Error(NOT_READY);
  await remote.datasets.unshare(project, id);
  try {
    await remote.files?.remove?.(DATASET_BUCKET, datasetPath(project, id));
    return null;
  } catch (e) {
    return `Já ninguém do projeto consegue ler o conjunto, mas o ficheiro não foi apagado do servidor (${(e as Error).message}).`;
  }
}

// ── sincronização ──
const toShare = (s: SharedDataset): DatasetShare => ({ project: s.projectId, projectName: s.projectName, by: s.sharedBy, mine: s.mine, canRemove: s.canRemove });

export async function syncDatasets(remote: Remote, rep: DatasetReport) {
  if (!remote.datasets || !remote.files) return;
  let list: SharedDataset[];
  try {
    list = await remote.datasets.list();
  } catch (e) {
    if (!isMissing(e)) throw e;
    rep.unavailable = true;
    return;
  }
  const groups = new Map<string, SharedDataset[]>();
  for (const s of list) groups.set(s.datasetId, [...(groups.get(s.datasetId) ?? []), s]);

  for (const [id, group] of groups) {
    const shares = group.map(toShare);
    const cur = await pkDb.datasets.get(id);
    if (cur) {
      if (JSON.stringify(cur.shares ?? []) !== JSON.stringify(shares)) {
        await pkDb.datasets.update(id, { shares });
        rep.changed = true;
      }
      continue;
    }
    try {
      const { dataset, markers, axes } = await decodeDataset(await remote.files.get(DATASET_BUCKET, datasetPath(group[0].projectId, id)), id);
      // o mesmo ficheiro já importado aqui: fica desligado, para não haver marcas repetidas
      const same = !!dataset.fileHash && (await pkDb.datasets.filter((d) => d.enabled && d.fileHash === dataset.fileHash).count()) > 0;
      await saveDataset({ ...dataset, enabled: !same, preferred: false, received: true, shares }, markers, axes);
      rep.received++;
      rep.changed = true;
    } catch (e) {
      rep.failed++;
      rep.error = (e as Error).message;
    }
  }

  for (const d of await pkDb.datasets.toArray()) {
    if (groups.has(d.id) || !(d.received || d.shares?.length)) continue;
    rep.changed = true;
    if (d.received) {
      await deleteDataset(d.id);
      rep.removed.push(d.name);
      localStorage.setItem(NOTICES, JSON.stringify([...shareNotices(), d.name]));
    } else await pkDb.datasets.update(d.id, { shares: [] });
  }
}
