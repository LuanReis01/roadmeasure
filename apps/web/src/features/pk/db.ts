/**
 * Armazenamento local (IndexedDB, via Dexie) dos dados de PK importados e das referências manuais.
 * Os dados persistem entre sessões e funcionam sem ligação à internet.
 */
import { scoped } from '../../store/account';
import Dexie, { type EntityTable } from 'dexie';
import type { LonLat, PkQuality } from '@roadmeasure/geo';
import type { PkReference, RefHistoryEntry } from './refsModel';
import type { CalibrationRecord } from './calibrations';

/** Projeto em que um conjunto está partilhado (só os membros o recebem). */
export interface DatasetShare {
  project: string;
  projectName: string;
  by: string;
  mine: boolean;
  canRemove: boolean;
}

export interface PkDataset {
  id: string;
  name: string;
  /** 'oficial' só quando o utilizador declara origem autorizada (entidade + referência obrigatórias). */
  classification: PkQuality;
  entity: string;
  reference: string;
  notes: string;
  fileName: string;
  importedAt: string;
  markerCount: number;
  axisCount: number;
  enabled: boolean;
  // —— desde a v0.27.0; ausentes nos conjuntos anteriores ——
  format?: string;
  license?: string;
  /** Sistema de coordenadas do ficheiro (as coordenadas usadas na aplicação são WGS84). */
  epsg?: number | null;
  crsDeclared?: boolean;
  /** Data a que os dados se referem, indicada por quem importa. */
  sourceDate?: string | null;
  /** Versão dentro da série e conjunto que esta versão substitui. */
  version?: number;
  replaces?: string | null;
  bbox?: [number, number, number, number] | null;
  roads?: string[];
  /** Eixos com PK (os outros só têm geometria). */
  axesWithPk?: number;
  lengthM?: number;
  /** SHA-256 do ficheiro original, que fica guardado tal como foi recebido. */
  fileHash?: string;
  fileSize?: number;
  /** Fonte preferida quando há várias para a mesma estrada. */
  preferred?: boolean;
  importedBy?: string;
  warnings?: string[];
  // —— partilha por projeto (v0.28.0, sync/datasetShare.ts) ——
  shares?: DatasetShare[];
  /** Cópia recebida de um projeto: é retirada quando acaba o acesso. */
  received?: boolean;
}

/** Ficheiro original de um conjunto importado. */
export interface DatasetFile {
  datasetId: string;
  name: string;
  blob: Blob;
}

export interface PkMarkerRow {
  id?: number;
  datasetId: string;
  road: string;
  pk: number;
  lon: number;
  lat: number;
  createdAt?: string;
  attrs?: Record<string, unknown>;
}

export interface PkAxisRow {
  id?: number;
  datasetId: string;
  road: string;
  /** null: eixo só com geometria. */
  pkStart: number | null;
  pkEnd: number | null;
  coords: LonLat[];
  /** PK nos vértices (valores M): [índice, PK em metros]. */
  calib?: [number, number][];
  section?: string;
  direction?: string;
  attrs?: Record<string, unknown>;
}

export const MANUAL_DATASET_ID = 'manual';

class PkDb extends Dexie {
  datasets!: EntityTable<PkDataset, 'id'>;
  markers!: EntityTable<PkMarkerRow, 'id'>;
  axes!: EntityTable<PkAxisRow, 'id'>;
  /** Referências de PK observadas (base própria, partilhada por todos os projetos). */
  refs!: EntityTable<PkReference, 'id'>;
  refHistory!: EntityTable<RefHistoryEntry, 'id'>;
  files!: EntityTable<DatasetFile, 'datasetId'>;
  /** Registo das calibrações: só se acrescenta (calibrations.ts). */
  calibrations!: EntityTable<CalibrationRecord, 'id'>;
  constructor() {
    super(scoped('roadmeasure-pk'));
    this.version(1).stores({
      datasets: 'id, classification, importedAt',
      markers: '++id, datasetId, road',
      axes: '++id, datasetId, road',
    });
    // v2: base de referências observadas. As "referências manuais" da v1 são convertidas
    // em referências observadas por validar (nada é perdido).
    this.version(2)
      .stores({ refs: 'id, road, pk, status, updatedAt', refHistory: 'id, refId, at' })
      .upgrade(async (tx) => {
        const old = (await tx.table('markers').where('datasetId').equals(MANUAL_DATASET_ID).toArray()) as PkMarkerRow[];
        const dev = localStorage.getItem('roadmeasure.deviceId') ?? 'migracao';
        for (const m of old) {
          const at = m.createdAt ?? new Date().toISOString();
          const id = crypto.randomUUID();
          const ref: PkReference = {
            id,
            road: m.road,
            pk: m.pk,
            lon: m.lon,
            lat: m.lat,
            accuracy: null,
            direction: null,
            heading: null,
            coordSource: 'mapa',
            observedIn: 'outro',
            user: '—',
            notes: 'Convertida da referência manual da versão anterior.',
            status: 'por-validar',
            observedAt: at,
            createdAt: at,
            updatedAt: at,
            rev: 1,
            deviceId: dev,
            conflict: null,
          };
          await tx.table('refs').add(ref);
          const h: RefHistoryEntry = { id: crypto.randomUUID(), refId: id, at, user: '—', deviceId: dev, action: 'criada', changes: {}, reason: 'Migração automática (referência manual v0.2)' };
          await tx.table('refHistory').add(h);
        }
        await tx.table('markers').where('datasetId').equals(MANUAL_DATASET_ID).delete();
        await tx.table('datasets').delete(MANUAL_DATASET_ID);
      });
    // v3: ficheiro original dos conjuntos e registo das calibrações (só acrescenta tabelas)
    this.version(3).stores({ files: 'datasetId', calibrations: 'id, refId, road, at' });
  }
}

export const pkDb = new PkDb();

export async function saveDataset(ds: PkDataset, markers: Omit<PkMarkerRow, 'datasetId'>[], axes: Omit<PkAxisRow, 'datasetId'>[], file?: File | null) {
  await pkDb.transaction('rw', pkDb.datasets, pkDb.markers, pkDb.axes, pkDb.files, async () => {
    // nova versão: a anterior fica guardada, desligada
    if (ds.replaces) await pkDb.datasets.update(ds.replaces, { enabled: false, preferred: false });
    if (file) await pkDb.files.put({ datasetId: ds.id, name: file.name, blob: file });
    await pkDb.datasets.put(ds);
    await pkDb.markers.bulkAdd(markers.map((m) => ({ ...m, datasetId: ds.id })));
    await pkDb.axes.bulkAdd(axes.map((a) => ({ ...a, datasetId: ds.id })));
  });
}

export async function deleteDataset(id: string) {
  await pkDb.transaction('rw', pkDb.datasets, pkDb.markers, pkDb.axes, pkDb.files, async () => {
    await pkDb.files.delete(id);
    await pkDb.datasets.delete(id);
    await pkDb.markers.where('datasetId').equals(id).delete();
    await pkDb.axes.where('datasetId').equals(id).delete();
  });
}

// As antigas "referências manuais" (v0.2) foram substituídas pela base de referências
// observadas (refsDb.ts), com histórico e sem eliminação. Ver migração na versão 2 acima.
