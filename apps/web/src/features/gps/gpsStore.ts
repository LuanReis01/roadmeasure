/**
 * Localização GPS em tempo real (W3C Geolocation API: GNSS no telemóvel/tablet; Wi-Fi/IP em
 * computadores sem GPS). Requer contexto seguro (HTTPS ou localhost).
 */
import { create } from 'zustand';
import { SIGNAL_WINDOW_MS, assessSignal, type SignalSample } from '@roadmeasure/geo';

export interface GpsFix {
  lonLat: [number, number];
  /**
   * Raio de precisão horizontal DECLARADO pelo dispositivo (m). É uma estimativa do aparelho
   * (a especificação fala em 95 %, mas muitos telemóveis usam ~68 %), não um erro medido.
   */
  accuracy: number;
  /** m/s, ou null se o dispositivo não fornecer. */
  speed: number | null;
  /** Rumo (graus) do deslocamento, ou null. */
  heading: number | null;
  altitude: number | null;
  altitudeAccuracy: number | null;
  timestamp: number;
  /** Hora a que a aplicação recebeu a posição (para detetar posições antigas). */
  receivedAt: number;
}

export type GpsStatus = 'off' | 'requesting' | 'ok' | 'denied' | 'unavailable' | 'timeout' | 'insecure' | 'unsupported';

export const GPS_STATUS_LABEL: Record<GpsStatus, string> = {
  off: 'Desligado',
  requesting: 'A obter posição…',
  ok: 'Ativo',
  denied: 'Permissão negada',
  unavailable: 'Posição indisponível',
  timeout: 'Sem sinal (tempo esgotado)',
  insecure: 'Requer HTTPS',
  unsupported: 'Não suportado',
};

export type SignalQuality = 'bom' | 'razoável' | 'fraco' | 'mau' | 'desatualizado';

/**
 * Classificação do sinal pela precisão declarada e pela idade da última posição (contada a partir
 * da receção, para não depender de o relógio do aparelho coincidir com o do GPS).
 */
export function signalQuality(fix: GpsFix, now = Date.now()): SignalQuality {
  if (now - (fix.receivedAt ?? fix.timestamp) > 15000) return 'desatualizado';
  if (fix.accuracy <= 5) return 'bom';
  if (fix.accuracy <= 15) return 'razoável';
  if (fix.accuracy <= 50) return 'fraco';
  return 'mau';
}

/** Avaliação do sinal pelas posições recentes (estabilidade, frequência, saltos), ver geo/signal.ts. */
export function assessGps(recent: SignalSample[], now = Date.now()) {
  return assessSignal(recent, now);
}

/** Posições guardadas para avaliar o sinal (o dobro da janela, para os intervalos). */
const RECENT_MS = 2 * SIGNAL_WINDOW_MS;
const RECENT_MAX = 120;

interface GpsState {
  status: GpsStatus;
  fix: GpsFix | null;
  /** Posições recentes (para a avaliação do sinal). */
  recent: SignalSample[];
  follow: boolean;
  /** Número de posições recebidas nesta sessão. */
  updates: number;
  start: () => void;
  stop: () => void;
  setFollow: (f: boolean) => void;
}

let watchId: number | null = null;

export const useGpsStore = create<GpsState>((set, get) => ({
  status: 'off',
  fix: null,
  recent: [],
  follow: true,
  updates: 0,

  start: () => {
    if (watchId !== null) return;
    if (!('geolocation' in navigator)) return set({ status: 'unsupported' });
    if (!window.isSecureContext) return set({ status: 'insecure' });
    set({ status: 'requesting', follow: true, updates: 0, recent: [] });
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const c = pos.coords;
        const rx = Date.now();
        const sample: SignalSample = { t: pos.timestamp, rx, lon: c.longitude, lat: c.latitude, acc: c.accuracy, speed: c.speed ?? null };
        set((s) => ({
          status: 'ok',
          updates: s.updates + 1,
          recent: [...s.recent.filter((r) => r.rx >= rx - RECENT_MS).slice(-(RECENT_MAX - 1)), sample],
          fix: {
            lonLat: [c.longitude, c.latitude],
            accuracy: c.accuracy,
            speed: c.speed ?? null,
            heading: c.heading !== null && Number.isFinite(c.heading) ? c.heading : null,
            altitude: c.altitude ?? null,
            altitudeAccuracy: c.altitudeAccuracy ?? null,
            timestamp: pos.timestamp,
            receivedAt: rx,
          },
        }));
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          get().stop();
          set({ status: 'denied' });
        } else set({ status: err.code === err.TIMEOUT ? 'timeout' : 'unavailable' }); // continua a tentar
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  },

  stop: () => {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    set({ status: 'off', fix: null, recent: [] });
  },

  setFollow: (follow) => set({ follow }),
}));
