import { useEffect, useState } from 'react';
import { TRACK_MODE_LABEL, formatArea, formatLength, geodesicAzimuth, measure, type MeasureKind, type TrackMode } from '@roadmeasure/geo';
import { useTrackStore } from '../track/trackStore';
import { useMapStore } from '../../store/mapStore';
import { setSavedMeasurements } from '../../map/measureLayer';
import { useGpsStore } from '../gps/gpsStore';
import { useMeasureStore } from './measureStore';
import { canFinish, useDrawing } from './useDrawing';

const TOOLS: { kind: MeasureKind; label: string; title: string; icon: string }[] = [
  { kind: 'linha', label: 'Linha', title: 'Medir comprimento (linha)', icon: 'M4 18 L10 8 L15 14 L20 5' },
  { kind: 'area', label: 'Área', title: 'Medir área (polígono)', icon: 'M5 7 L17 4 L20 16 L8 20 Z' },
  { kind: 'pontos', label: 'Pontos', title: 'Contar elementos (pontos)', icon: 'M6 6h.01M18 8h.01M9 17h.01M16 18h.01' },
  { kind: 'distancia', label: 'Distância', title: 'Medição por pontos: distância em linha reta entre um ponto inicial e um ponto final', icon: 'M5 19 L19 5 M5 19h.01 M19 5h.01' },
];

const KIND_TITLE: Record<MeasureKind, string> = { linha: 'Linha', area: 'Área', pontos: 'Pontos', distancia: 'Medição por pontos', percurso: 'Percurso' };

const btn = 'rounded px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-40';

/** Barra de ferramentas de medição + painel do desenho em curso. */
export default function MeasureTool() {
  useDrawing();
  const { draft, past, future, snap, startDraw, undo, redo, cancel, finish, removeVertex, addVertex, setSnap, list, selectedId, load, loaded } = useMeasureStore();
  const map = useMapStore((s) => s.map);
  const styleReady = useMapStore((s) => s.styleReady);
  const fix = useGpsStore((s) => s.fix);
  const gpsOn = useGpsStore((s) => s.status !== 'off');
  const trackBusy = useTrackStore((s) => !!s.session || s.reviewing);
  const startTrack = useTrackStore((s) => s.start);
  const [trackMenu, setTrackMenu] = useState(false);

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  // medições guardadas no mapa (a que está a ser editada fica escondida)
  useEffect(() => {
    if (map && styleReady) setSavedMeasurements(map, list, selectedId, draft?.editingId ?? null);
  }, [map, styleReady, list, selectedId, draft?.editingId]);

  if (trackBusy) return null;

  if (!draft) {
    return (
      <div className="absolute left-3 top-3 z-10 flex flex-wrap overflow-hidden rounded border border-slate-600 bg-slate-900/95 shadow-lg" role="toolbar" aria-label="Ferramentas de medição">
        {TOOLS.map((t) => (
          <button
            key={t.kind}
            onClick={() => {
              useMapStore.getState().setPicked(null);
              startDraw(t.kind);
            }}
            title={t.title}
            className="flex items-center gap-1.5 border-r border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 last:border-r-0 hover:bg-slate-700"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={t.kind === 'pontos' ? 4 : 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={t.icon} />
            </svg>
            {t.label}
          </button>
        ))}
        <div className="relative">
          <button
            onClick={() => setTrackMenu((o) => !o)}
            aria-expanded={trackMenu}
            title="Iniciar percurso GPS: grava a trajetória e mede a distância percorrida"
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-orange-200 hover:bg-slate-700"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
              <path d="M5 19c3-6 4 2 7-4s5 0 7-10" />
              <circle cx="5" cy="19" r="1.5" />
            </svg>
            Percurso GPS
          </button>
        </div>
        {trackMenu && (
          <div className="flex w-full items-center gap-1.5 border-t border-slate-700 px-2 py-1.5 text-xs">
            <span className="text-slate-400">Iniciar percurso:</span>
            {(['pe', 'carro'] as TrackMode[]).map((m) => (
              <button
                key={m}
                className="rounded bg-orange-600 px-2 py-1 font-semibold text-white hover:bg-orange-500"
                onClick={() => {
                  setTrackMenu(false);
                  useMapStore.getState().setPicked(null);
                  void startTrack(m);
                }}
              >
                {TRACK_MODE_LABEL[m]}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const r = measure(draft.kind, draft.coords);
  const ready = canFinish();
  const hint =
    draft.kind === 'distancia'
      ? draft.coords.length === 0
        ? 'Clique no mapa para colocar o ponto inicial.'
        : draft.coords.length === 1
          ? 'Clique no mapa para colocar o ponto final.'
          : 'Arraste os pontos para os ajustar. Distância em linha reta (geodésica) — não é a distância ao longo da estrada.'
      : draft.coords.length === 0
      ? 'Clique no mapa para colocar o 1.º ponto.'
      : draft.kind === 'area' && draft.coords.length >= 3
        ? 'Clique no 1.º ponto (branco) ou em "Concluir" para fechar.'
        : 'Arraste um vértice para o mover; clique num ponto branco intermédio para inserir.';

  return (
    <div className="absolute bottom-3 left-1/2 z-20 w-[min(34rem,calc(100%-1.5rem))] md:bottom-auto md:top-3 -translate-x-1/2 rounded border border-rose-500/70 bg-slate-900/95 text-xs shadow-xl">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-slate-700 px-3 py-2">
        <span className="font-semibold text-rose-300">
          {draft.editingId ? 'A editar' : 'Nova medição'} · {KIND_TITLE[draft.kind]}
        </span>
        {(draft.kind === 'linha' || draft.kind === 'distancia') && <span className="font-mono text-base text-white">{formatLength(r.length)}</span>}
        {draft.kind === 'distancia' && draft.coords.length === 2 && (
          <span className="text-slate-400" title="Azimute geodésico do ponto inicial para o final (0° = Norte)">
            {(r.length / 1000).toLocaleString('pt-PT', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} km · rumo {Math.round((geodesicAzimuth(draft.coords[0], draft.coords[1]) + 360) % 360)}°
          </span>
        )}
        {draft.kind === 'area' && (
          <>
            <span className="font-mono text-base text-white">{formatArea(r.area)}</span>
            <span className="text-slate-400">perímetro {formatLength(r.length)}</span>
          </>
        )}
        <span className="text-slate-400">
          {r.vertices} {draft.kind === 'pontos' ? 'elementos' : 'vértices'}
        </span>
        {draft.gpsAccuracy !== null && <span className="text-slate-400">GPS ± {Math.round(draft.gpsAccuracy)} m</span>}
      </div>
      <div className="px-3 py-1.5 text-slate-400">
        {r.errors.length && draft.coords.length >= (draft.kind === 'area' ? 3 : 2) && draft.kind !== 'distancia' ?<span className="text-red-300">{r.errors.join(' ')}</span> : hint}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-700 px-3 py-2">
        <button className={`${btn} bg-slate-700 text-slate-100 hover:bg-slate-600`} onClick={undo} disabled={!past.length} title="Desfazer (Ctrl+Z)">
          ↶ Desfazer
        </button>
        <button className={`${btn} bg-slate-700 text-slate-100 hover:bg-slate-600`} onClick={redo} disabled={!future.length} title="Refazer (Ctrl+Y)">
          ↷ Refazer
        </button>
        <button
          className={`${btn} bg-slate-700 text-slate-100 hover:bg-slate-600`}
          onClick={() => draft.selected !== null && removeVertex(draft.selected)}
          disabled={draft.selected === null}
          title="Clique num vértice para o selecionar (Delete)"
        >
          Apagar vértice
        </button>
        <label className="flex cursor-pointer items-center gap-1 px-1 text-slate-300" title="Os pontos colocados perto de uma estrada da rede nacional são encaixados no eixo oficial (IP)">
          <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} className="accent-rose-500" />
          Encaixar no eixo
        </label>
        {gpsOn && (
          <button
            className={`${btn} bg-blue-700 text-white hover:bg-blue-600`}
            disabled={!fix}
            onClick={() => fix && addVertex(fix.lonLat, fix.accuracy)}
            title="Acrescentar a posição GPS atual como vértice"
          >
            + Posição GPS{fix ? ` (± ${Math.round(fix.accuracy)} m)` : ''}
          </button>
        )}
        <span className="flex-1" />
        <button
          className={`${btn} text-slate-300 hover:bg-slate-700`}
          onClick={() => (!draft.coords.length || confirm('Cancelar a medição em curso?')) && cancel()}
        >
          Cancelar
        </button>
        <button className={`${btn} bg-rose-600 font-semibold text-white hover:bg-rose-500`} disabled={!ready || r.errors.length > 0} onClick={() => void finish()}>
          Concluir
        </button>
      </div>
    </div>
  );
}
