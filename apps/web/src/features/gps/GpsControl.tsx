import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDms, lonLatToPtTm06, type SignalLevel } from '@roadmeasure/geo';
import { SignalWarning, fmtM } from './SignalWarning';
import { useMapStore } from '../../store/mapStore';
import { setGpsData } from '../../map/gpsLayer';
import { usePkStore } from '../pk/pkStore';
import { PkBlock, cardinal } from '../pk/PkInfo';
import { openConfirmHere } from '../pk/confirmStore';
import { searchRadius, useRoadMatch } from './roadMatchStore';
import RoadStrip from './RoadStrip';
import { GPS_STATUS_LABEL, GPS_STOPPED, assessGps, useGpsStore } from './gpsStore';
import { GpsStoppedNotice } from './GpsStoppedNotice';
import { useTrackStore } from '../track/trackStore';
import { DRIVE_OFFSET, DRIVE_PITCH, DRIVE_ZOOM, easeDuration, isStale, nextCourse, type CourseState } from './follow';

/** Desligar o GPS com um percurso a gravar põe o percurso em pausa (com confirmação). */
function stopGps(stop: () => void) {
  const s = useTrackStore.getState().session;
  if (s?.track.status === 'gravando') {
    if (!confirm('Há um percurso GPS a gravar. Desligar o GPS põe o percurso em pausa. Continuar?')) return;
    void useTrackStore.getState().pause();
  }
  stop();
}

const SIGNAL_COLOR: Record<SignalLevel, string> = {
  bom: 'bg-green-500',
  razoável: 'bg-lime-400',
  fraco: 'bg-amber-400',
  mau: 'bg-red-500',
  desatualizado: 'bg-slate-500',
};


function DriveIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2 L20 21 L12 16.5 L4 21 Z" />
    </svg>
  );
}

function LocateIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
      <circle cx="12" cy="12" r="8" />
    </svg>
  );
}

/** Zoom mínimo ao centrar na posição (nível de rua). */
const LOCATE_ZOOM = 17;
/** Centrar (com aproximação) na próxima posição recebida. */
const firstFix = { current: true };

/**
 * Botão de localização (como nos GPS de carro):
 * 1.º toque liga o GPS e segue a posição (norte para cima); a seguir, se o mapa não estiver a seguir,
 * centra e volta a seguir; se já estiver a seguir, passa ao modo carro (rumo para cima, inclinado);
 * no modo carro, volta a seguir com o norte para cima.
 */
export function locateMe() {
  const { status, fix, start, follow, drive, setFollow, setDrive, retryNow } = useGpsStore.getState();
  const map = useMapStore.getState().map;
  if (status === 'off') {
    firstFix.current = true;
    start();
    return;
  }
  // vigilância terminada (permissão/serviço): o toque do utilizador é a ação explícita para tentar de novo
  if (GPS_STOPPED.includes(status)) {
    firstFix.current = true;
    retryNow();
    return;
  }
  if (follow && !drive) {
    setDrive(true);
    return;
  }
  if (drive) {
    setDrive(false); // o efeito de seguir repõe o norte e tira a inclinação
    return;
  }
  setFollow(true);
  if (fix && map) map.flyTo({ center: fix.lonLat, zoom: Math.max(map.getZoom(), LOCATE_ZOOM), duration: 800 });
  else firstFix.current = true; // ainda sem posição: centra quando chegar
}

/** Botão de localização (na barra flutuante do mapa). */
export function GpsButton({ className }: { className: string }) {
  const active = useGpsStore((s) => s.status !== 'off');
  const follow = useGpsStore((s) => s.follow);
  const drive = useGpsStore((s) => s.drive);
  const label = !active
    ? 'Mostrar a minha localização (GPS)'
    : drive
      ? 'A seguir como GPS de carro. Tocar: seguir com o norte para cima'
      : follow
        ? 'A seguir a posição. Tocar: modo carro (rumo para cima)'
        : 'Centrar e seguir a minha posição';
  return (
    <button
      onClick={locateMe}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`${className} ${active ? (follow ? 'bg-blue-600 text-white hover:bg-blue-500' : 'bg-white text-blue-600 hover:bg-slate-100') : 'text-slate-200'}`}
    >
      {drive ? <DriveIcon /> : <LocateIcon />}
      <span className="text-[9px] font-semibold leading-none">{drive ? 'Carro' : 'GPS'}</span>
    </button>
  );
}

/** Painel com dados do GPS e identificação de estrada/PK (o botão está na barra flutuante). */
export default function GpsControl() {
  const { status, fix, recent, follow, drive, updates, stop, setFollow, setDrive } = useGpsStore();
  const map = useMapStore((s) => s.map);
  const styleReady = useMapStore((s) => s.styleReady);
  const engine = usePkStore((s) => s.engine);
  const pkStatus = usePkStore((s) => s.status);
  const refresh = usePkStore((s) => s.refresh);
  const [now, setNow] = useState(Date.now());
  // no telemóvel o painel começa recolhido: aberto, tapava o centro do mapa (onde está a posição)
  const [expanded, setExpanded] = useState(() => typeof window === 'undefined' || window.innerWidth >= 640);
  const active = status !== 'off';

  // relógio para a idade da posição
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);

  useEffect(() => {
    if (active && !engine && pkStatus === 'idle') void refresh();
  }, [active, engine, pkStatus, refresh]);

  const stale = fix ? isStale(fix, now) : false;
  const course = useRef<CourseState>({ bearing: null, anchor: null });
  const lastEase = useRef<number | null>(null);
  const wasDrive = useRef(false);
  const pendingCatchUp = useRef(false);

  // rumo do modo carro: atualizado a cada posição nova
  useEffect(() => {
    if (fix) course.current = nextCourse(course.current, fix);
    else course.current = { bearing: null, anchor: null };
  }, [fix]);

  // desenhar a posição (também quando passa a antiga, sem posição nova)
  useEffect(() => {
    if (map && styleReady) setGpsData(map, fix, stale);
  }, [map, styleReady, fix, stale]);

  // seguir a posição
  useEffect(() => {
    if (!map || !styleReady) return;
    const entering = drive && !wasDrive.current;
    const leaving = !drive && wasDrive.current;
    wasDrive.current = drive;
    if (leaving) {
      // saída do modo carro: norte para cima, sem inclinação (no mesmo movimento que o seguimento,
      // para a posição seguinte não o interromper a meio)
      map.easeTo({ bearing: 0, pitch: 0, ...(follow && fix ? { center: fix.lonLat } : {}), duration: 800 });
      firstFix.current = false;
      return;
    }
    if (!fix) {
      firstFix.current = true;
      lastEase.current = null;
      return;
    }
    if (!follow) return;
    if (drive) {
      const h = map.getContainer().clientHeight;
      const at = fix.receivedAt;
      map.easeTo({
        center: fix.lonLat,
        bearing: course.current.bearing ?? map.getBearing(),
        pitch: DRIVE_PITCH,
        offset: [0, Math.round(h * DRIVE_OFFSET)],
        ...(entering || firstFix.current ? { zoom: Math.max(map.getZoom(), DRIVE_ZOOM) } : {}),
        // movimento contínuo entre posições (sem acelerar/travar a cada uma)
        ...(entering ? { duration: 800 } : { duration: easeDuration(lastEase.current, at), easing: (t: number) => t }),
      });
      lastEase.current = at;
    } else if (firstFix.current) map.flyTo({ center: fix.lonLat, zoom: Math.max(map.getZoom(), LOCATE_ZOOM), duration: 1000 });
    else if (!map.isEasing()) map.easeTo({ center: fix.lonLat, duration: 600 });
    else if (!pendingCatchUp.current) {
      // a meio de uma animação (aproximar, sair do modo carro): no fim, ir para a última posição
      pendingCatchUp.current = true;
      map.once('moveend', () => {
        pendingCatchUp.current = false;
        const s = useGpsStore.getState();
        if (s.follow && !s.drive && s.fix) map.easeTo({ center: s.fix.lonLat, duration: 400 });
      });
    }
    firstFix.current = false;
  }, [map, styleReady, fix, follow, drive]);

  // arrastar o mapa desliga o seguimento (navegação independente); inclinar à mão sai do modo carro
  // (rodar não: o gesto de aproximar com dois dedos também roda um pouco)
  useEffect(() => {
    if (!map) return;
    const off = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent && useGpsStore.getState().follow && useGpsStore.getState().status !== 'off') setFollow(false);
    };
    const offDrive = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent && useGpsStore.getState().drive) setDrive(false);
    };
    map.on('dragstart', off);
    map.on('pitchstart', offDrive);
    return () => {
      map.off('dragstart', off);
      map.off('pitchstart', offDrive);
    };
  }, [map, setFollow, setDrive]);

  // ao voltar à aplicação, o mapa pode ficar sem redesenhar até se tocar nele: forçar e repor a posição
  useEffect(() => {
    if (!map) return;
    const redraw = () => {
      if (document.visibilityState !== 'visible') return;
      map.resize();
      const s = useGpsStore.getState();
      if (s.fix) setGpsData(map, s.fix, isStale(s.fix));
      map.triggerRepaint();
    };
    document.addEventListener('visibilitychange', redraw);
    window.addEventListener('pageshow', redraw);
    map.on('webglcontextrestored', redraw);
    return () => {
      document.removeEventListener('visibilitychange', redraw);
      window.removeEventListener('pageshow', redraw);
      map.off('webglcontextrestored', redraw);
    };
  }, [map]);

  // modo carro: manter o ecrã ligado (se o navegador deixar)
  useEffect(() => {
    if (!drive) return;
    type Lock = { release(): Promise<void> };
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<Lock> } }).wakeLock;
    if (!wl) return;
    let lock: Lock | null = null;
    let done = false;
    const get = () => {
      if (done || lock || document.visibilityState !== 'visible') return;
      wl.request('screen').then(
        (l) => (done ? void l.release().catch(() => undefined) : (lock = l)),
        () => undefined,
      );
    };
    const onVis = () => {
      lock = null; // o sistema liberta-o ao esconder a página
      get();
    };
    get();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release().catch(() => undefined);
    };
  }, [drive]);

  // estrada e PK em tempo real (com continuidade entre posições)
  const ident = useRoadMatch((s) => s.ident);
  const match = useRoadMatch((s) => s.match);
  useEffect(() => useRoadMatch.getState().update(fix, engine), [fix, engine]);
  const q = useMemo(() => (fix ? assessGps(recent, now) : null), [fix, recent, now]);
  const quality = q?.level ?? null;
  const tm = fix ? lonLatToPtTm06(fix.lonLat) : null;
  const age = fix ? Math.max(0, Math.round((now - fix.receivedAt) / 1000)) : 0;

  return (
    <>
      {active && (
        // à esquerda da barra flutuante (que ocupa a direita); no telemóvel ocupa a largura disponível
        <div className="absolute left-2 right-[4.5rem] top-2 z-20 rounded-lg border border-slate-600 bg-slate-900/95 text-xs shadow-xl backdrop-blur sm:left-auto sm:w-80 pointer-coarse:text-sm">
          <div className="flex items-center gap-2 border-b border-slate-700 px-3 py-1.5">
            <span className={`inline-block h-2.5 w-2.5 rounded-full ${quality ? SIGNAL_COLOR[quality] : 'animate-pulse bg-slate-400'}`} />
            <span className="font-semibold text-slate-100">GPS</span>
            <span className="min-w-0 truncate text-slate-400">
              {drive ? 'Carro · ' : ''}
              {status === 'ok' && quality ? `Sinal ${quality}` : GPS_STATUS_LABEL[status]}
              {fix && ` · ± ${fmtM(fix.accuracy)} m (declarada)`}
              {q && !q.usable && ' · não adequado para medir'}
            </span>
            <button
              onClick={() => setExpanded((x) => !x)}
              className="ml-auto rounded px-1.5 text-slate-300 hover:bg-slate-700"
              aria-expanded={expanded}
              aria-label={expanded ? 'Recolher os dados do GPS' : 'Mostrar os dados do GPS'}
              title={expanded ? 'Recolher' : 'Mostrar detalhes'}
            >
              {expanded ? '▴' : '▾'}
            </button>
            <button onClick={() => stopGps(stop)} className="rounded px-1.5 text-base leading-none text-slate-400 hover:bg-slate-700 hover:text-slate-100" aria-label="Desligar GPS" title="Desligar GPS">
              ×
            </button>
          </div>
          {fix && <RoadStrip stale={stale} />}
          {(expanded || GPS_STOPPED.includes(status) || status === 'insecure' || status === 'unsupported') && (
          <div className="max-h-[50dvh] space-y-2 overflow-y-auto border-t border-slate-700 px-3 py-2">
            <GpsStoppedNotice />
            {status === 'insecure' && <p className="text-red-300">A localização só funciona em HTTPS ou localhost.</p>}
            {status === 'unsupported' && <p className="text-red-300">Este browser não suporta geolocalização.</p>}
            {fix ? (
              <>
                {q && <SignalWarning q={q} />}
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="text-slate-400">WGS84</dt>
                  <dd className="font-mono text-slate-100">
                    {fix.lonLat[1].toFixed(6)}, {fix.lonLat[0].toFixed(6)}
                  </dd>
                  <dt className="text-slate-400">DMS</dt>
                  <dd className="font-mono text-slate-100">{formatDms(fix.lonLat)}</dd>
                  <dt className="text-slate-400">PT-TM06</dt>
                  <dd className="font-mono text-slate-100">
                    {tm![0].toFixed(1)} {tm![1].toFixed(1)}
                  </dd>
                  <dt className="text-slate-400">Precisão</dt>
                  <dd className="text-slate-100" title="Estimativa do próprio aparelho, não um erro medido">
                    ± {fmtM(fix.accuracy)} m <span className="text-slate-400">(declarada pelo aparelho)</span>
                  </dd>
                  {q && (
                    <>
                      <dt className="text-slate-400">Estabilidade</dt>
                      <dd className="text-slate-100">
                        {q.samples} posições em 30 s
                        {q.intervalS !== null ? ` · uma a cada ${fmtM(q.intervalS)} s` : ''}
                        {q.samples >= 3 ? ` · precisão ± ${fmtM(q.accRange[0])}–${fmtM(q.accRange[1])} m` : ''}
                        {q.dispersion !== null ? ` · parado, oscila ≈ ${fmtM(q.dispersion)} m` : ''}
                        {q.jumps ? ` · ${q.jumps} salto(s)` : ''}
                      </dd>
                    </>
                  )}
                  <dt className="text-slate-400">Velocidade</dt>
                  <dd className="text-slate-100">
                    {fix.speed !== null ? `${(fix.speed * 3.6).toFixed(1)} km/h` : 'indisponível'}
                    {fix.heading !== null && (fix.speed ?? 0) > 0.5 ? ` · rumo ${cardinal(fix.heading)} (${Math.round(fix.heading)}°)` : ''}
                  </dd>
                  {fix.altitude !== null && (
                    <>
                      <dt className="text-slate-400">Altitude</dt>
                      <dd className="text-slate-100">
                        {Math.round(fix.altitude)} m{fix.altitudeAccuracy ? ` (± ${Math.round(fix.altitudeAccuracy)} m)` : ''}
                      </dd>
                    </>
                  )}
                  <dt className="text-slate-400">Data/hora</dt>
                  <dd className="text-slate-100">
                    {new Date(fix.timestamp).toLocaleString('pt-PT')} {age > 2 ? `(há ${age} s)` : ''}
                  </dd>
                  <dt className="text-slate-400">Atualizações</dt>
                  <dd className="text-slate-100">{updates}</dd>
                </dl>
                <div className="border-t border-slate-700 pt-2">
                  {ident?.road ? (
                    <p className="mb-1 text-slate-300">
                      Estrada: <b className="text-white">{ident.road.line.props.ref}</b> ({ident.road.distance.toFixed(0)} m do eixo)
                    </p>
                  ) : (
                    engine && !match?.ambiguous && <p className="mb-1 text-slate-400">Fora das estradas conhecidas (raio {Math.round(searchRadius(fix.accuracy))} m).</p>
                  )}
                  {ident?.road && <PkBlock ident={ident} />}
                  <button
                    className="mt-2 w-full rounded border border-cyan-600 py-1 text-cyan-200 hover:bg-cyan-900/50"
                    onClick={openConfirmHere}
                  >
                    ◆ Confirmar PK nesta posição
                  </button>
                </div>
              </>
            ) : (
              (status === 'requesting' || status === 'timeout' || status === 'unavailable') && (
                <p className="text-slate-400">À espera da primeira posição…</p>
              )
            )}
            <fieldset className="space-y-1 border-t border-slate-700 pt-2 text-slate-300">
              <legend className="mb-1 text-slate-400">Mapa</legend>
              {(
                [
                  ['livre', 'Não seguir (mover o mapa à vontade)'],
                  ['seguir', 'Seguir a posição (norte para cima)'],
                  ['carro', 'Seguir como GPS de carro (rumo para cima)'],
                ] as const
              ).map(([v, text]) => (
                <label key={v} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="gps-follow"
                    className="accent-sky-500"
                    checked={v === 'carro' ? drive : v === 'seguir' ? follow && !drive : !follow}
                    onChange={() => {
                      if (v === 'carro') return setDrive(true);
                      setFollow(v === 'seguir');
                      setDrive(false);
                    }}
                  />
                  {text}
                </label>
              ))}
              <p className="text-slate-500">
                O botão GPS também alterna: seguir → carro → seguir. Arrastar o mapa deixa de seguir.
                {stale ? ' A posição está cinzenta porque não chega há mais de 15 s.' : ''}
              </p>
            </fieldset>
          </div>
          )}
        </div>
      )}
    </>
  );
}
