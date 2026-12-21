/**
 * Medição entre 2 pontos com o GPS, em três passos: Iniciar → Adicionar ponto → Ponto final.
 *
 * Reaproveita o desenho existente: Iniciar abre o rascunho "2 pontos" (`startDraw`) e liga o GPS;
 * Adicionar ponto é o antigo "+ GPS" (`addVertex` com a posição e a precisão declarada); Ponto final junta a
 * posição GPS como 2.º ponto (se ainda faltar) e conclui (`finish`, ajustada à estrada ou em linha reta).
 * Tocar no mapa continua a colocar pontos, como antes. Iniciar não cria pontos.
 * Depois de Iniciar a caixa fica só com os dois botões e uma linha de estado (pedido do utilizador, 2026-12-21).
 */
import { useEffect, useState } from 'react';
import { formatLength } from '@roadmeasure/geo';
import { GPS_STOPPED, useGpsStore } from '../gps/gpsStore';
import { isStale } from '../gps/follow';
import { quantities } from './db';
import { useMeasureStore } from './measureStore';
import { ROAD_SNAP_M } from './roadMeasure';
import PaintStrip from '../producao/PaintStrip';
import { usePaintFlow } from '../producao/paintFlow';
import { RoadHint } from './RolePicker';
import { LineMark } from '../producao/ToolMarkPicker';
import { roleOf } from './lineRole';
import { roleText } from './roleText';

const btn = 'rounded-lg px-3 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:px-3.5 pointer-coarse:py-2.5 pointer-coarse:text-sm';
/** Botões principais: grandes, com ícone e texto. */
const big = 'flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:py-3.5 pointer-coarse:text-base';

const Svg = ({ d, fill }: { d: string; fill?: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const PLAY = 'M7 4.5v15l12-7.5z';
const PIN_PLUS = 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z M12 7v6 M9 10h6';
const CHECK = 'M4.5 12.5l5 5 10-11';

/** Liga o GPS (ou volta a tentar, se a vigilância tinha parado). Não centra nem cria pontos. */
function ensureGps() {
  const g = useGpsStore.getState();
  if (g.status === 'off') g.start();
  else if (GPS_STOPPED.includes(g.status)) g.retryNow();
}

/**
 * Ponto final: com 1 ponto, junta a posição GPS recente como último ponto; com os 2, só conclui.
 * Sem posição recente não faz nada (não se inventam posições).
 */
export function finalPoint() {
  const g = useGpsStore.getState();
  const s = useMeasureStore.getState();
  const n = s.draft?.kind === 'distancia' ? s.draft.coords.length : 0;
  const fresh = !!g.fix && g.status === 'ok' && !isStale(g.fix);
  if (n === 1 && fresh) s.addVertex(g.fix!.lonLat, g.fix!.accuracy);
  else if (n !== 2) return null;
  return useMeasureStore.getState().finish();
}

export function startTwoPoint() {
  ensureGps();
  useMeasureStore.getState().startDraw('distancia');
}

function RoadChoice({ disabled }: { disabled?: boolean }) {
  const followRoad = useMeasureStore((s) => s.followRoad);
  const setFollowRoad = useMeasureStore((s) => s.setFollowRoad);
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Como medir entre os 2 pontos">
      {[
        { v: true, label: 'Ajustar à estrada', title: `Segue o eixo da Rede Rodoviária Nacional (curvas, rotundas, ramos). Pontos a menos de ${ROAD_SNAP_M} m de uma estrada nacional.` },
        { v: false, label: 'Linha reta', title: 'Distância geodésica em linha reta entre os 2 pontos' },
      ].map((o) => (
        <button
          key={o.label}
          role="radio"
          aria-checked={followRoad === o.v}
          title={o.title}
          disabled={disabled}
          onClick={() => setFollowRoad(o.v)}
          className={`${btn} border ${followRoad === o.v ? 'border-rose-400 bg-rose-600/30 text-white' : 'border-slate-600 text-slate-300 hover:bg-slate-800'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function TwoPointPanel() {
  const draft = useMeasureStore((s) => s.draft);
  const twoPoint = useMeasureStore((s) => s.twoPoint);
  const routing = useMeasureStore((s) => s.routing);
  const list = useMeasureStore((s) => s.list);
  const role = useMeasureStore((s) => s.role);
  const painting = usePaintFlow((s) => s.stage?.at === 'medir');
  const { addVertex, cancel, closeTwoPoint } = useMeasureStore.getState();
  const status = useGpsStore((s) => s.status);
  const fix = useGpsStore((s) => s.fix);
  const running = draft?.kind === 'distancia' && !draft.editingId;
  const coords = draft?.coords ?? [];
  // a posição envelhece sem posições novas: relógio para reavaliar se é recente
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  const fresh = !!fix && status === 'ok' && !isStale(fix);

  const phase = running ? 'running' : twoPoint?.phase;
  if (!phase) return null;

  const close = () => {
    if (running && coords.length && !confirm('Cancelar a medição em curso? Os pontos não são guardados.')) return;
    if (running) cancel();
    else closeTwoPoint();
  };

  const saved = twoPoint?.phase === 'done' ? list.find((m) => m.id === twoPoint.savedId) : undefined;
  const n = running ? coords.length : 0;

  const gpsShort = fresh
    ? `GPS ± ${Math.round(fix!.accuracy)} m`
    : status === 'off' || status === 'requesting'
      ? 'A ligar o GPS…'
      : fix && isStale(fix)
        ? 'Sem posições recentes do GPS'
        : 'À espera do GPS…';

  // a medir: só os dois botões e uma linha de estado, para o mapa ficar livre
  if (phase === 'running')
    return (
      <div
        className="absolute bottom-2 left-2 right-[4.5rem] z-20 rounded-xl border border-rose-500/70 bg-slate-900/95 text-xs shadow-xl sm:left-1/2 sm:right-auto sm:w-[min(30rem,calc(100%-1rem))] sm:-translate-x-1/2 pointer-coarse:text-sm"
        role="region"
        aria-label="Medir entre 2 pontos"
      >
        <div className="flex items-center gap-2 px-3 pt-1.5">
          <span className="min-w-0 flex-1 truncate">
            <b className="text-rose-300">{routing ? 'A calcular…' : n < 2 ? `Ponto ${n + 1} de 2` : `2 pontos · ${formatLength(quantities({ kind: 'distancia', coords, multiplier: 1, width: null }).geo.length)}`}</b>
            <span className={fresh ? 'text-slate-400' : 'text-amber-300'}> · {gpsShort}</span>
          </span>
          <button onClick={close} disabled={routing} className="shrink-0 rounded px-2 py-0.5 text-base leading-none text-slate-400 hover:bg-slate-700 hover:text-slate-100" aria-label="Cancelar a medição" title="Cancelar a medição">
            ✕
          </button>
        </div>
        <div className="flex gap-2 px-3 py-2">
          <button
            className={`${big} bg-blue-700 text-white hover:bg-blue-600`}
            disabled={!fresh || n >= 2 || routing}
            onClick={() => fix && addVertex(fix.lonLat, fix.accuracy)}
            title={n >= 2 ? 'Já tem os 2 pontos' : fresh ? 'Registar a posição GPS atual como ponto' : 'À espera de uma posição GPS recente'}
          >
            <Svg d={PIN_PLUS} />
            Adicionar ponto
          </button>
          <button
            className={`${big} bg-rose-600 text-white hover:bg-rose-500`}
            disabled={routing || n === 0 || (n === 1 && !fresh)}
            onClick={() => void finalPoint()}
            title={n === 2 ? 'Terminar e guardar a medição' : 'Registar a posição GPS atual como último ponto e guardar'}
          >
            <Svg d={CHECK} />
            Ponto final
          </button>
        </div>
      </div>
    );

  return (
    <div
      className="absolute bottom-2 left-2 right-[4.5rem] z-20 rounded-xl border border-rose-500/70 bg-slate-900/95 text-xs shadow-xl sm:left-1/2 sm:right-auto sm:w-[min(30rem,calc(100%-1rem))] sm:-translate-x-1/2 pointer-coarse:text-sm"
      role="region"
      aria-label="Medir entre 2 pontos"
    >
      <div className="flex items-center gap-2 border-b border-slate-700 px-3 py-2">
        <span className="font-semibold text-rose-300">Medir entre 2 pontos</span>
        {running && n === 2 && (
          <span className="font-mono text-base text-white" title="Distância em linha reta entre os 2 pontos (geodésica)">
            {formatLength(quantities({ kind: 'distancia', coords: coords, multiplier: 1, width: null }).geo.length)}
          </span>
        )}
        <button onClick={close} disabled={routing} className="ml-auto rounded px-2 py-0.5 text-base leading-none text-slate-400 hover:bg-slate-700 hover:text-slate-100" aria-label={running ? 'Cancelar a medição' : 'Fechar'} title={running ? 'Cancelar a medição' : 'Fechar'}>
          ✕
        </button>
      </div>

      <PaintStrip qty={null} />
      <div className="space-y-2 px-3 py-2 text-slate-300">
        {phase !== 'done' && !painting && <LineMark disabled={routing} started={running} />}
        {phase !== 'done' && !painting && role === 'ambos' && !running && <RoadHint />}
        {phase === 'setup' && (
          <>
            <p>Toque em <b className="text-white">Iniciar</b> para ligar o GPS. Depois, no 1.º ponto, toque em <b className="text-white">Adicionar ponto</b> e, no último, em <b className="text-white">Ponto final</b>.</p>
            <RoadChoice />
          </>
        )}

        {phase === 'done' && saved && roleOf(saved) && <p className="font-semibold text-white">{roleText(quantities(saved).geo.length, roleOf(saved)!)}</p>}
        {phase === 'done' && saved && (
          <button
            className={`${btn} border border-amber-700 bg-amber-950/50 text-amber-100 hover:bg-amber-900/60`}
            onClick={() => {
              closeTwoPoint();
              usePaintFlow.getState().open('linhas', { measurementId: saved.id });
            }}
          >
            Dar uma marcação de pintura
          </button>
        )}
        {phase === 'done' && (
          <p>
            <span className="text-green-400">✓ Guardada</span>
            {saved ? (
              <>
                {' '}
                como <b className="text-white">{saved.name}</b>: <span className="font-mono text-base text-white">{formatLength(quantities(saved).geo.length)}</span>{' '}
                <span className="text-slate-400">
                  ({saved.origin === 'estrada' ? 'ajustada à estrada' : 'em linha reta'}
                  {saved.gpsAccuracy !== null ? `, GPS ± ${Math.round(saved.gpsAccuracy)} m` : ''})
                </span>
              </>
            ) : (
              ' na lista de medições.'
            )}
          </p>
        )}
      </div>

      {/* no telemóvel, um botão por linha (largos e fáceis de tocar); no computador, lado a lado */}
      <div className="flex flex-col gap-2 border-t border-slate-700 px-3 py-2 sm:flex-row">
        <button className={`${big} bg-rose-600 text-white hover:bg-rose-500`} onClick={startTwoPoint}>
          <Svg d={PLAY} fill />
          {phase === 'done' ? 'Iniciar nova medição' : 'Iniciar'}
        </button>
      </div>
    </div>
  );
}
