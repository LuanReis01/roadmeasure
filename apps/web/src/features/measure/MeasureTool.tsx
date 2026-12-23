import { useEffect, useState } from 'react';
import { centroidLonLat, formatArea, formatLength, geodesicAzimuth, isOrthoKind, measure, orthoCurve, pointSigma, type MeasureKind } from '@roadmeasure/geo';
import { metersPerPixel } from '../../store/mapStore';
import { ORTHO_MIN_ZOOM, measureImagery, orthoBlocker, showMeasureImagery } from './orthoMeasure';
import { useTrackStore } from '../track/trackStore';
import { useMapStore } from '../../store/mapStore';
import { markOf, setSavedMeasurements } from '../../map/measureLayer';
import { useGpsStore } from '../gps/gpsStore';
import { useMeasureStore } from './measureStore';
import { canFinish, followsRoad, useDrawing } from './useDrawing';
import { followedNow, straightText, useLegs } from './lineRoad';
import { ROAD_SNAP_M } from './roadMeasure';
import { RoadHint } from './RolePicker';
import { AreaMark, LineMark, LineSummary } from '../producao/ToolMarkPicker';
import { roleText } from './roleText';
import { usePaintFlow } from '../producao/paintFlow';
import { linksByMeasurement } from '../producao/docRepo';
import { useLive } from '../producao/useLive';
import { useToolMark } from '../producao/toolMark';
import TwoPointPanel from './TwoPointPanel';
import PaintStrip from '../producao/PaintStrip';
import { measureDb, quantities } from './db';

const KIND_TITLE: Record<MeasureKind, string> = { linha: 'Linha', area: 'Área', pontos: 'Contar elementos', distancia: '2 pontos', percurso: 'Percurso', rotunda: 'Rotunda (ortofoto)', 'meia-rotunda': 'Meia rotunda (ortofoto)' };

// botões confortáveis ao toque (maiores em ecrãs táteis)
const btn = 'rounded-lg px-3 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:px-3.5 pointer-coarse:py-2.5 pointer-coarse:text-sm';
const grey = `${btn} bg-slate-700 text-slate-100 hover:bg-slate-600`;

/**
 * Painel do desenho em curso (as ferramentas abrem-se na barra flutuante — ver MapRail).
 * Fica sempre em baixo, para não tapar a barra nem o centro do mapa.
 */
export default function MeasureTool() {
  const { draft, past, future, snap, followRoad, routing, notice, undo, redo, cancel, finish, removeLast, addVertex, setSnap, setFollowRoad, setNotice, list, selectedId, load, loaded, role, followLine, setFollowLine } =
    useMeasureStore();
  const painting = usePaintFlow((s) => s.stage?.at === 'medir');
  useLegs((s) => s.n);
  const paint = useLive(async () => linksByMeasurement(await measureDb.prodDocs.toArray()), []);
  // o que se está a contornar: a marcação de Pinturas, a da ferramenta Área ou a que a área editada já tem
  const flowMark = usePaintFlow((s) => (s.stage?.at === 'medir' ? s.stage.choice.item.id : null));
  const toolArea = useToolMark((s) => s.area?.item.id ?? null);
  useDrawing(draft?.kind !== 'area' ? null : draft.editingId ? markOf(paint, draft.editingId) : painting ? flowMark : toolArea);
  const map = useMapStore((s) => s.map);
  const styleReady = useMapStore((s) => s.styleReady);
  const fix = useGpsStore((s) => s.fix);
  const gpsOn = useGpsStore((s) => s.status !== 'off');
  const trackBusy = useTrackStore((s) => !!s.session || s.reviewing);
  const twoPoint = useMeasureStore((s) => s.twoPoint);
  const zoom = useMapStore((s) => s.zoom);
  const baseMode = useMapStore((s) => s.baseMode);
  const imagery = useMapStore((s) => s.imagery);
  const imageryDown = useMapStore((s) => s.imageryDown);
  const imageryBlank = useMapStore((s) => s.imageryBlank);

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  // Linha nova: o que se mede já se escolheu antes de abrir o mapa (pedido do utilizador, 2026-12-23), por isso a
  // caixa começa pequena; "Mudar" abre as opções, que encolhem quando ficam escolhidas ou no 1.º ponto
  const lineNew = draft?.kind === 'linha' && !draft.editingId;
  const nPoints = draft?.coords.length ?? 0;
  const [setup, setSetup] = useState(false);
  useEffect(() => {
    if (lineNew) setSetup(false);
  }, [lineNew]);
  useEffect(() => {
    if (lineNew && nPoints === 1) setSetup(false);
  }, [lineNew, nPoints]);

  // medições guardadas no mapa (a que está a ser editada fica escondida)
  useEffect(() => {
    if (map && styleReady) setSavedMeasurements(map, list, selectedId, draft?.editingId ?? null, paint);
  }, [map, styleReady, list, selectedId, draft?.editingId, paint]);

  const toast = notice && (
    <div role="status" className="absolute bottom-3 left-2 right-[4.5rem] z-30 flex items-start gap-2 rounded-lg border border-amber-500/70 bg-slate-900/95 px-3 py-2 text-xs text-amber-100 shadow-xl sm:left-1/2 sm:right-auto sm:w-[28rem] sm:-translate-x-1/2 pointer-coarse:text-sm">
      <span className="min-w-0 flex-1">{notice}</span>
      <button onClick={() => setNotice(null)} className="shrink-0 rounded px-1.5 text-slate-300 hover:bg-slate-700" aria-label="Fechar aviso">
        ✕
      </button>
    </div>
  );

  if (trackBusy) return null;
  // medição nova entre 2 pontos (antes de iniciar, a medir ou depois de guardar): painel próprio
  if ((draft && draft.kind === 'distancia' && !draft.editingId) || (!draft && twoPoint))
    return (
      <>
        {toast}
        <TwoPointPanel />
      </>
    );
  if (!draft) return toast || null;

  // Linha a seguir a estrada: mede-se o traçado, não as retas entre os pontos
  const road = followsRoad() && draft.coords.length >= 2 ? followedNow(draft.coords) : null;
  const shape = road?.coords ?? draft.coords;
  const r = measure(draft.kind, shape);
  const straight = road ? straightText(road.legs) : null;
  const ready = canFinish();
  const twoPoints = draft.kind === 'distancia';
  const ortho = isOrthoKind(draft.kind);
  // rotunda / meia rotunda: estimativa com a incerteza do zoom atual
  const oc = ortho
    ? orthoCurve(draft.kind as 'rotunda' | 'meia-rotunda', draft.coords, pointSigma(measureImagery().gsd, metersPerPixel(draft.coords.length ? centroidLonLat(draft.coords)[1] : 39.5, zoom)))
    : null;
  const blocker = ortho ? orthoBlocker(baseMode, imagery, zoom, imageryDown, draft.coords, imageryBlank) : null;
  const roadMode = twoPoints && followRoad && !draft.editingId;
  const compact = lineNew && !setup;
  const hint = ortho
    ? draft.kind === 'rotunda'
      ? draft.coords.length < 3
        ? `Toque no contorno (ponto ${draft.coords.length + 1}; o ideal são 5 a 8, à volta toda).`
        : 'Mais pontos à volta do contorno, ou arraste-os para ajustar.'
      : draft.coords.length < 3
        ? `Marque por ordem: início, intermédios, fim (ponto ${draft.coords.length + 1}).`
        : 'Do 1.º ao último ponto. Arraste os pontos para ajustar.'
    : routing
    ? 'A calcular o caminho pela estrada…'
    : twoPoints
      ? draft.coords.length === 0
        ? 'Toque no mapa para colocar o ponto 1.'
        : draft.coords.length === 1
          ? `Toque no mapa para colocar o ponto 2 — a medição conclui${roadMode ? ' e segue a estrada' : ''}.`
          : 'Arraste os pontos para os ajustar. Distância em linha reta (geodésica).'
      : draft.coords.length === 0
        ? 'Toque no mapa para colocar o 1.º ponto.'
        : followsRoad()
          ? draft.coords.length === 1
            ? 'Toque noutro ponto da estrada: o traçado segue as curvas.'
            : 'Foi por outra estrada? Acrescente um ponto no meio.'
        : draft.kind === 'area' && draft.coords.length >= 3
          ? 'Toque no 1.º ponto (branco) ou em "Concluir" para fechar.'
          : 'Arraste um vértice para o mover; toque num ponto branco intermédio para inserir.';

  return (
    <>
      {toast}
      <div className="absolute bottom-2 left-2 right-[4.5rem] z-20 rounded-xl border border-rose-500/70 bg-slate-900/95 text-xs shadow-xl sm:left-1/2 sm:right-auto sm:w-[min(36rem,calc(100%-1rem))] sm:-translate-x-1/2 pointer-coarse:text-sm">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-slate-700 px-3 py-2">
          <span className="font-semibold text-rose-300">
            {compact ? KIND_TITLE[draft.kind] : `${draft.editingId ? 'A editar' : 'Nova medição'} · ${KIND_TITLE[draft.kind]}`}
          </span>
          {(draft.kind === 'linha' || (twoPoints && draft.coords.length === 2)) && <span className="font-mono text-base text-white">{formatLength(r.length)}</span>}
          {twoPoints && draft.coords.length === 2 && (
            <span className="text-slate-400" title="Azimute geodésico do ponto inicial para o final (0° = Norte)">
              rumo {Math.round((geodesicAzimuth(draft.coords[0], draft.coords[1]) + 360) % 360)}°
            </span>
          )}
          {draft.kind === 'area' && (
            <>
              <span className="font-mono text-base text-white">{formatArea(r.area)}</span>
              <span className="text-slate-400">perímetro {formatLength(r.length)}</span>
            </>
          )}
          {!twoPoints && !compact && (
            <span className="text-slate-400">
              {draft.coords.length} {draft.kind === 'pontos' ? 'elementos' : road ? 'pontos' : 'vértices'}
            </span>
          )}
          {oc && oc.fit && !oc.errors.length && (
            <>
              <span className="font-mono text-base text-white">{formatLength(oc.length)}</span>
              <span className="text-slate-400">{draft.kind === 'rotunda' ? 'perímetro' : 'arco'} · ± {formatLength(oc.uncertainty)} (estimativa)</span>
            </>
          )}
          {draft.gpsAccuracy !== null && <span className="text-slate-400">GPS ± {Math.round(draft.gpsAccuracy)} m</span>}
          {lineNew && (
            <button type="button" className="ml-auto rounded px-2 py-0.5 text-sky-300 underline hover:bg-slate-800 pointer-coarse:py-1.5" disabled={routing} onClick={() => setSetup(!setup)}>
              {setup ? 'Esconder' : 'Opções'}
            </button>
          )}
        </div>
        {!draft.editingId && <PaintStrip qty={ready || draft.kind === 'pontos' ? quantities({ kind: draft.kind, coords: shape, multiplier: 1, width: null }).main.value : null} />}
        {compact && (road?.pending || straight || (!painting) || (role && ready)) && (
          <div className="space-y-1 border-b border-slate-700 px-3 py-1.5">
            {!painting && <LineSummary onOpen={() => setSetup(true)} disabled={routing} />}
            {role && ready && <p className="text-slate-300">{roleText(r.length, role)}</p>}
            {road && road.pending > 0 && <p className="text-slate-400">A calcular o caminho pela estrada…</p>}
            {straight && <p className="text-amber-200">{straight}</p>}
          </div>
        )}
        {lineNew && setup && (
          <div className="space-y-1 border-b border-slate-700 px-3 py-2">
            <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Traçado da linha">
              {[
                { v: false, label: 'À mão', title: 'Linhas retas entre os pontos' },
                { v: true, label: 'Ajustar à estrada', title: `O traçado acompanha o eixo da Rede Rodoviária Nacional entre os pontos. Pontos a menos de ${ROAD_SNAP_M} m de uma estrada nacional.` },
              ].map((o) => (
                <button
                  key={o.label}
                  role="radio"
                  aria-checked={followLine === o.v}
                  title={o.title}
                  disabled={routing}
                  onClick={() => setFollowLine(o.v)}
                  className={`${btn} border ${followLine === o.v ? 'border-rose-400 bg-rose-600/30 text-white' : 'border-slate-600 text-slate-300 hover:bg-slate-800'}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {road && road.pending > 0 && <p className="text-slate-400">A calcular o caminho pela estrada…</p>}
            {straight && <p className="text-amber-200">{straight}</p>}
          </div>
        )}
        {lineNew && setup && !painting && (
          <div className="space-y-1.5 border-b border-slate-700 px-3 py-2">
            <LineMark onReady={() => setSetup(false)} />
            {role === 'ambos' && !draft.coords.length && <RoadHint />}
            {role && ready && <p className="text-slate-300">{roleText(r.length, role)}</p>}
          </div>
        )}
        {draft.kind === 'area' && !draft.editingId && !painting && (
          <div className="space-y-1.5 border-b border-slate-700 px-3 py-2">
            <AreaMark started={draft.coords.length > 0} />
          </div>
        )}
        {ortho && (
          // compacto: no telemóvel o painel não pode tapar a rotunda
          <div className="border-b border-slate-700 px-3 py-1 text-[11px] leading-snug pointer-coarse:text-xs">
            <span className="text-amber-200/90" title="Estimativa por imagem aérea, sem precisão topográfica">
              Estimativa · {measureImagery().label} ({String(measureImagery().gsd).replace('.', ',')} m)
              {zoom < ORTHO_MIN_ZOOM && !blocker ? ` · aproxime (zoom ${zoom.toFixed(0)} → ${ORTHO_MIN_ZOOM})` : ''}
            </span>
            {blocker ? (
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-red-300">
                {blocker}
                {baseMode === 'map' || imagery !== measureImagery().id ? (
                  <button className="rounded bg-slate-700 px-2 py-1 text-slate-100 hover:bg-slate-600" onClick={showMeasureImagery}>
                    Mostrar a ortofoto
                  </button>
                ) : null}
              </span>
            ) : (
              oc?.warnings[0] && <span className="mt-0.5 block text-amber-300">{oc.warnings[0]}</span>
            )}
          </div>
        )}
        {(!compact || nPoints === 0 || r.errors.length > 0) && (
        <div className="px-3 py-1.5 text-slate-400">
          {r.errors.length && draft.coords.length >= (draft.kind === 'area' || ortho ? 3 : 2) && !twoPoints ? <span className="text-red-300">{r.errors.join(' ')}{draft.kind === 'area' && draft.coords.length > 3 && ' Arraste os pontos para corrigir.'}</span> : hint}
        </div>
        )}
        {twoPoints && !draft.editingId && (
          <div className="flex flex-wrap gap-1.5 px-3 pb-2" role="radiogroup" aria-label="Como medir entre os 2 pontos">
            {[
              { v: true, label: 'Ajustar à estrada', title: `Segue o eixo da Rede Rodoviária Nacional (curvas, rotundas, ramos). Pontos a menos de ${ROAD_SNAP_M} m de uma estrada nacional.` },
              { v: false, label: 'Linha reta', title: 'Distância geodésica em linha reta entre os 2 pontos' },
            ].map((o) => (
              <button
                key={o.label}
                role="radio"
                aria-checked={followRoad === o.v}
                title={o.title}
                disabled={routing}
                onClick={() => setFollowRoad(o.v)}
                className={`${btn} border ${followRoad === o.v ? 'border-rose-400 bg-rose-600/30 text-white' : 'border-slate-600 text-slate-300 hover:bg-slate-800'}`}
              >
                {o.label}
              </button>
            ))}
          </div>
        )}
        <div className={`flex flex-wrap items-center border-t border-slate-700 px-3 py-2 ${compact ? 'gap-1' : 'gap-1.5'}`}>
          <button className={grey} onClick={undo} disabled={!past.length || routing} title="Desfazer (Ctrl+Z)" aria-label="Desfazer">
            {compact ? '↶' : '↶ Desfazer'}
          </button>
          <button className={grey} onClick={redo} disabled={!future.length || routing} title="Refazer (Ctrl+Y)" aria-label="Refazer">
            {compact ? '↷' : '↷ Refazer'}
          </button>
          <button
            className={grey}
            onClick={removeLast}
            disabled={!draft.coords.length || routing}
            title={draft.selected !== null ? 'Apagar o vértice selecionado (Delete)' : 'Apagar o último ponto colocado (Delete)'}
            aria-label="Apagar o ponto"
          >
            {compact ? '⌫' : '⌫ Apagar'}
          </button>
          {gpsOn && !ortho && draft.kind !== 'linha' && (
            <button
              className={`${btn} bg-blue-700 text-white hover:bg-blue-600`}
              disabled={!fix || routing}
              onClick={() => fix && addVertex(fix.lonLat, fix.accuracy)}
              title="Acrescentar a posição GPS atual como vértice"
            >
              + GPS{fix ? ` ± ${Math.round(fix.accuracy)} m` : ''}
            </button>
          )}
          {!twoPoints && !ortho && !followsRoad() && !compact && (
            <label className="flex cursor-pointer items-center gap-1.5 px-1 text-slate-300" title="Os pontos colocados perto de uma estrada da rede nacional são encaixados no eixo oficial (IP)">
              <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} className="h-4 w-4 accent-rose-500" />
              Encaixar no eixo
            </label>
          )}
          <span className="flex-1" />
          <button className={`${btn} text-slate-300 hover:bg-slate-700`} disabled={routing} onClick={() => (!draft.coords.length || confirm('Cancelar a medição em curso?')) && cancel()} aria-label="Cancelar" title="Cancelar a medição">
            {compact ? '✕' : 'Cancelar'}
          </button>
          {!(roadMode && draft.coords.length < 2) && (
            <button className={`${btn} bg-rose-600 font-semibold text-white hover:bg-rose-500`} disabled={!ready || r.errors.length > 0 || routing || !!blocker} onClick={() => void finish()}>
              Concluir
            </button>
          )}
        </div>
      </div>
    </>
  );
}
