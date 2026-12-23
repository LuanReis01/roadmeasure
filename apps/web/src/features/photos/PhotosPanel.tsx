/** Separador "Fotos" (E7): tirar/importar, localização, ligações, exportação. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatPk, geodesicDistance } from '@roadmeasure/geo';
import type { PhotoRow, TrackRow } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { useMeasureStore } from '../measure/measureStore';
import { usePkStore } from '../pk/pkStore';
import { useSyncStore } from '../sync/syncStore';
import { listTracks } from '../track/trackDb';
import { useMapStore } from '../../store/mapStore';
import { useParts } from '../../components/parts';
import { downloadOriginal, downloadPhotosZip } from './photoExport';
import { photoBytes, verifyOriginal } from './photoRepo';
import { placeText, positionText } from './photoModel';
import { usePhotoStore } from './photoStore';

const btn = 'rounded border border-slate-600 px-2 py-1 text-xs hover:bg-slate-700 disabled:opacity-50';
const fmtTime = (iso: string) => new Date(iso).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' });

function Thumb({ p, className }: { p: PhotoRow; className: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    let alive = true;
    void (async () => {
      const f = (await photoBytes(p.id, 'reduzida')) ?? (await photoBytes(p.id, 'original'));
      if (!f || !alive) return;
      u = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: f.mime }));
      setUrl(u);
    })();
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [p.id]);
  return url ? <img src={url} alt={p.fileName} className={`${className} object-cover`} /> : <div className={`${className} bg-slate-800`} />;
}

export default function PhotosPanel() {
  const { list, selectedId, busy, notice, error, load, add, select } = usePhotoStore();
  const activeProject = useSyncStore((s) => s.activeProject);
  const project = useSyncStore((s) => s.projects.find((p) => p.id === s.activeProject));
  const syncing = useSyncStore((s) => s.busy);
  const ro = readOnlyReason(project);
  const cam = useRef<HTMLInputElement>(null);
  const imp = useRef<HTMLInputElement>(null);
  const [showDeleted, setShowDeleted] = useState(false);

  useEffect(() => {
    void load();
  }, [activeProject, load]);

  const live = list.filter((p) => !p.deletedAt);
  const deleted = list.filter((p) => p.deletedAt);
  // cada miniatura lê o seu ficheiro: só se abrem as da parte mostrada (filas de 3)
  const { shown, more } = useParts(live, activeProject, 60);
  const gone = useParts(deleted, activeProject);
  const sel = list.find((p) => p.id === selectedId);
  if (sel) return <PhotoDetail p={sel} readOnly={!!ro} onBack={() => select(null)} />;

  const onFiles = (source: 'camara' | 'importada') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (files.length) void add(files, source);
  };

  return (
    <div className="space-y-3 text-sm">
      {ro && <p className="text-xs text-amber-300">{ro}</p>}
      <div className="flex gap-2">
        <button disabled={busy || !!ro} className="flex-1 rounded bg-sky-600 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50" onClick={() => cam.current?.click()}>
          Tirar fotografia
        </button>
        <button disabled={busy || !!ro} className={`${btn} flex-1 py-2`} onClick={() => imp.current?.click()}>
          Importar
        </button>
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFiles('camara')} />
      <input ref={imp} type="file" accept="image/*" multiple className="hidden" onChange={onFiles('importada')} />
      <p className="text-[11px] leading-snug text-slate-500">
        Tirada aqui: fica com a posição GPS se o GPS estiver ligado e com uma posição recente (≤ 30 s). Importada: usa a posição e a hora do EXIF, se existirem. O original é guardado intacto neste dispositivo; para a base central vai só uma cópia reduzida.
      </p>
      {busy && <p className="text-xs text-slate-400">A guardar…</p>}
      {notice && <p className="text-xs text-emerald-300">{notice}</p>}
      {error && <p className="text-xs text-red-300">{error}</p>}
      {live.length === 0 ? (
        <p className="text-xs text-slate-400">{syncing ? 'A sincronizar: as fotografias dos colegas podem estar a chegar.' : 'Ainda não há fotografias neste projeto.'}</p>
      ) : (
        <ul className="grid grid-cols-3 gap-1.5">
          {shown.map((p) => (
            <li key={p.id}>
              <button className="relative block w-full" onClick={() => select(p.id)} title={`${fmtTime(p.takenAt)} — ${positionText(p.position)}`}>
                <Thumb p={p} className="aspect-square w-full rounded" />
                {!p.position && <span className="absolute bottom-1 left-1 rounded bg-amber-600 px-1 text-[9px] font-semibold text-white">sem local</span>}
                {p.position?.source === 'manual' && <span className="absolute bottom-1 left-1 rounded bg-violet-600 px-1 text-[9px] font-semibold text-white">posterior</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {more}
      {live.length > 0 && (
        <button className={`${btn} w-full`} onClick={() => void downloadPhotosZip(list, `fotografias_${(project?.name ?? 'projeto').replace(/[^\p{L}\p{N}]+/gu, '_')}`)}>
          Exportar fotografias (ZIP: originais, lista e posições)
        </button>
      )}
      {deleted.length > 0 && (
        <div>
          <button className="text-xs text-slate-400 underline" onClick={() => setShowDeleted((v) => !v)}>
            Fotografias eliminadas ({deleted.length})
          </button>
          {showDeleted && (
            <ul className="mt-1 space-y-1">
              {gone.shown.map((p) => (
                <li key={p.id} className="flex items-center gap-2 text-xs">
                  <Thumb p={p} className="h-8 w-8 rounded opacity-60" />
                  <span className="flex-1 truncate text-slate-400">{p.fileName}</span>
                  <button disabled={busy || !!ro} className={btn} onClick={() => void usePhotoStore.getState().restore(p.id)}>
                    Repor
                  </button>
                </li>
              ))}
            </ul>
          )}
          {showDeleted && gone.more}
        </div>
      )}
    </div>
  );
}

function PhotoDetail({ p, readOnly, onBack }: { p: PhotoRow; readOnly: boolean; onBack: () => void }) {
  const { busy, notice, error, picking, update, startPicking, cancelPicking, clearLocation, remove } = usePhotoStore();
  const measurements = useMeasureStore((s) => s.list);
  const refs = usePkStore((s) => s.refs);
  const map = useMapStore((s) => s.map);
  const [tracks, setTracks] = useState<TrackRow[]>([]);
  const [note, setNote] = useState(p.note);
  const [check, setCheck] = useState<string | null>(null);
  useEffect(() => {
    void listTracks().then((t) => setTracks(t.filter((x) => x.projectId === p.projectId && x.status === 'terminado')));
  }, [p.projectId]);
  useEffect(() => setNote(p.note), [p.id, p.note]);

  // referências PK a menos de 1 km da fotografia (com posição) — a lista completa seria enorme
  const nearRefs = useMemo(() => {
    if (!p.position) return refs.filter((r) => r.id === p.refId);
    const at: [number, number] = [p.position.lon, p.position.lat];
    return refs
      .map((r) => ({ r, d: geodesicDistance(at, [r.lon, r.lat]) }))
      .filter((x) => x.d < 1000 || x.r.id === p.refId)
      .sort((a, b) => a.d - b.d)
      .slice(0, 30)
      .map((x) => x.r);
  }, [refs, p.position, p.refId]);

  const sel = 'w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs';
  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center justify-between">
        <button className="text-xs text-slate-400 hover:text-slate-200" onClick={onBack}>
          ← Fotografias
        </button>
        <span className="text-[11px] text-slate-500">{p.source === 'camara' ? 'Tirada na aplicação' : 'Importada'}</span>
      </div>
      <Thumb p={p} className="max-h-72 w-full rounded" />
      <dl className="space-y-1 text-xs">
        <div>
          <dt className="inline text-slate-400">Hora: </dt>
          <dd className="inline">{fmtTime(p.takenAt)}</dd>
        </div>
        <div>
          <dt className="inline text-slate-400">Local: </dt>
          <dd className={`inline ${p.position ? '' : 'text-amber-300'}`}>{positionText(p.position)}</dd>
        </div>
        {p.place && (
          <div>
            <dt className="inline text-slate-400">Estrada/PK: </dt>
            <dd className="inline">{placeText(p.place)}</dd>
          </div>
        )}
        <div className="text-[11px] text-slate-500">
          {p.fileName} · {(p.size / 1024 / 1024).toFixed(2)} MB{p.width ? ` · ${p.width}×${p.height}` : ''} · {p.createdBy}
          {p.uploadedAt ? ' · cópia reduzida na base central' : p.uploadError ? ` · por enviar (${p.uploadError})` : ''}
        </div>
      </dl>
      {notice && <p className="text-xs text-emerald-300">{notice}</p>}
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex flex-wrap gap-1.5">
        {p.position && map && (
          <button className={btn} onClick={() => map.flyTo({ center: [p.position!.lon, p.position!.lat], zoom: Math.max(map.getZoom(), 17) })}>
            Ver no mapa
          </button>
        )}
        {!readOnly && !p.deletedAt && (!p.position || p.position.source === 'manual') &&
          (picking === p.id ? (
            <button className={`${btn} border-sky-500 text-sky-300`} onClick={cancelPicking}>
              Cancelar (tocar no mapa…)
            </button>
          ) : (
            <button disabled={busy} className={btn} onClick={() => startPicking(p.id)}>
              {p.position ? 'Corrigir local no mapa' : 'Indicar local no mapa'}
            </button>
          ))}
        {!readOnly && p.position?.source === 'manual' && (
          <button disabled={busy} className={btn} onClick={() => void clearLocation(p.id)}>
            Retirar local
          </button>
        )}
        {!p.received && (
          <>
            <button className={btn} onClick={() => void downloadOriginal(p).catch((e: Error) => setCheck(e.message))}>
              Original
            </button>
            <button className={btn} onClick={() => void verifyOriginal(p.id).then((ok) => setCheck(ok ? 'Original intacto (SHA-256 confere).' : 'ATENÇÃO: o original não confere com o SHA-256 registado.'))}>
              Verificar original
            </button>
          </>
        )}
      </div>
      {p.received && (
        <p className="text-xs text-sky-300">
          Recebida de {p.createdBy || 'um colega'}: aqui está só a cópia reduzida. O original (SHA-256 {p.sha256.slice(0, 12)}…) está no aparelho de quem a tirou.
        </p>
      )}
      {check && <p className="text-xs text-slate-300">{check}</p>}
      <fieldset disabled={readOnly || busy || !!p.deletedAt} className="space-y-1.5 border-t border-slate-700 pt-2 disabled:opacity-70">
        <label className="block text-xs text-slate-400">
          Medição
          <select className={sel} value={p.measurementId ?? ''} onChange={(e) => void update(p.id, { measurementId: e.target.value || null })}>
            <option value="">—</option>
            {measurements.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name || m.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-slate-400">
          Referência PK {p.position ? '(até 1 km)' : ''}
          <select className={sel} value={p.refId ?? ''} onChange={(e) => void update(p.id, { refId: e.target.value || null })}>
            <option value="">—</option>
            {nearRefs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.road} PK {formatPk(r.pk)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-slate-400">
          Percurso GPS
          <select className={sel} value={p.trackId ?? ''} onChange={(e) => void update(p.id, { trackId: e.target.value || null })}>
            <option value="">—</option>
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-slate-400">
          Nota
          <textarea rows={2} className={sel} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== p.note && void update(p.id, { note })} />
        </label>
      </fieldset>
      {!readOnly && !p.deletedAt && (
        <button
          disabled={busy}
          className="rounded border border-red-900 px-2 py-1 text-xs text-red-300 hover:bg-red-950"
          onClick={() => confirm('Eliminar esta fotografia? O original continua guardado neste dispositivo e a fotografia pode ser reposta.') && void remove(p.id)}
        >
          Eliminar
        </button>
      )}
    </div>
  );
}

/** Aviso sobre o mapa enquanto se indica o local de uma fotografia (o painel pode estar fechado). */
export function PhotoPickBanner() {
  const picking = usePhotoStore((s) => s.picking);
  const cancel = usePhotoStore((s) => s.cancelPicking);
  if (!picking) return null;
  return (
    <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-sky-600 bg-slate-900/95 px-3 py-2 text-xs text-slate-100 shadow-lg">
      Toque no mapa onde a fotografia foi tirada
      <button className="rounded border border-slate-600 px-2 py-0.5 hover:bg-slate-700" onClick={cancel}>
        Cancelar
      </button>
    </div>
  );
}
