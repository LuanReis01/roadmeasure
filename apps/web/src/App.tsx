import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import MapView from './map/MapView';
import SearchBox from './features/search/SearchBox';
import LayersPanel from './features/layers/LayersPanel';
import IdentifyCard from './features/pk/IdentifyCard';
import GpsControl from './features/gps/GpsControl';
import StatusBar from './components/StatusBar';
import ErrorBoundary from './components/ErrorBoundary';
import { TOUCH } from './components/touch';
import { usePkStore } from './features/pk/pkStore';
import { useMapStore } from './store/mapStore';
import MeasureTool from './features/measure/MeasureTool';
import TrackPanel from './features/track/TrackPanel';
import MeasurePanel from './features/measure/MeasurePanel';
import PhotosPanel, { PhotoPickBanner } from './features/photos/PhotosPanel';
import ElementsPanel, { ElementPickBanner } from './features/elements/ElementsPanel';
import { useElementStore } from './features/elements/elementStore';
import { usePhotoStore } from './features/photos/photoStore';
import { useMeasureStore } from './features/measure/measureStore';
import PkRefsPanel from './features/pk/PkRefsPanel';
import MapRail from './components/MapRail';
import RegisterRefDialog from './features/pk/RegisterRefDialog';
import ConfirmPkDialog from './features/pk/ConfirmPkDialog';
import { useRefUi } from './features/pk/refUiStore';
import SyncButton from './features/sync/SyncButton';
import PwaBanner from './pwa/PwaBanner';
import ShareDialog from './pwa/ShareDialog';
import InstallDialog from './pwa/InstallDialog';
import NotificationBell, { NotificationToast } from './features/notify/NotificationBell';
import { useNotifyStore } from './features/notify/notifyStore';
import ProjectMenu from './features/sync/ProjectMenu';
import { APP_VERSION } from './features/report/ReportPanel';
import { useProdUi } from './features/producao/prodUi';
import SheetFollowCard from './features/producao/SheetFollowCard';
import { usePaintFlow } from './features/producao/paintFlow';

const PaintFlow = lazy(() => import('./features/producao/PaintScreens'));
const ProductionScreen = lazy(() => import('./features/producao/ProductionScreen'));

type Tab = 'camadas' | 'pk' | 'medicoes' | 'inventario' | 'fotos';
const TAB_LABEL: Record<Tab, string> = { camadas: 'Camadas', pk: 'PK', medicoes: 'Medições', inventario: 'Inventário', fotos: 'Fotos' };

export default function App() {
  const [panelOpen, setPanelOpen] = useState(() => window.matchMedia('(min-width: 768px)').matches);
  const [tab, setTab] = useState<Tab>('camadas');
  const [shareOpen, setShareOpen] = useState(false);
  const prodOpen = useProdUi((s) => s.open);
  const painting = usePaintFlow((s) => s.stage !== null && s.stage.at !== 'medir');
  const [installOpen, setInstallOpen] = useState(false);
  const selectedMeasure = useMeasureStore((s) => s.selectedId);
  const selectedRef = useRefUi((s) => s.selectedRefId);
  const selectedPhoto = usePhotoStore((s) => s.selectedId);
  const selectedElement = useElementStore((s) => s.selectedId);

  // E9: selecionar um elemento (no mapa) mostra o separador Inventário
  useEffect(() => {
    if (selectedElement) {
      setTab('inventario');
      if (window.matchMedia('(min-width: 768px)').matches) setPanelOpen(true);
    }
  }, [selectedElement]);

  // E7: selecionar uma fotografia (no mapa) mostra o separador Fotos
  useEffect(() => {
    if (selectedPhoto) {
      setTab('fotos');
      if (window.matchMedia('(min-width: 768px)').matches) setPanelOpen(true);
    }
  }, [selectedPhoto]);
  // no telemóvel o painel tapa o mapa: fecha-se enquanto se indica o local da fotografia
  const photoPick = usePhotoStore((s) => s.picking);
  const elementPick = useElementStore((s) => s.pick);
  const photoPicking = !!photoPick || elementPick !== null;
  const wasPicking = useRef(false);
  useEffect(() => {
    const narrow = !window.matchMedia('(min-width: 768px)').matches;
    if (photoPicking && narrow) setPanelOpen(false);
    if (!photoPicking && wasPicking.current && narrow) setPanelOpen(true);
    wasPicking.current = !!photoPicking;
  }, [photoPicking]);

  useEffect(() => {
    if (selectedRef) setTab('pk');
  }, [selectedRef]);

  // selecionar uma medição (no mapa ou ao concluir) mostra o separador Medições
  useEffect(() => {
    if (selectedMeasure) {
      setTab('medicoes');
      if (window.matchMedia('(min-width: 768px)').matches) setPanelOpen(true);
    }
  }, [selectedMeasure]);

  // projeto aberto a partir de uma notificação: mostra as medições dele
  const openedProject = useNotifyStore((s) => s.opened);
  useEffect(() => {
    if (openedProject) {
      setTab('medicoes');
      setPanelOpen(true);
    }
  }, [openedProject]);

  // Dados de PK guardados localmente + geometria oficial (identificação estrada/PK).
  // Só depois de o mapa base estar desenhado e o navegador livre: o cálculo do motor de PK
  // ocupa o processador e não deve atrasar o aparecimento do mapa (sobretudo em telemóveis).
  useEffect(() => startPkAfterFirstPaint(), []);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-slate-700 bg-slate-900 px-2 pointer-coarse:max-sm:gap-0.5 pointer-coarse:max-sm:px-1 sm:gap-3 sm:px-3">
        <button
          onClick={() => setPanelOpen((o) => !o)}
          className={`${TOUCH} shrink-0 rounded p-1.5 text-slate-300 hover:bg-slate-700`}
          aria-label={panelOpen ? 'Fechar painel' : 'Abrir painel'}
          aria-expanded={panelOpen}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 6h18M3 12h18M3 18h18" />
          </svg>
        </button>
        <div className="hidden shrink-0 items-baseline gap-2 sm:flex">
          <span className="font-semibold tracking-tight text-slate-100">RoadMeasure</span>
          <span className="hidden text-[10px] uppercase tracking-wider text-slate-500 lg:inline">v0.51.0 · inventário e produção</span>
        </div>
        <div className="flex min-w-0 flex-1 justify-center">
          <SearchBox />
        </div>
        <ProjectMenu />
        <NotificationBell />
        <SyncButton />
      </header>
      <PwaBanner />

      <div className="relative flex min-h-0 flex-1">
        {panelOpen && (
          // R1: no telemóvel o painel não chega à barra flutuante da direita (4,5 rem), que tapava o separador "Medições"
          <aside className="absolute inset-y-0 left-0 z-30 flex w-[min(18rem,calc(100%-4.5rem))] flex-col md:w-72 border-r border-slate-700 bg-slate-900 shadow-xl md:static md:z-20 md:shadow-none">
            <div className="flex shrink-0 border-b border-slate-700" role="tablist">
              {(['camadas', 'pk', 'medicoes', 'inventario', 'fotos'] as Tab[]).map((t) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={tab === t}
                  className={`flex-1 whitespace-nowrap px-0.5 py-2 pointer-coarse:min-h-11 text-[10px] font-semibold uppercase tracking-normal sm:text-xs sm:tracking-wider ${tab === t ? 'border-b-2 border-sky-500 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}
                  onClick={() => setTab(t)}
                >
                  {TAB_LABEL[t]}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <ErrorBoundary key={tab}>{tab === 'camadas' ? <LayersPanel /> : tab === 'pk' ? <PkRefsPanel /> : tab === 'fotos' ? <PhotosPanel /> : tab === 'inventario' ? <ElementsPanel /> : <MeasurePanel />}</ErrorBoundary>
            </div>
            {/* versão sempre visível (no telemóvel o cabeçalho não tem espaço): confirma se a atualização foi aplicada */}
            <div className="shrink-0 border-t border-slate-700 px-2 pb-1 pt-1.5">
              <div className="flex gap-1.5">
                <button
                  onClick={() => setInstallOpen(true)}
                  className="flex-1 rounded-lg bg-sky-700 px-2 py-1.5 text-xs font-semibold text-white hover:bg-sky-600 pointer-coarse:py-2"
                  title="Instalar o RoadMeasure no ecrã principal do telemóvel ou no computador"
                >
                  ⤓ Instalar a aplicação
                </button>
                <button
                  onClick={() => setShareOpen(true)}
                  className="flex-1 rounded-lg border border-slate-600 px-2 py-1.5 text-xs text-sky-300 hover:bg-slate-800 pointer-coarse:py-2"
                  title="Código QR e link para outra pessoa abrir a aplicação"
                >
                  Partilhar a aplicação
                </button>
              </div>
              <div className="mt-1 px-1 text-[10px] text-slate-500">RoadMeasure {APP_VERSION}</div>
            </div>
          </aside>
        )}
        <main className="relative min-w-0 flex-1">
          <MapView />
          <MeasureTool />
          <TrackPanel />
          <GpsControl />
          <IdentifyCard />
          <MapRail />
          <RegisterRefDialog />
          <ConfirmPkDialog />
          <PhotoPickBanner />
          <ElementPickBanner />
          <NotificationToast />
          {painting && (
            <ErrorBoundary full onClose={() => usePaintFlow.getState().close()}>
              <Suspense fallback={null}>
                <PaintFlow />
              </Suspense>
            </ErrorBoundary>
          )}
        </main>
      </div>

      <StatusBar />
      {prodOpen && (
        <ErrorBoundary full onClose={() => useProdUi.getState().close()}>
          <Suspense fallback={<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950 text-sm text-slate-300">A abrir…</div>}>
            <ProductionScreen />
          </Suspense>
        </ErrorBoundary>
      )}
      <SheetFollowCard />
      {shareOpen && <ShareDialog onClose={() => setShareOpen(false)} />}
      {installOpen && <InstallDialog onClose={() => setInstallOpen(false)} />}
    </div>
  );
}

/** Arranca o motor de PK quando o mapa fica desenhado pela primeira vez (ou ao fim de 8 s, sem rede). */
function startPkAfterFirstPaint(): () => void {
  let done = false;
  const start = () => {
    if (done) return;
    done = true;
    cleanup();
    const go = () => {
      const pk = usePkStore.getState();
      if (pk.status === 'idle') void pk.refresh(); // um gesto do utilizador pode já o ter pedido
    };
    if ('requestIdleCallback' in window) window.requestIdleCallback(go, { timeout: 1500 });
    else setTimeout(go, 50);
  };
  const fallback = setTimeout(start, 8000);
  const whenMap = (map: ReturnType<typeof useMapStore.getState>['map']) => {
    if (!map) return false;
    if (map.loaded()) start();
    else map.once('idle', start);
    return true;
  };
  const unsub = whenMap(useMapStore.getState().map) ? () => {} : useMapStore.subscribe((s) => void (s.map && whenMap(s.map) && unsub()));
  function cleanup() {
    clearTimeout(fallback);
    unsub();
  }
  return () => {
    done = true;
    cleanup();
  };
}
