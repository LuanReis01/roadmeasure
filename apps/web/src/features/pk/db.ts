/**
 * Armazenamento local (IndexedDB, via Dexie) dos dados de PK importados e das referências manuais.
 * Os dados persistem entre sessões e funcionam sem ligação à internet.
 */
import Dexie, { type EntityTable } from 'dexie';
import type { LonLat, PkQuality } from '@roadmeasure/geo';
import type { PkReference, RefHistoryEntry } from './refsModel';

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
}

export interface PkMarkerRow {
  id?: number;
  datasetId: string;
  road: string;
  pk: number;
  lon: number;
  lat: number;
  createdAt?: string;
}

export interface PkAxisRow {
  id?: number;
  datasetId: string;
  road: string;
  pkStart: number;
  pkEnd: number;
  coords: LonLat[];
}

export const MANUAL_DATASET_ID = 'manual';

class PkDb extends Dexie {
  datasets!: EntityTable<PkDataset, 'id'>;
  markers!: EntityTable<PkMarkerRow, 'id'>;
  axes!: EntityTable<PkAxisRow, 'id'>;
  /** Referências de PK observadas (base própria, partilhada por todos os projetos). */
  refs!: EntityTable<PkReference, 'id'>;
  refHistory!: EntityTable<RefHistoryEntry, 'id'>;
  constructor() {
    super('roadmeasure-pk');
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
  }
}

export const pkDb = new PkDb();

export async function saveDataset(ds: PkDataset, markers: Omit<PkMarkerRow, 'datasetId'>[], axes: Omit<PkAxisRow, 'datasetId'>[]) {
  await pkDb.transaction('rw', pkDb.datasets, pkDb.markers, pkDb.axes, async () => {
    await pkDb.datasets.put(ds);
    await pkDb.markers.bulkAdd(markers.map((m) => ({ ...m, datasetId: ds.id })));
    await pkDb.axes.bulkAdd(axes.map((a) => ({ ...a, datasetId: ds.id })));
  });
}

export async function deleteDataset(id: string) {
  await pkDb.transaction('rw', pkDb.datasets, pkDb.markers, pkDb.axes, async () => {
    await pkDb.datasets.delete(id);
    await pkDb.markers.where('datasetId').equals(id).delete();
    await pkDb.axes.where('datasetId').equals(id).delete();
  });
}

// As antigas "referências manuais" (v0.2) foram substituídas pela base de referências
// observadas (refsDb.ts), com histórico e sem eliminação. Ver migração na versão 2 acima.
