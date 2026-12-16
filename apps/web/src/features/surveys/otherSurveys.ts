/**
 * E8 — medições e fotografias dos OUTROS levantamentos deste aparelho no mapa (só leitura).
 *
 * Por omissão o mapa só mostra o levantamento ativo. Esta camada (Camadas → Outros levantamentos)
 * mostra os restantes a cinzento, para dar contexto no terreno; para alterar algo é preciso tornar
 * esse levantamento o ativo. Só lê a base local (nada é escrito nem enviado).
 */
import { create } from 'zustand';
import type { Feature, FeatureCollection } from 'geojson';
import { openRing, type LonLat } from '@roadmeasure/geo';
import { measureDb, quantities, type LocalProject, type Measurement, type PhotoRow, type TrackPointRow, type TrackRow } from '../measure/db';
import { activeProjectId } from '../measure/projects';
import { KIND_LABEL } from '../report/reportModel';

const fmtQty = (v: number, unit: string) => `${v.toLocaleString('pt-PT', { maximumFractionDigits: unit === 'un' ? 0 : 2 })} ${unit}`;
const fmtDay = (iso: string) => (iso ? new Date(iso).toLocaleDateString('pt-PT') : '');

function splitAtBreaks(coords: LonLat[], breaks: number[]): LonLat[][] {
  const set = new Set(breaks);
  const out: LonLat[][] = [[]];
  coords.forEach((c, i) => {
    if (set.has(i)) out.push([]);
    out[out.length - 1].push(c);
  });
  return out;
}

/** Elementos GeoJSON (só leitura) das medições e fotografias dos levantamentos que não são o ativo. */
export function otherSurveyFeatures(
  projects: Pick<LocalProject, 'id' | 'name' | 'deletedAt'>[],
  measurements: Measurement[],
  photos: Pick<PhotoRow, 'id' | 'projectId' | 'position' | 'deletedAt' | 'fileName' | 'takenAt' | 'place'>[],
  activeId: string,
): FeatureCollection {
  const names = new Map(projects.filter((p) => !p.deletedAt && p.id !== activeId).map((p) => [p.id, p.name]));
  const features: Feature[] = [];
  for (const m of measurements) {
    const survey = names.get(m.projectId);
    if (!survey || m.deletedAt || !m.coords.length) continue;
    let qty = '';
    try {
      const q = quantities(m);
      qty = fmtQty(q.main.value, q.main.unit);
    } catch {
      // geometria incompleta: mostra-se sem quantidade
    }
    const props = { kind: 'medicao', survey, title: m.name, detail: [KIND_LABEL[m.kind] ?? m.kind, qty, m.road ?? '', fmtDay(m.updatedAt)].filter(Boolean).join(' · ') };
    if (m.kind === 'area' && m.coords.length >= 3) {
      const ring = openRing(m.coords);
      features.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
    } else if (m.kind === 'pontos' || m.coords.length === 1) {
      for (const p of m.coords) features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: p } });
    } else {
      for (const part of splitAtBreaks(m.coords, m.breaks ?? [])) if (part.length >= 2) features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: part } });
    }
  }
  for (const f of photos) {
    const survey = names.get(f.projectId);
    if (!survey || f.deletedAt || !f.position) continue;
    const place = f.place ? `${f.place.road}${f.place.pk != null ? ' (PK estimado)' : ''}` : '';
    features.push({
      type: 'Feature',
      properties: { kind: 'fotografia', survey, title: f.fileName, detail: ['Fotografia', place, fmtDay(f.takenAt)].filter(Boolean).join(' · ') },
      geometry: { type: 'Point', coordinates: [f.position.lon, f.position.lat] },
    });
  }
  return { type: 'FeatureCollection', features };
}

const TRACK_STATE: Partial<Record<TrackRow['status'], string>> = { gravando: 'a gravar', pausado: 'em pausa', terminado: 'terminado sem medição' };

/** Percurso sem medição: o que ainda não tem uma medição associada e não foi descartado. */
export const isOpenTrack = (t: Pick<TrackRow, 'status' | 'measurementId'>) => t.status !== 'descartado' && !t.measurementId;

/**
 * Percursos ainda sem medição dos outros levantamentos: só as posições aceites pelo filtro ou
 * incluídas à mão, partidas nas lacunas de sinal (sem ligar a linha reta de uma lacuna).
 */
export function openTrackFeatures(
  projects: Pick<LocalProject, 'id' | 'name' | 'deletedAt'>[],
  tracks: Pick<TrackRow, 'id' | 'projectId' | 'name' | 'status' | 'measurementId' | 'startedAt'>[],
  points: Pick<TrackPointRow, 'trackId' | 'seq' | 'lon' | 'lat' | 'status' | 'excluded' | 'gap'>[],
  activeId: string,
): Feature[] {
  const names = new Map(projects.filter((p) => !p.deletedAt && p.id !== activeId).map((p) => [p.id, p.name]));
  const byTrack = new Map<string, typeof points>();
  for (const p of points) (byTrack.get(p.trackId) ?? byTrack.set(p.trackId, []).get(p.trackId)!).push(p);
  const out: Feature[] = [];
  for (const t of tracks) {
    const survey = names.get(t.projectId);
    if (!survey || !isOpenTrack(t)) continue;
    const pts = (byTrack.get(t.id) ?? []).filter((p) => p.excluded === false || (p.excluded !== true && p.status === 'ok')).sort((a, b) => a.seq - b.seq);
    const parts: LonLat[][] = [[]];
    for (const p of pts) {
      if (p.gap && parts[parts.length - 1].length) parts.push([]);
      parts[parts.length - 1].push([p.lon, p.lat]);
    }
    const props = { kind: 'percurso', survey, title: t.name, detail: ['Percurso', TRACK_STATE[t.status] ?? t.status, fmtDay(t.startedAt)].filter(Boolean).join(' · ') };
    for (const part of parts) if (part.length >= 2) out.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: part } });
  }
  return out;
}

const PREF = 'roadmeasure.otherSurveys.v1';
const loadPref = () => {
  try {
    return localStorage.getItem(PREF) === '1';
  } catch {
    return false;
  }
};

interface OtherSurveysState {
  visible: boolean;
  data: FeatureCollection;
  surveys: number;
  setVisible(v: boolean): void;
  load(): Promise<void>;
}

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

export const useOtherSurveys = create<OtherSurveysState>((set, get) => ({
  visible: loadPref(),
  data: EMPTY,
  surveys: 0,
  setVisible(v) {
    try {
      localStorage.setItem(PREF, v ? '1' : '0');
    } catch {
      // preferência só nesta sessão
    }
    set({ visible: v });
    void get().load();
  },
  async load() {
    if (!get().visible) {
      set({ data: EMPTY, surveys: 0 });
      return;
    }
    const active = activeProjectId();
    const projects = (await measureDb.projects.toArray()).filter((p) => !p.deletedAt && p.id !== active);
    const ids = projects.map((p) => p.id);
    const [measurements, photos] = ids.length
      ? await Promise.all([measureDb.measurements.where('projectId').anyOf(ids).toArray(), measureDb.photos.where('projectId').anyOf(ids).toArray()])
      : [[], []];
    const data = otherSurveyFeatures(projects, measurements, photos, active);
    const tracks = ids.length ? (await measureDb.tracks.filter((t) => ids.includes(t.projectId) && isOpenTrack(t)).toArray()) : [];
    if (tracks.length) {
      const points = (await Promise.all(tracks.map((t) => measureDb.trackPoints.where('[trackId+seq]').between([t.id, -Infinity], [t.id, Infinity]).toArray()))).flat();
      data.features.push(...openTrackFeatures(projects, tracks, points, active));
    }
    set({ data, surveys: new Set(data.features.map((f) => f.properties?.survey)).size });
  },
}));
