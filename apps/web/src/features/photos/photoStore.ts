/** Estado das fotografias do projeto ativo (E7). */
import { create } from 'zustand';
import type { PhotoRow } from '../measure/db';
import { activeProjectId } from '../measure/projects';
import { useGpsStore } from '../gps/gpsStore';
import { usePkStore } from '../pk/pkStore';
import { addPhoto, clearManualLocation, deletePhoto, listPhotos, restorePhoto, setManualLocation, updatePhotoInfo, type PlaceFinder } from './photoRepo';
import { reduceImage } from './reduceImage';

/** Estrada/PK estimados pelo motor próprio (até 60 m do eixo). */
export const findPlace: PlaceFinder = (lonLat) => {
  const engine = usePkStore.getState().engine;
  if (!engine) return null;
  const id = engine.identify(lonLat, 60);
  if (id.pk) return { road: id.pk.road, pk: id.pk.pk, increasingBearing: id.pk.increasingBearing, quality: id.pk.quality };
  if (id.road) return { road: id.road.line.props.ref, pk: null, increasingBearing: null, quality: null };
  return null;
};

interface PhotoState {
  list: PhotoRow[];
  selectedId: string | null;
  /** Fotografia à espera de "indicar no mapa". */
  picking: string | null;
  busy: boolean;
  notice: string | null;
  error: string | null;
  load(): Promise<void>;
  add(files: File[], source: 'camara' | 'importada'): Promise<void>;
  select(id: string | null): void;
  startPicking(id: string): void;
  cancelPicking(): void;
  pickAt(lonLat: [number, number]): Promise<void>;
  update(id: string, info: Parameters<typeof updatePhotoInfo>[1]): Promise<void>;
  clearLocation(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  restore(id: string): Promise<void>;
}

export const usePhotoStore = create<PhotoState>((set, get) => {
  async function run(fn: () => Promise<unknown>, ok: string | null = null) {
    set({ busy: true, error: null, notice: null });
    try {
      await fn();
      set({ notice: ok });
    } catch (e) {
      set({ error: (e as Error).message });
    } finally {
      set({ busy: false });
      await get().load();
    }
  }
  return {
    list: [],
    selectedId: null,
    picking: null,
    busy: false,
    notice: null,
    error: null,
    async load() {
      const projectId = activeProjectId();
      const list = await listPhotos(projectId);
      if (projectId === activeProjectId()) set({ list }); // só a leitura do projeto ativo
    },
    async add(files, source) {
      const fix = useGpsStore.getState().fix;
      let ok = 0;
      const errors: string[] = [];
      set({ busy: true, error: null, notice: null });
      for (const f of files) {
        try {
          const row = await addPhoto({ projectId: activeProjectId(), bytes: new Uint8Array(await f.arrayBuffer()), mime: f.type || 'image/jpeg', fileName: f.name, source, fix, findPlace, reduce: reduceImage });
          ok++;
          if (files.length === 1) set({ selectedId: row.id });
        } catch (e) {
          errors.push((e as Error).message);
        }
      }
      await get().load();
      const noPos = get().list.filter((p) => !p.position && !p.deletedAt).length;
      set({
        busy: false,
        error: errors.length ? errors.join(' ') : null,
        notice: ok ? `${ok} fotografia(s) guardada(s) neste dispositivo.${noPos ? ` ${noPos} sem localização: pode indicá-la no mapa.` : ''}` : null,
      });
    },
    select(id) {
      set({ selectedId: id, picking: null });
    },
    startPicking(id) {
      set({ picking: id, selectedId: id, notice: 'Toque no mapa no local onde a fotografia foi tirada.' });
    },
    cancelPicking() {
      set({ picking: null, notice: null });
    },
    async pickAt(lonLat) {
      const id = get().picking;
      if (!id) return;
      set({ picking: null });
      await run(() => setManualLocation(id, lonLat, findPlace), 'Localização indicada (marcada como "localização posterior").');
    },
    update: (id, info) => run(() => updatePhotoInfo(id, info), 'Guardado.'),
    clearLocation: (id) => run(() => clearManualLocation(id), 'Localização retirada.'),
    remove: (id) => run(() => deletePhoto(id), 'Fotografia eliminada (o original continua guardado e pode ser reposta).'),
    restore: (id) => run(() => restorePhoto(id), 'Fotografia reposta.'),
  };
});
