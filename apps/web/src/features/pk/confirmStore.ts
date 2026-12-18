/** "Confirmar PK no local": posição fixada no momento em que se abre a janela. */
import { create } from 'zustand';
import type { KmDirection, LonLat } from '@roadmeasure/geo';
import { useGpsStore } from '../gps/gpsStore';
import { isStale } from '../gps/follow';
import { usableHeading, useRoadMatch } from '../gps/roadMatchStore';
import { RAMP_KEY } from './pkEngine';
import { useRefUi } from './refUiStore';

export interface ConfirmPoint {
  lonLat: LonLat;
  accuracy: number;
  heading: number | null;
  speed: number | null;
  direction: KmDirection | null;
  at: string;
  /** Estrada associada pelo GPS ('' se houver dúvida). */
  road: string;
  /** Estradas próximas, para escolher. */
  options: string[];
}

export const useConfirm = create<{ point: ConfirmPoint | null; close(): void }>((set) => ({ point: null, close: () => set({ point: null }) }));

function capture(): ConfirmPoint | null {
  const { fix } = useGpsStore.getState();
  if (!fix || isStale(fix)) return null;
  const { match, direction } = useRoadMatch.getState();
  // num ramo não há quilometragem própria nos dados: não se sugere a estrada principal
  const name = (k: string) => (k === RAMP_KEY ? '' : k);
  return {
    lonLat: fix.lonLat,
    accuracy: fix.accuracy,
    heading: usableHeading(fix),
    speed: fix.speed,
    direction,
    at: new Date(fix.timestamp).toISOString(),
    road: name(match?.key ?? ''),
    options: [...new Set((match?.options ?? []).map((o) => name(o.key)).filter(Boolean))].slice(0, 4),
  };
}

/** Abre a confirmação na posição GPS atual; sem posição recente, abre o registo completo (que liga o GPS). */
export function openConfirmHere() {
  const point = capture();
  if (point) useConfirm.setState({ point });
  else useRefUi.getState().openRegister();
}

/** Volta a fixar a posição com o GPS de agora. Devolve falso se não houver posição recente. */
export function recapture(): boolean {
  const point = capture();
  if (point) useConfirm.setState({ point });
  return !!point;
}
