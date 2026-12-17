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

/**
 * Estados do GPS. Distinguem-se (C-1, E1/E1b):
 * - `denied`: permissão do site efetivamente negada (Permissions API = 'denied'). Não se volta a tentar.
 * - `service-off`: erro "permissão negada" com a permissão do site concedida → o serviço de
 *   localização do aparelho (ou a permissão do navegador no sistema) está desligado. Volta a tentar
 *   sozinho, sem pedir autorização (a permissão já existe).
 * - `blocked`: erro "permissão negada" sem forma de saber a causa (Permissions API indisponível ou
 *   pedido de autorização fechado sem resposta). Não se volta a tentar sozinho: ação explícita.
 * - `unavailable`: o fornecedor de localização dá erro (POSITION_UNAVAILABLE); a vigilância continua.
 * - `timeout`: perda temporária de sinal (TIMEOUT); a vigilância continua.
 */
export type GpsStatus = 'off' | 'requesting' | 'ok' | 'denied' | 'service-off' | 'blocked' | 'unavailable' | 'timeout' | 'insecure' | 'unsupported';

export const GPS_STATUS_LABEL: Record<GpsStatus, string> = {
  off: 'Desligado',
  requesting: 'A obter posição…',
  ok: 'Ativo',
  denied: 'Permissão negada',
  'service-off': 'Localização do aparelho desligada',
  blocked: 'Localização bloqueada',
  unavailable: 'Posição indisponível',
  timeout: 'Sem sinal (tempo esgotado)',
  insecure: 'Requer HTTPS',
  unsupported: 'Não suportado',
};

/** Estados em que a vigilância do GPS terminou e só volta por nova tentativa (automática ou do utilizador). */
export const GPS_STOPPED: readonly GpsStatus[] = ['denied', 'service-off', 'blocked'];

type PermState = 'granted' | 'denied' | 'prompt' | 'unknown';

/**
 * Classifica um erro da Geolocation API. O código 1 (PERMISSION_DENIED) é ambíguo: alguns
 * navegadores devolvem-no quando o serviço de localização do aparelho está desligado, mesmo com a
 * permissão do site concedida. A Permissions API desfaz a ambiguidade quando existe.
 */
export function classifyGeoError(code: number, perm: PermState): GpsStatus {
  if (code === 1) return perm === 'denied' ? 'denied' : perm === 'granted' ? 'service-off' : 'blocked';
  return code === 3 ? 'timeout' : 'unavailable';
}

/**
 * Intervalo entre tentativas automáticas com o serviço desligado: a cada 5 s no 1.º minuto (para
 * que uma falha curta não passe o limite de lacuna só por causa da espera), depois 10, 20, 30, 30… s.
 */
export function retryDelayMs(attempt: number): number {
  const a = Math.max(0, attempt);
  return a < 12 ? 5_000 : Math.min(30_000, 10_000 * 2 ** (a - 12));
}

/** Sem posições durante este tempo com o fornecedor em erro/tempo esgotado → recriar a vigilância. */
export const WATCHDOG_MS = 30_000;

/**
 * Ao voltar à aplicação (ecrã desbloqueado, regresso de outra aplicação), se a última posição tem
 * mais do que isto, recria-se a vigilância: alguns telemóveis deixam de entregar posições a uma
 * vigilância que ficou em segundo plano, sem dar erro (a posição ficava parada até novo toque).
 */
export const RESUME_STALE_MS = 10_000;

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
  /** Modo carro: seguir com o rumo para cima e o mapa inclinado (implica `follow`). */
  drive: boolean;
  /** Número de posições recebidas nesta sessão. */
  updates: number;
  /** Tentativas automáticas feitas desde que o serviço ficou indisponível. */
  retries: number;
  /** Hora prevista da próxima tentativa automática (ms), ou null se não houver. */
  nextRetryAt: number | null;
  start: () => void;
  stop: () => void;
  /** Ação explícita do utilizador: voltar a tentar já (pode mostrar o pedido de autorização do navegador). */
  retryNow: () => void;
  /** Desligar o seguimento desliga também o modo carro. */
  setFollow: (f: boolean) => void;
  /** Ligar o modo carro liga o seguimento; desligá-lo mantém o seguimento (norte para cima). */
  setDrive: (d: boolean) => void;
}

/** Ligação ao GPS (fora do estado React). `gen` invalida as respostas de vigilâncias antigas. */
const conn = {
  watchId: null as number | null,
  gen: 0,
  retryTimer: null as ReturnType<typeof setTimeout> | null,
  watchdog: null as ReturnType<typeof setInterval> | null,
  lastEventAt: 0,
  perm: null as { onchange: unknown; state: string } | null,
  /** O GPS foi ligado (pelo utilizador ou por um percurso) e ainda não foi desligado. */
  wanted: false,
};

async function permissionState(): Promise<PermState> {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    if (!p) return 'unknown';
    // cada consulta devolve um objeto novo: largar o ouvinte do anterior (evita ouvintes acumulados)
    if (conn.perm && conn.perm !== (p as unknown)) conn.perm.onchange = null;
    conn.perm = p as unknown as { onchange: unknown; state: string };
    return p.state as PermState;
  } catch {
    return 'unknown';
  }
}

function clearTimers() {
  if (conn.retryTimer) clearTimeout(conn.retryTimer);
  conn.retryTimer = null;
  if (conn.watchdog) clearInterval(conn.watchdog);
  conn.watchdog = null;
}

function clearWatchOnly() {
  if (conn.watchId !== null) navigator.geolocation.clearWatch(conn.watchId);
  conn.watchId = null;
  conn.gen++;
}

export const useGpsStore = create<GpsState>((set, get) => {
  /** Cria a vigilância (sem repor o estado da sessão: usado no arranque e nas novas tentativas). */
  const openWatch = () => {
    clearWatchOnly();
    const gen = conn.gen;
    conn.lastEventAt = Date.now();
    conn.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (gen !== conn.gen) return; // resposta de uma vigilância já substituída
        const c = pos.coords;
        const rx = Date.now();
        conn.lastEventAt = rx;
        const sample: SignalSample = { t: pos.timestamp, rx, lon: c.longitude, lat: c.latitude, acc: c.accuracy, speed: c.speed ?? null };
        set((s) => ({
          status: 'ok',
          retries: 0,
          nextRetryAt: null,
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
        if (gen !== conn.gen) return;
        if (err.code !== 1) {
          // fornecedor em erro ou sem sinal: a vigilância continua (o vigia recria-a se ficar parada)
          set({ status: classifyGeoError(err.code, 'unknown') });
          return;
        }
        // PERMISSION_DENIED termina a vigilância: perceber porquê antes de decidir
        clearWatchOnly();
        void permissionState().then((perm) => {
          if (!conn.wanted || conn.watchId !== null) return; // desligado ou já retomado entretanto
          const status = classifyGeoError(1, perm);
          // sem vigilância não chegam posições: não mostrar a última como se fosse atual
          set({ fix: null, recent: [] });
          if (status === 'service-off') {
            const attempt = get().retries;
            const delay = retryDelayMs(attempt);
            if (conn.retryTimer) clearTimeout(conn.retryTimer);
            conn.retryTimer = setTimeout(() => {
              conn.retryTimer = null;
              if (!conn.wanted || conn.watchId !== null) return;
              set({ retries: attempt + 1, nextRetryAt: null });
              openWatch();
            }, delay);
            set({ status, nextRetryAt: Date.now() + delay });
          } else {
            // negada ou indeterminada: nunca voltar a pedir sozinho
            set({ status, nextRetryAt: null });
            if (status === 'denied' && conn.perm) {
              // se o utilizador autorizar nas definições, retomar (não é um novo pedido)
              conn.perm.onchange = () => {
                if (conn.perm?.state === 'granted' && conn.wanted && conn.watchId === null) {
                  set({ status: 'requesting', retries: 0 });
                  openWatch();
                }
              };
            }
          }
        });
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  };

  const tryAgainIfServiceOff = () => {
    const s = get().status;
    if (conn.wanted && conn.watchId === null && s === 'service-off') {
      if (conn.retryTimer) clearTimeout(conn.retryTimer);
      conn.retryTimer = null;
      set({ retries: get().retries + 1, nextRetryAt: null });
      openWatch();
    }
  };

  /** Vigilância ativa mas sem posições recentes ao regressar à aplicação → recriá-la. */
  const reopenIfStale = () => {
    if (!conn.wanted || conn.watchId === null) return;
    if (Date.now() - conn.lastEventAt >= RESUME_STALE_MS) openWatch();
  };

  if (typeof document !== 'undefined') {
    // ao voltar das definições do aparelho, tentar logo (sem esperar pelo intervalo)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      tryAgainIfServiceOff();
      reopenIfStale();
    });
  }

  return {
    status: 'off',
    fix: null,
    recent: [],
    follow: true,
    drive: false,
    updates: 0,
    retries: 0,
    nextRetryAt: null,

    start: () => {
      if (conn.watchId !== null) return;
      if (!('geolocation' in navigator)) return set({ status: 'unsupported' });
      if (typeof window !== 'undefined' && !window.isSecureContext) return set({ status: 'insecure' });
      clearTimers();
      conn.wanted = true;
      set({ status: 'requesting', follow: true, updates: 0, recent: [], retries: 0, nextRetryAt: null });
      openWatch();
      // vigia: fornecedor em erro/sem sinal sem posições durante WATCHDOG_MS → recriar a vigilância
      conn.watchdog = setInterval(() => {
        const st = get().status;
        if (conn.watchId !== null && (st === 'unavailable' || st === 'timeout') && Date.now() - conn.lastEventAt >= WATCHDOG_MS) openWatch();
      }, 5_000);
    },

    stop: () => {
      conn.wanted = false;
      clearTimers();
      clearWatchOnly();
      if (conn.perm) conn.perm.onchange = null;
      set({ status: 'off', fix: null, recent: [], retries: 0, nextRetryAt: null, drive: false });
    },

    retryNow: () => {
      if (conn.watchId !== null) return;
      if (!conn.wanted) return get().start();
      if (conn.retryTimer) clearTimeout(conn.retryTimer);
      conn.retryTimer = null;
      set({ status: 'requesting', retries: 0, nextRetryAt: null });
      openWatch();
    },

    setFollow: (follow) => set(follow ? { follow } : { follow, drive: false }),
    setDrive: (drive) => set(drive ? { drive, follow: true } : { drive }),
  };
});
