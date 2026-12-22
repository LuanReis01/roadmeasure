import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type { MapMouseEvent } from 'maplibre-gl';
import { CONFIDENCE_LABEL, FLAG_LABEL, MOTION_LABEL, NO_FIX_S, trackConfidence, type ConfidenceLevel, type TrackConfidence, REJECT_LABEL, TRACK_MODE_LABEL, formatLength, isUsed, recordingState, rejectCounts, type RejectReason } from '@roadmeasure/geo';
import { useMapStore } from '../../store/mapStore';
import { TRACK_POINT, setMatchedData, setTrackData } from '../../map/trackLayer';
import { matchKey, matchSummary, useMatchStore } from './trackMatch';
import { useGpsStore, assessGps } from '../gps/gpsStore';
import { SignalWarning } from '../gps/SignalWarning';
import { GpsStoppedNotice } from '../gps/GpsStoppedNotice';
import { trackStats, useTrackStore } from './trackStore';
import PaintStrip from '../producao/PaintStrip';
import { trackEdits } from './trackDb';
import { downloadTrackLayers } from './trackExport';
import ReferenceBlock from './ReferenceBlock';
import type { TrackEditAction, TrackEditRow } from '../measure/db';
import { useSyncStore } from '../sync/syncStore';

const RoadControl = lazy(() => import('../producao/RoadControl'));

const btn = 'rounded px-2.5 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40';

function duration(s: number) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min ${String(ss).padStart(2, '0')} s`;
}

/** Percurso GPS: gravação, recuperação de percursos interrompidos e revisão dos pontos. */
export default function TrackPanel() {
  const st = useTrackStore();
  const { session, track, points, reviewing, unfinished } = st;
  const map = useMapStore((s) => s.map);
  const styleReady = useMapStore((s) => s.styleReady);
  const stats = useMemo(() => (track ? trackStats(track, points) : null), [track, points]);
  // o percurso pertence ao projeto onde foi gravado: só se desenha quando esse é o projeto ativo
  const here = useSyncStore((s) => !track || track.projectId === s.activeProject);

  useEffect(() => {
    void useTrackStore.getState().checkUnfinished();
  }, []);

  // desenhar
  useEffect(() => {
    if (!map || !styleReady) return;
    setTrackData(map, track && here ? points : null, here ? stats?.geom ?? null : null, { showAll: reviewing, selectedSeq: st.selectedSeq });
  }, [map, styleReady, track, here, points, stats, reviewing, st.selectedSeq]);

  // cliques no mapa durante a revisão
  useEffect(() => {
    if (!map || !reviewing) return;
    const onClick = (e: MapMouseEvent) => {
      const s = useTrackStore.getState();
      if (s.mapAction) return void s.mapClick([e.lngLat.lng, e.lngLat.lat]);
      const hit = map.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: [TRACK_POINT] })[0];
      s.selectPoint(hit ? Number(hit.properties.seq) : null);
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [map, reviewing]);

  useEffect(() => {
    if (!map) return;
    map.getCanvas().style.cursor = reviewing && st.mapAction ? 'crosshair' : '';
  }, [map, reviewing, st.mapAction]);

  if (session && track) return <Recording />;
  if (reviewing && track && stats) return <Review />;
  if (unfinished.length) {
    const t = unfinished[0];
    return (
      <Shell title="Percurso por terminar">
        <p className="px-3 py-2 text-slate-300">
          <b className="text-white">{t.name}</b> ({TRACK_MODE_LABEL[t.mode]}), iniciado em {new Date(t.startedAt).toLocaleString('pt-PT')}, ficou {t.status === 'pausado' ? 'em pausa' : 'a gravar'} quando a aplicação foi fechada. Os
          pontos recebidos estão guardados.
        </p>
        <div className="flex flex-wrap gap-1.5 border-t border-slate-700 px-3 py-2">
          <button className={`${btn} bg-orange-600 text-white hover:bg-orange-500`} onClick={() => void openTrackProject(t.projectId).then(() => st.recover(t))}>
            Recuperar
          </button>
          <button
            className={`${btn} text-slate-300 hover:bg-slate-700`}
            onClick={() => confirm('Descartar este percurso? Os pontos ficam guardados, mas não é criada nenhuma medição.') && void st.recover(t).then(() => useTrackStore.getState().discard()).then(() => st.checkUnfinished())}
          >
            Descartar
          </button>
        </div>
      </Shell>
    );
  }
  return null;
}

/** Recuperar um percurso abre o projeto onde foi gravado (se ainda existir), para o desenho ficar nesse projeto. */
async function openTrackProject(projectId: string) {
  const s = useSyncStore.getState();
  if (projectId !== s.activeProject && s.projects.some((p) => p.id === projectId && !p.deletedAt)) await s.setActive(projectId);
}

function Shell({ title, children, right, front }: { title: string; children: React.ReactNode; right?: React.ReactNode; front?: boolean }) {
  return (
    <div className={`absolute bottom-3 left-1/2 ${front ? 'z-[35]' : 'z-20'} max-h-[calc(100%-1.5rem)] overflow-y-auto w-[min(34rem,calc(100%-1.5rem))] -translate-x-1/2 rounded border border-orange-500/70 bg-slate-900/95 text-xs shadow-xl md:bottom-auto md:top-3`}>
      <div className="flex items-center gap-2 border-b border-slate-700 px-3 py-2">
        <span className="font-semibold text-orange-300">{title}</span>
        <span className="ml-auto">{right}</span>
      </div>
      {children}
    </div>
  );
}

function Recording() {
  const { track, points, pause, resume, finish, discard, wakeLock, motion, unsaved, ending } = useTrackStore();
  const fix = useGpsStore((s) => s.fix);
  const recent = useGpsStore((s) => s.recent);
  const gpsStatus = useGpsStore((s) => s.status);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = useMemo(() => trackStats(track, points), [track, points]);
  if (!track) return null;
  const rec = track.status === 'gravando';
  const lastUsed = [...points].reverse().find((p) => isUsed(p));
  const gpsOk = gpsStatus === 'ok' || gpsStatus === 'requesting' || gpsStatus === 'timeout';
  // "a gravar" só enquanto chegam posições (desde o início/retoma desta parte)
  const rs = recordingState(track.status, fix?.receivedAt ?? null, Date.parse(track.updatedAt), now, gpsOk);
  const silent = Math.round(rs.silentS);
  const sig = fix ? assessGps(recent, now) : null;
  const q = sig?.level ?? null;

  return (
    <Shell
      front={!!track.road}
      title={`${track.name} · ${TRACK_MODE_LABEL[track.mode]}`}
      right={
        !rec ? (
          <span className="text-amber-300">Em pausa</span>
        ) : rs.state === 'sem-posicoes' ? (
          <span className="flex items-center gap-1 font-semibold text-amber-300" role="status">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            Sem posições{silent ? ` há ${silent} s` : ''}
          </span>
        ) : (
          <span className="flex items-center gap-1 text-red-300" role="status">
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />A gravar
          </span>
        )
      }
    >
      {track.road ? (
        <Suspense fallback={null}>
          <RoadControl track={track} points={points} geom={s.geom} />
        </Suspense>
      ) : (
        <PaintStrip qty={s.distance} />
      )}
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-3 py-2">
        <span className="font-mono text-lg text-white">{formatLength(s.distance)}</span>
        <span className="text-slate-300">{duration(s.seconds)}</span>
        <span className="text-slate-400">
          {s.used} pontos usados · {s.rejected} rejeitados{s.gaps ? ` · ${s.gaps} lacunas` : ''}
        </span>
      </div>
      <div className="space-y-0.5 border-t border-slate-700 px-3 py-1.5 text-slate-400">
        <p>
          GPS:{' '}
          {fix ? (
            <span className={q === 'bom' || q === 'razoável' ? 'text-green-300' : 'text-amber-300'}>
              ± {fix.accuracy < 10 ? fix.accuracy.toFixed(1) : Math.round(fix.accuracy)} m declarada · sinal {q}{fix.speed !== null ? ` · ${(fix.speed * 3.6).toFixed(1)} km/h` : ''}
            </span>
          ) : (
            <span className="text-amber-300">{gpsStatus === 'off' ? 'desligado' : 'à espera de posição…'}</span>
          )}
          {fix && fix.accuracy > track.opts.maxAccuracy && <span className="text-amber-300"> · precisão acima do limite (± {track.opts.maxAccuracy} m): pontos rejeitados</span>}
        </p>
        {rec && motion && !track.road && (
          <p>
            Movimento (estimado pelas posições dos últimos ~30 s): <span className="text-slate-200">{MOTION_LABEL[motion]}</span>
            {motion === 'parado' && ' — a deriva do GPS parado não é acrescentada'}
          </p>
        )}
        {rec && motion === 'veiculo' && track.mode === 'pe' && (
          <p className="rounded border border-amber-600/60 bg-amber-950/40 px-2 py-1 text-amber-200" role="status">
            A velocidade estimada é de veículo, mas o percurso está no modo a pé. Se está num veículo, termine e grave um percurso novo no modo carro (os limites do filtro são outros).
          </p>
        )}
        {rec && rs.state === 'sem-posicoes' && (
          <p className="rounded border border-amber-600/60 bg-amber-950/40 px-2 py-1 text-amber-200" role="alert">
            {gpsOk ? `Não chegam posições do GPS há ${silent} s` : 'O serviço de localização não está disponível'}: nada está a ser acrescentado ao percurso e
            nenhuma posição é inventada.{' '}
            {silent > track.opts.gapTime
              ? 'Este intervalo já passou o limite de perda de sinal: o troço até à próxima posição fica como lacuna (não contada).'
              : `Se passar de ${track.opts.gapTime} s, o troço até à próxima posição fica como lacuna (não contada).`}
          </p>
        )}
        {unsaved > 0 && (
          <p className="rounded border border-red-600/70 bg-red-950/50 px-2 py-1 text-red-100" role="alert">
            {unsaved === 1 ? 'A última posição ainda não ficou guardada' : `As últimas ${unsaved} posições ainda não ficaram guardadas`} neste aparelho. A tentar de novo: não feche a aplicação. Se continuar, liberte espaço no aparelho.
          </p>
        )}
        {rec && !gpsOk && <GpsStoppedNotice />}
        {sig && !sig.usable && <SignalWarning q={sig} />}
        {lastUsed && !track.road && (
          <p>
            Último ponto: {lastUsed.lat.toFixed(6)}, {lastUsed.lon.toFixed(6)} · {new Date(lastUsed.t).toLocaleTimeString('pt-PT')}
          </p>
        )}
        <p className="text-[11px]">
          {track.road
            ? 'Mantenha a aplicação visível durante o percurso.'
            : `${wakeLock ? 'Ecrã mantido ligado durante a gravação. ' : ''}Mantenha a aplicação visível: com o ecrã bloqueado ou noutra aplicação, o navegador deixa de receber posições e esse intervalo fica como lacuna (não contada).`}
          {s.resumes > 0 && <span className="text-amber-300"> Interrupções por segundo plano: {s.resumes}.</span>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-700 px-3 py-2">
        {rec ? (
          <button className={`${btn} bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-50`} disabled={ending} onClick={() => void pause()}>
            ❚❚ Pausar
          </button>
        ) : (
          <button className={`${btn} bg-orange-600 text-white hover:bg-orange-500 disabled:opacity-50`} disabled={ending} onClick={() => void resume()}>
            ▶ Retomar
          </button>
        )}
        <button className={`${btn} bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50`} disabled={ending} onClick={() => void finish()}>
          ■ Terminar
        </button>
        <span className="flex-1" />
        <button className={`${btn} font-normal text-slate-300 hover:bg-slate-700 disabled:opacity-50`} disabled={ending} onClick={() => confirm('Descartar o percurso? Os pontos ficam guardados, mas não é criada nenhuma medição.') && void discard()}>
          Descartar
        </button>
      </div>
    </Shell>
  );
}

function Review() {
  const st = useTrackStore();
  const { track, points, selectedSeq, mapAction } = st;
  const s = useMemo(() => trackStats(track, points), [track, points]);
  const counts = useMemo(() => rejectCounts(points), [points]);
  const conf = useMemo(() => trackConfidence(points, track?.includeGaps ?? false), [points, track?.includeGaps]);
  const [edits, setEdits] = useState<TrackEditRow[]>([]);
  useEffect(() => {
    if (track) void trackEdits(track.id).then(setEdits);
  }, [track, points]);
  if (!track) return null;
  const sel = selectedSeq === null ? null : points.find((p) => p.seq === selectedSeq) ?? null;

  return (
    <Shell title={`Revisão · ${track.name}`} right={<span className="text-slate-400">{TRACK_MODE_LABEL[track.mode]}</span>}>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-3 py-2">
        <span className="font-mono text-lg text-white">{formatLength(s.distance)}</span>
        <PaintStrip qty={s.distance} inline />
        <span className="text-slate-400">soma de {Math.max(0, s.used - 1 - s.geom.breaks.length)} segmentos válidos</span>
        <span className="text-slate-400">{duration(s.seconds)}</span>
      </div>
      <div className="space-y-1 border-t border-slate-700 px-3 py-1.5 text-slate-400">
        <p>
          {s.received} posições recebidas · {s.used} usadas · {s.rejected} rejeitadas
          {Object.keys(counts).length > 0 && ` (${(Object.entries(counts) as [RejectReason, number][]).map(([k, v]) => `${REJECT_LABEL[k]}: ${v}`).join('; ')})`}
        </p>
        {s.pauses > 0 && <p>{s.pauses} pausa(s) — o percurso durante a pausa não é contado.</p>}
        {s.resumes > 0 && <p className="text-amber-300">{s.resumes} interrupção(ões): a aplicação esteve em segundo plano e não recebeu posições — cada uma abre uma lacuna.</p>}
        {s.noFix.length > 0 && (
          <p className="text-amber-300">
            {s.noFix.length} período(s) sem posições (mais de {NO_FIX_S} s, total {duration(s.noFix.reduce((a, p) => a + p.seconds, 0))}):{' '}
            {s.noFix
              .slice(0, 3)
              .map((p) => `${new Date(p.from).toLocaleTimeString('pt-PT')}–${new Date(p.to).toLocaleTimeString('pt-PT')}`)
              .join(', ')}
            {s.noFix.length > 3 ? '…' : ''}. Nenhuma posição foi inventada para os preencher.
          </p>
        )}
        {s.flagged > 0 && <p>{s.flagged} posição(ões) com velocidade, rumo ou altitude inválidos — esses valores foram ignorados (os recebidos ficam guardados).</p>}
        {s.gaps > 0 && (
          <label className="flex items-center gap-1.5 text-slate-300">
            <input type="checkbox" checked={track.includeGaps} onChange={(e) => void st.setIncludeGaps(e.target.checked)} className="accent-orange-500" />
            Contabilizar {s.gaps} lacuna(s) de sinal em linha reta ({formatLength(track.includeGaps ? 0 : s.gapLength)} {track.includeGaps ? 'incluídos' : 'não contados'})
          </label>
        )}
        <p className="text-[11px]">Toque num ponto para o selecionar. Laranja: usado · cinzento: rejeitado · roxo: movido · verde: acrescentado.</p>
      </div>
      <ConfidenceBlock conf={conf} />
      <MatchBlock />
      {track && <ReferenceBlock track={track} points={points} />}
      {sel === null && edits.length > 0 && <EditHistory edits={edits} />}
      {sel && (
        <div className="space-y-1 border-t border-slate-700 px-3 py-1.5">
          <p className="text-slate-300">
            Ponto {new Date(sel.t).toLocaleTimeString('pt-PT')} · {sel.manual === 'adicionado' ? 'acrescentado na revisão' : `± ${sel.acc.toFixed(1)} m`}
            {sel.speed !== null ? ` · ${(sel.speed * 3.6).toFixed(1)} km/h` : ''} ·{' '}
            {isUsed(sel) ? <span className="text-green-300">usado</span> : <span className="text-amber-300">não usado</span>}
            {sel.reason ? ` · filtro: ${REJECT_LABEL[sel.reason]}` : ''}
            {sel.excluded !== null ? ' · decisão manual' : ''}
            {sel.manual === 'movido' ? ' · movido' : ''}
          </p>
          {sel.flags && sel.flags.length > 0 && <p className="text-amber-300">Avisos: {sel.flags.map((f) => FLAG_LABEL[f]).join('; ')}.</p>}
          {sel.manual === 'movido' && sel.orig && <p className="text-[11px] text-slate-400">Posição recebida do GPS guardada: {sel.orig[1].toFixed(6)}, {sel.orig[0].toFixed(6)}</p>}
          {edits.some((e) => e.seq === sel.seq) && <EditHistory edits={edits.filter((e) => e.seq === sel.seq)} title="Histórico deste ponto" />}
          <div className="flex flex-wrap gap-1.5">
            <button className={`${btn} bg-slate-700 text-slate-100 hover:bg-slate-600`} onClick={() => void st.toggleSelected()}>
              {isUsed(sel) ? 'Excluir' : 'Incluir'}
            </button>
            {sel.excluded !== null && sel.manual !== 'movido' && (
              <button className={`${btn} bg-slate-700 text-slate-100 hover:bg-slate-600`} onClick={() => void st.resetSelected()}>
                Seguir o filtro
              </button>
            )}
            {sel.manual === 'movido' && sel.orig && (
              <button
                className={`${btn} bg-slate-700 text-slate-100 hover:bg-slate-600`}
                title="Volta exatamente à posição entregue pelo GPS; o ponto volta a seguir o filtro"
                onClick={() => void st.restoreSelected()}
              >
                Repor posição recebida
              </button>
            )}
            <button className={`${btn} ${mapAction === 'mover' ? 'bg-cyan-600' : 'bg-slate-700'} text-slate-100 hover:bg-slate-600`} onClick={() => st.setMapAction(mapAction === 'mover' ? null : 'mover')}>
              Mover…
            </button>
            <button className={`${btn} ${mapAction === 'inserir' ? 'bg-cyan-600' : 'bg-slate-700'} text-slate-100 hover:bg-slate-600`} onClick={() => st.setMapAction(mapAction === 'inserir' ? null : 'inserir')}>
              Acrescentar ponto a seguir…
            </button>
          </div>
          {mapAction && <p className="text-cyan-300">Toque no mapa na nova posição.</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-700 px-3 py-2">
        <button
          className={`${btn} font-normal text-slate-300 hover:bg-slate-700`}
          title="Volta a aplicar os filtros às posições recebidas (mantém as decisões manuais)"
          onClick={() => void st.refilterAll()}
        >
          Reaplicar filtros
        </button>
        <button
          className={`${btn} font-normal text-slate-300 hover:bg-slate-700`}
          title="GeoJSON com as posições recebidas, a trajetória só filtrada, a trajetória final, os pontos editados, a confiança e o histórico"
          onClick={() => {
            const m = useMatchStore.getState();
            void downloadTrackLayers(track.id, m.key === matchKey(track, points) ? m.result : null);
          }}
        >
          Exportar camadas
        </button>
        <span className="flex-1" />
        {st.error && <span className="text-amber-300">{st.error}</span>}
        <button className={`${btn} bg-orange-600 text-white hover:bg-orange-500`} onClick={() => void st.closeReview(true)}>
          Concluir revisão
        </button>
      </div>
    </Shell>
  );
}

/** E11: trajetória ajustada à rede (derivada), calculada a pedido. */
function MatchBlock() {
  const { track, points } = useTrackStore();
  const { key, result, busy, error, run, clear } = useMatchStore();
  const map = useMapStore((s) => s.map);
  const styleReady = useMapStore((s) => s.styleReady);
  const current = !!track && key === matchKey(track, points);
  useEffect(() => {
    if (map && styleReady) setMatchedData(map, current ? result : null);
  }, [map, styleReady, current, result]);
  useEffect(() => () => clear(), [track?.id, clear]);
  if (!track) return null;
  const sum = current && result ? matchSummary(result) : null;
  return (
    <div className="space-y-1 border-t border-slate-700 px-3 py-1.5 text-slate-400">
      <div className="flex items-center gap-2">
        <span className="text-slate-300">Ajuste à rede (derivado)</span>
        <span className="flex-1" />
        <button className={`${btn} bg-slate-700 text-slate-100 hover:bg-slate-600 disabled:opacity-50`} disabled={busy} onClick={() => void run(track, points)}>
          {busy ? 'A ajustar…' : current ? 'Recalcular' : 'Ajustar à rede'}
        </button>
      </div>
      {key && !current && !busy && <p className="text-amber-300">O percurso mudou desde o último ajuste: recalcule.</p>}
      {error && <p className="text-amber-300">{error}</p>}
      {sum && (
        <>
          <p className="text-sky-300">{sum.headline}</p>
          {sum.details.map((d, i) => (
            <p key={i} className="text-[11px]">
              {d}
            </p>
          ))}
        </>
      )}
      <p className="text-[11px]">Azul tracejado no mapa. É só uma geometria derivada para comparar e exportar: a medição continua a usar a trajetória medida, e as posições recebidas não são alteradas. Na dúvida, não ajusta.</p>
    </div>
  );
}

const CONF_STYLE: Record<ConfidenceLevel, string> = {
  alta: 'border-green-700/60 bg-green-950/30 text-green-200',
  media: 'border-amber-600/60 bg-amber-950/30 text-amber-200',
  baixa: 'border-red-700/60 bg-red-950/30 text-red-200',
};

function ConfidenceBlock({ conf }: { conf: TrackConfidence }) {
  return (
    <div className="border-t border-slate-700 px-3 py-1.5">
      <div className={`rounded border px-2 py-1 ${CONF_STYLE[conf.level]}`} role="status">
        <p className="font-semibold">Confiança do percurso: {CONFIDENCE_LABEL[conf.level]}</p>
        {conf.reasons.length ? (
          <ul className="list-disc pl-4">
            {conf.reasons.map((r) => (
              <li key={r.code}>{r.text}</li>
            ))}
          </ul>
        ) : (
          <p>Nada nos dados recebidos indica um problema.</p>
        )}
        <p className="text-[11px] opacity-80">Baseada nos dados recebidos; a precisão é a declarada pelo aparelho e não é uma garantia.</p>
      </div>
    </div>
  );
}

const EDIT_LABEL: Record<TrackEditAction, string> = {
  excluido: 'excluído',
  incluido: 'incluído contra o filtro',
  'seguir-filtro': 'voltou a seguir o filtro',
  movido: 'movido',
  reposto: 'posição recebida reposta',
  acrescentado: 'ponto acrescentado',
  refiltrado: 'filtros reaplicados',
  lacunas: 'lacunas',
};

function EditHistory({ edits, title = 'Histórico de edições' }: { edits: TrackEditRow[]; title?: string }) {
  return (
    <details className="border-t border-slate-700 px-3 py-1.5 text-slate-400">
      <summary className="cursor-pointer text-slate-300">
        {title} ({edits.length})
      </summary>
      <ol className="mt-1 max-h-40 space-y-0.5 overflow-y-auto text-[11px]">
        {[...edits].reverse().map((e) => (
          <li key={e.id}>
            {new Date(e.at).toLocaleString('pt-PT')} · {e.user} · {EDIT_LABEL[e.action]}
            {e.seq !== null ? ` · ponto ${Number.isInteger(e.seq) ? e.seq : e.seq.toFixed(1)}` : ''}
            {e.note ? ` · ${e.note}` : ''}
          </li>
        ))}
      </ol>
    </details>
  );
}
