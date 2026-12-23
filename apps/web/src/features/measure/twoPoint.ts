/** Iniciar a medição entre 2 pontos com o GPS (o painel está em TwoPointPanel.tsx). */
import { GPS_STOPPED, useGpsStore } from '../gps/gpsStore';
import { useMeasureStore } from './measureStore';

/** Liga o GPS (ou volta a tentar, se a vigilância tinha parado). Não centra nem cria pontos. */
function ensureGps() {
  const g = useGpsStore.getState();
  if (g.status === 'off') g.start();
  else if (GPS_STOPPED.includes(g.status)) g.retryNow();
}

export function startTwoPoint() {
  ensureGps();
  useMeasureStore.getState().startDraw('distancia');
}
