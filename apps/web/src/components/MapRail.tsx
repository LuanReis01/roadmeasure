/**
 * Barra flutuante na lateral direita do mapa (pensada para telemóvel e tablet):
 *  - Medir: eixo + guias em percurso e, por baixo, as formas de medir. O tipo de linha e a espessura, ou a
 *    marcação, escolhem-se a seguir, no ecrã de cada forma (ToolSetup.tsx);
 *  - GPS: mostrar/centrar a minha localização;
 *  - PK: registar a referência PK observada;
 *  - Pinturas: medições de sinalização horizontal e registo diário;
 *  - aproximar/afastar e repor o norte (só aparece com o mapa rodado ou inclinado).
 * Botões grandes (≥ 44 px) em ecrãs táteis; o menu fecha ao escolher ou ao tocar fora.
 */
import { useEffect, useRef, useState } from 'react';
import { useMapStore } from '../store/mapStore';
import { useMeasureStore } from '../features/measure/measureStore';
import { useTrackStore } from '../features/track/trackStore';
import { useRefUi } from '../features/pk/refUiStore';
import { openConfirmHere } from '../features/pk/confirmStore';
import { GpsButton } from '../features/gps/GpsControl';
import { useGpsStore } from '../features/gps/gpsStore';
import { useProdUi } from '../features/producao/prodUi';
import { usePaintFlow, type Stage } from '../features/producao/paintFlow';
import { TOOL_GROUPS, TOOL_INFO } from '../features/producao/tools';

const BTN =
  'flex h-11 w-11 flex-col items-center justify-center gap-0.5 rounded-lg transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:h-12 pointer-coarse:w-12';
const ZOOM_BTN = `${BTN} text-slate-200`;
const GROUP = 'flex flex-col gap-1 rounded-xl border border-slate-600 bg-slate-900/90 p-1 shadow-lg backdrop-blur';

function Icon({ d, w = 2, size = 20 }: { d: string; w?: number; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const RULER = 'M3 17 L17 3 L21 7 L7 21 Z M7 13 l2 2 M10 10 l2 2 M13 7 l2 2';
export default function MapRail() {
  const map = useMapStore((s) => s.map);
  const drawing = useMeasureStore((s) => s.draft !== null);
  const trackBusy = useTrackStore((s) => !!s.session || s.reviewing);
  const confirming = usePaintFlow((s) => s.stage?.at === 'confirmar' || s.stage?.at === 'estrada-resumo');
  const refOpen = useRefUi((s) => s.open);
  const menuOpen = usePaintFlow((s) => s.menu);
  const { setMenu } = usePaintFlow.getState();
  const [rotated, setRotated] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  const busy = drawing || trackBusy || confirming;
  const menu = menuOpen && !busy;

  // fechar o menu ao tocar fora
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => root.current && !root.current.contains(e.target as Node) && setMenu(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu, setMenu]);

  // botão "repor norte" só quando o mapa está rodado ou inclinado
  useEffect(() => {
    if (!map) return;
    const upd = () => setRotated(Math.abs(map.getBearing()) > 0.5 || map.getPitch() > 0.5);
    upd();
    map.on('rotate', upd);
    map.on('pitch', upd);
    return () => {
      map.off('rotate', upd);
      map.off('pitch', upd);
    };
  }, [map]);

  useEffect(() => {
    if (busy) setMenu(false);
  }, [busy, setMenu]);

  const open = (stage: Stage) => {
    setMenu(false);
    useMapStore.getState().setPicked(null);
    useMeasureStore.getState().closeTwoPoint();
    usePaintFlow.getState().go(stage);
  };

  return (
    <div ref={root} className="absolute right-2 top-2 z-30 flex flex-col items-end gap-2 [@media(max-height:430px)]:flex-row-reverse [@media(max-height:430px)]:items-start">
      <div className={GROUP}>
        <button
          className={`${BTN} ${menu ? 'bg-rose-600 text-white hover:bg-rose-500' : busy ? 'text-rose-300' : 'text-slate-200'}`}
          onClick={() => setMenu(!menu)}
          disabled={busy}
          aria-expanded={menu}
          aria-haspopup="menu"
          aria-label="Ferramentas de medição"
          title={busy ? 'Termine a medição ou o percurso em curso' : 'Ferramentas de medição'}
        >
          <Icon d={RULER} />
          <span className="text-[9px] font-semibold leading-none">Medir</span>
        </button>
        <GpsButton className={BTN} />
        <button
          className={`${BTN} text-cyan-300`}
          onClick={openConfirmHere}
          disabled={refOpen}
          aria-label="Confirmar PK no local"
          title="Confirmar o PK lido num marco (ou na app IPKm) na posição atual"
        >
          <span className="text-lg leading-none" aria-hidden>
            ◆
          </span>
          <span className="text-[9px] font-semibold leading-none">PK</span>
        </button>
        <button className={`${BTN} text-amber-200`} onClick={() => useProdUi.getState().show()} aria-label="Pinturas: medições e registo diário" title="Pinturas: medições e registo diário">
          <Icon d="M6 3h9l4 4v14H6z M9 11h7 M9 15h7 M9 7h3" />
          <span className="text-[9px] font-semibold leading-none">Pinturas</span>
        </button>
      </div>

      <div className={GROUP}>
        <button className={ZOOM_BTN} onClick={() => map?.zoomIn()} aria-label="Aproximar" title="Aproximar">
          <Icon d="M12 5v14M5 12h14" />
        </button>
        <button className={ZOOM_BTN} onClick={() => map?.zoomOut()} aria-label="Afastar" title="Afastar">
          <Icon d="M5 12h14" />
        </button>
        {rotated && (
          <button className={ZOOM_BTN} onClick={() => {
              // no modo carro, repor o norte é sair dele (continua a seguir, norte para cima)
              if (useGpsStore.getState().drive) useGpsStore.getState().setDrive(false);
              map?.resetNorthPitch();
            }} aria-label="Repor o norte" title="Repor o norte (e tirar a inclinação)">
            <Icon d="M12 3 L16 13 L12 11 L8 13 Z M12 21v-6" />
            <span className="text-[9px] font-semibold leading-none">N</span>
          </button>
        )}
      </div>

      {menu && (
        <div
          role="menu"
          aria-label="Ferramentas de medição"
          className="absolute right-full top-0 mr-2 max-h-[calc(100dvh-7rem)] w-72 max-w-[calc(100vw-5.5rem)] space-y-2.5 overflow-y-auto overscroll-contain rounded-xl border border-slate-600 bg-slate-900/97 p-2 shadow-2xl backdrop-blur"
        >
          <button role="menuitem" className="w-full rounded-lg bg-amber-700 px-3 py-2.5 text-left text-white hover:bg-amber-600" onClick={() => open({ at: 'estrada' })}>
            <span className="block text-sm font-semibold">Eixo + guias em percurso</span>
            <span className="block text-xs">No carro: muda o tipo do eixo pelo caminho</span>
          </button>
          {TOOL_GROUPS.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              <p className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.title}</p>
              <div className="grid grid-cols-2 gap-1.5">
                {g.tools.map((t) => {
                  const { label, hint, icon, iconW } = TOOL_INFO[t];
                  return (
                    <button key={t} role="menuitem" onClick={() => open({ at: 'ferramenta', tool: t })} className={`flex min-h-14 items-center gap-2 rounded-lg border border-slate-600 px-2 py-1.5 text-left hover:bg-slate-800 ${t === 'barras' ? 'col-span-2' : ''}`}>
                      <span className="shrink-0 text-amber-300"><Icon d={icon} w={iconW} size={20} /></span>
                      <span className="min-w-0">
                        <span className="block text-[13px] font-semibold leading-tight text-slate-100">{label}</span>
                        <span className="block text-[11px] leading-tight text-slate-400">{hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <button role="menuitem" className="min-h-11 w-full rounded-lg px-2 py-1.5 text-left text-xs text-slate-300 hover:bg-slate-800" onClick={() => open({ at: 'escolher', category: null })}>
            Já tem a medida? <span className="text-sky-300 underline">Escrever sem usar o mapa</span>
          </button>
        </div>
      )}
    </div>
  );
}
