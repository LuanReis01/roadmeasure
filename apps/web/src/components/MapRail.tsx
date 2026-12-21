/**
 * Barra flutuante na lateral direita do mapa (pensada para telemóvel e tablet):
 *  - Medir: primeiro a sinalização horizontal (por categoria, com cálculo da área pintada), depois
 *    as ferramentas só de medida (linha, 2 pontos, área, rotunda e meia rotunda na
 *    ortofoto, contar, percurso GPS);
 *  - GPS: mostrar/centrar a minha localização;
 *  - PK: registar a referência PK observada;
 *  - Pinturas: medições de sinalização horizontal e registo diário;
 *  - aproximar/afastar e repor o norte (só aparece com o mapa rodado ou inclinado).
 * Botões grandes (≥ 44 px) em ecrãs táteis; o menu fecha ao escolher ou ao tocar fora.
 */
import { useEffect, useRef, useState } from 'react';
import { TRACK_MODE_LABEL, type MeasureKind, type TrackMode } from '@roadmeasure/geo';
import { useMapStore } from '../store/mapStore';
import { useMeasureStore } from '../features/measure/measureStore';
import { useTrackStore } from '../features/track/trackStore';
import { useRefUi } from '../features/pk/refUiStore';
import { openConfirmHere } from '../features/pk/confirmStore';
import { GpsButton } from '../features/gps/GpsControl';
import { useGpsStore } from '../features/gps/gpsStore';
import { useProdUi } from '../features/producao/prodUi';
import { usePaintFlow } from '../features/producao/paintFlow';
import { CATEGORIES, type Category } from '../features/producao/model';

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
const TRACK_ICON = 'M5 19c3-6 4 2 7-4s5 0 7-10 M5 19h.01';

interface ToolRow {
  key: string;
  label: string;
  hint: string;
  icon: string;
  iconW?: number;
  color: string;
  run: () => void;
}

export default function MapRail() {
  const map = useMapStore((s) => s.map);
  const drawing = useMeasureStore((s) => s.draft !== null);
  const followRoad = useMeasureStore((s) => s.followRoad);
  const trackBusy = useTrackStore((s) => !!s.session || s.reviewing);
  const confirming = usePaintFlow((s) => s.stage?.at === 'confirmar' || s.stage?.at === 'estrada-resumo');
  const refOpen = useRefUi((s) => s.open);
  const [menu, setMenu] = useState(false);
  const [rotated, setRotated] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // fechar o menu ao tocar fora
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => root.current && !root.current.contains(e.target as Node) && setMenu(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);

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

  const busy = drawing || trackBusy || confirming;
  useEffect(() => {
    if (busy) setMenu(false);
  }, [busy]);

  const draw = (kind: MeasureKind) => () => {
    setMenu(false);
    usePaintFlow.getState().close();
    useMapStore.getState().setPicked(null);
    useMeasureStore.getState().startDraw(kind);
  };
  const track = (m: TrackMode) => () => {
    setMenu(false);
    usePaintFlow.getState().close();
    useMapStore.getState().setPicked(null);
    useMeasureStore.getState().closeTwoPoint();
    void useTrackStore.getState().start(m);
  };

  const tools: ToolRow[] = [
    { key: 'linha', label: 'Linha', hint: 'Comprimento por vários pontos', icon: 'M4 18 L10 8 L15 14 L20 5', color: 'text-rose-300', run: draw('linha') },
    { key: 'distancia', label: '2 pontos', hint: followRoad ? 'Do ponto 1 ao ponto 2, ajustado à estrada' : 'Do ponto 1 ao ponto 2, em linha reta', icon: 'M5 19 C9 19 9 5 19 5 M5 19h.01 M19 5h.01', iconW: 2.5, color: 'text-rose-300', run: () => {
      // medição entre 2 pontos: abre o painel com Iniciar (não começa a desenhar logo)
      setMenu(false);
      usePaintFlow.getState().close();
      useMapStore.getState().setPicked(null);
      useMeasureStore.getState().openTwoPoint();
    } },
    { key: 'area', label: 'Área', hint: 'Polígono: área e perímetro', icon: 'M5 7 L17 4 L20 16 L8 20 Z', color: 'text-rose-300', run: draw('area') },
    { key: 'rotunda', label: 'Rotunda', hint: 'Perímetro, marcando o contorno na ortofoto', icon: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16 M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6', color: 'text-pink-300', run: draw('rotunda') },
    { key: 'meia-rotunda', label: 'Meia rotunda', hint: 'Comprimento do arco, na ortofoto', icon: 'M4 18a8 8 0 0 1 16 0 M4 18h.01 M20 18h.01', iconW: 2.5, color: 'text-pink-300', run: draw('meia-rotunda') },
    { key: 'pontos', label: 'Contar', hint: 'Contar elementos (pontos)', icon: 'M6 6h.01M18 8h.01M9 17h.01M16 18h.01', iconW: 4, color: 'text-rose-300', run: draw('pontos') },
    ...(['pe', 'carro'] as TrackMode[]).map((m) => ({
      key: `track-${m}`,
      label: `Percurso ${TRACK_MODE_LABEL[m].toLowerCase()}`,
      hint: 'Grava a trajetória GPS e mede a distância',
      icon: TRACK_ICON,
      color: 'text-orange-300',
      run: track(m),
    })),
  ];

  return (
    <div ref={root} className="absolute right-2 top-2 z-30 flex flex-col items-end gap-2 [@media(max-height:430px)]:flex-row-reverse [@media(max-height:430px)]:items-start">
      <div className={GROUP}>
        <button
          className={`${BTN} ${menu ? 'bg-rose-600 text-white hover:bg-rose-500' : busy ? 'text-rose-300' : 'text-slate-200'}`}
          onClick={() => setMenu((o) => !o)}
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
          className="absolute right-full top-0 mr-2 max-h-[calc(100dvh-7rem)] w-72 max-w-[calc(100vw-5.5rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-600 bg-slate-900/97 shadow-2xl backdrop-blur"
        >
          <div className="border-b border-slate-700 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Sinalização horizontal</div>
          <div className="grid grid-cols-2 gap-1.5 border-b border-slate-700 p-2">
            <button
              role="menuitem"
              className="col-span-2 min-h-11 rounded-lg bg-amber-700 px-2 py-2 text-left text-white hover:bg-amber-600"
              onClick={() => {
                setMenu(false);
                useMapStore.getState().setPicked(null);
                useMeasureStore.getState().closeTwoPoint();
                usePaintFlow.getState().go({ at: 'estrada' });
              }}
            >
              <span className="block text-sm font-semibold">Eixo + guias em percurso</span>
              <span className="block text-xs">No carro: muda o tipo do eixo pelo caminho</span>
            </button>
            {(Object.keys(CATEGORIES) as Category[]).map((c) => (
              <button
                key={c}
                role="menuitem"
                className="min-h-11 rounded-lg border border-amber-700/70 bg-amber-950/40 px-2 py-1.5 text-left text-xs font-semibold leading-tight text-amber-100 hover:bg-amber-900/60 pointer-coarse:text-sm"
                onClick={() => {
                  setMenu(false);
                  useMapStore.getState().setPicked(null);
                  useMeasureStore.getState().closeTwoPoint();
                  usePaintFlow.getState().open(c);
                }}
              >
                {CATEGORIES[c]}
              </button>
            ))}
          </div>
          <div className="border-b border-slate-700 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Ferramentas no mapa</div>
          {tools.map((t) => (
            <button
              key={t.key}
              role="menuitem"
              onClick={t.run}
              className="flex w-full items-center gap-3 border-b border-slate-800 px-3 py-2.5 text-left last:border-b-0 hover:bg-slate-800 pointer-coarse:py-3"
            >
              <span className={`shrink-0 ${t.color}`}>
                <Icon d={t.icon} w={t.iconW} size={22} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-slate-100">{t.label}</span>
                <span className="block text-xs text-slate-400">{t.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
