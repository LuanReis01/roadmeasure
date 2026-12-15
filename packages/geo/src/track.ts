/**
 * Percurso GPS: filtragem das posições recebidas e construção da trajetória medida.
 *
 * Regras (cada posição recebida é aceite ou rejeitada com um motivo; nada é apagado):
 * - invalido: coordenadas, hora ou precisão inválidas (NaN, fora de gama, 0,0 exato);
 * - impreciso: precisão pior do que `maxAccuracy`;
 * - desatualizado: a posição chegou mais de `maxAge` s depois da sua hora (ex.: posição antiga
 *   entregue pelo sistema ao voltar do segundo plano). Compara-se o atraso com o menor atraso já
 *   visto no percurso, para não depender de o relógio do aparelho estar certo. Só se aplica a
 *   posições com hora de receção (`rx`) e a percursos com `maxAge` (os antigos não mudam);
 * - duplicado: mesma hora ou mesmas coordenadas da última posição aceite;
 * - intervalo: menos de `minInterval` desde a última posição aceite;
 * - parado: o dispositivo indica velocidade ~0 e o deslocamento está dentro da precisão
 *   (evita somar o "ruído" do GPS quando se está parado);
 * - proximo: deslocamento menor do que max(`minDistance`, metade da precisão);
 * - salto: velocidade implícita acima de `maxSpeed`. Se `confirmJump` posições seguidas forem
 *   coerentes entre si, considera-se uma deslocação real: são aceites e o segmento até elas
 *   fica marcado como lacuna (não contabilizado por omissão).
 * - perda de sinal: mais de `gapTime` sem posições aceites → o segmento seguinte é uma lacuna.
 * - retoma: a 1.ª posição depois de a aplicação voltar do segundo plano (`resumed`) abre sempre
 *   uma lacuna — não se sabe por onde se andou entretanto.
 * Pausas: o segmento entre o fim de uma parte e o início da seguinte nunca é contabilizado.
 *
 * Distância = soma geodésica dos segmentos válidos (ver `measure('percurso', …)`).
 */
import type { LonLat } from './crs';
import { geodesicDistance } from './geodesic';

export type TrackMode = 'pe' | 'carro';

export interface TrackFilterOptions {
  /** Precisão máxima aceite (m). */
  maxAccuracy: number;
  /** Deslocamento mínimo entre pontos aceites (m). */
  minDistance: number;
  /** Intervalo mínimo entre pontos aceites (s). */
  minInterval: number;
  /** Velocidade máxima plausível (m/s). */
  maxSpeed: number;
  /** Tempo sem posições aceites a partir do qual há perda de sinal (s). */
  gapTime: number;
  /** Nº de posições coerentes seguidas para aceitar uma deslocação após um salto. */
  confirmJump: number;
  /** Atraso máximo (s) entre a hora da posição e a receção; ausente = não verificar (percursos antigos). */
  maxAge?: number;
}

/** Valores por omissão (propostos; a ajustar com o teste de campo). */
export const TRACK_PRESETS: Record<TrackMode, TrackFilterOptions> = {
  pe: { maxAccuracy: 15, minDistance: 2, minInterval: 1, maxSpeed: 4, gapTime: 30, confirmJump: 3, maxAge: 10 },
  carro: { maxAccuracy: 25, minDistance: 5, minInterval: 1, maxSpeed: 55, gapTime: 15, confirmJump: 3, maxAge: 10 },
};

/** Coordenadas, hora e precisão utilizáveis (0,0 exato = valor por omissão de um recetor sem posição). */
export function isValidFix(f: Pick<RawFix, 't' | 'lon' | 'lat' | 'acc'>): boolean {
  return (
    Number.isFinite(f.t) &&
    Number.isFinite(f.lon) &&
    Number.isFinite(f.lat) &&
    Math.abs(f.lat) <= 90 &&
    Math.abs(f.lon) <= 180 &&
    !(f.lon === 0 && f.lat === 0) &&
    Number.isFinite(f.acc) &&
    f.acc >= 0
  );
}

export const TRACK_MODE_LABEL: Record<TrackMode, string> = { pe: 'A pé', carro: 'De carro' };

export interface RawFix {
  /** Hora da posição (ms desde 1970). */
  t: number;
  lon: number;
  lat: number;
  /** Precisão horizontal (m). */
  acc: number;
  speed: number | null;
  heading: number | null;
  alt: number | null;
  /** Precisão da altitude (m), se o dispositivo a fornecer. */
  altAcc?: number | null;
  /** Hora a que a aplicação recebeu a posição (ms desde 1970). Ausente em percursos antigos. */
  rx?: number;
  /** 1.ª posição depois de a aplicação voltar do segundo plano (abre uma lacuna). */
  resumed?: boolean;
}

export type RejectReason = 'invalido' | 'impreciso' | 'desatualizado' | 'duplicado' | 'intervalo' | 'parado' | 'proximo' | 'salto';

export const REJECT_LABEL: Record<RejectReason, string> = {
  invalido: 'posição inválida',
  impreciso: 'precisão insuficiente',
  desatualizado: 'posição antiga (chegou atrasada)',
  duplicado: 'duplicado',
  intervalo: 'intervalo demasiado curto',
  parado: 'parado (ruído do GPS)',
  proximo: 'demasiado próximo do anterior',
  salto: 'salto improvável',
};

export interface FilterDecision {
  status: 'ok' | 'rejeitado';
  reason: RejectReason | null;
  /** O segmento desde o ponto aceite anterior é uma lacuna (perda de sinal ou salto confirmado). */
  gap: boolean;
}

const ok = (gap = false): FilterDecision => ({ status: 'ok', reason: null, gap });
const no = (reason: RejectReason): FilterDecision => ({ status: 'rejeitado', reason, gap: false });

/**
 * Filtro incremental (usado durante a gravação e para recalcular um percurso).
 * `push` devolve a decisão para a nova posição e, quando um salto é confirmado, as decisões
 * revistas de posições anteriores (pelo índice com que foram acrescentadas).
 */
export class TrackFilter {
  private last: { i: number; f: RawFix } | null = null;
  private pending: { i: number; f: RawFix }[] = [];
  private n = 0;
  /** Nº de posições já recebidas. */
  get count() {
    return this.n;
  }
  private newPart = false;

  constructor(readonly opts: TrackFilterOptions) {}

  /** Início de uma nova parte (depois de uma pausa): o 1.º ponto é aceite sem comparar com o anterior. */
  startPart() {
    this.newPart = true;
    this.pending = [];
  }

  push(f: RawFix): { index: number; decision: FilterDecision }[] {
    const i = this.n++;
    const o = this.opts;
    const out = (d: FilterDecision) => [{ index: i, decision: d }];
    if (!isValidFix(f)) return out(no('invalido'));
    if (this.isStale(f)) return out(no('desatualizado'));
    if (f.resumed) this.resumedPending = true;
    if (!(f.acc <= o.maxAccuracy)) return out(no('impreciso'));
    const last = this.last;
    if (!last || this.newPart) {
      this.newPart = false;
      this.resumedPending = false;
      this.accept(i, f);
      return out(ok());
    }
    const dt = (f.t - last.f.t) / 1000;
    if (dt <= 0 || (f.lon === last.f.lon && f.lat === last.f.lat)) return out(no('duplicado'));
    const d = geodesicDistance([last.f.lon, last.f.lat], [f.lon, f.lat]);
    if (d / dt > o.maxSpeed) return this.jump(i, f);
    if (dt > o.gapTime || this.resumedPending) {
      // perda de sinal ou regresso do segundo plano: aceita-se a nova posição, mas o segmento
      // não conta por omissão (não se sabe por onde se andou entretanto)
      this.accept(i, f);
      return out(ok(true));
    }
    if (dt < o.minInterval) return out(no('intervalo'));
    if (f.speed !== null && f.speed < 0.3 && d < Math.max(f.acc, o.minDistance)) return out(no('parado'));
    if (d < Math.max(o.minDistance, f.acc / 2)) return out(no('proximo'));
    this.accept(i, f);
    return out(ok());
  }

  /** Menor atraso (receção − hora da posição) já visto, em ms: compensa um relógio desacertado. */
  private minLag: number | null = null;
  /** Houve um regresso do segundo plano: a próxima posição aceite abre uma lacuna. */
  private resumedPending = false;

  private isStale(f: RawFix): boolean {
    const maxAge = this.opts.maxAge;
    if (maxAge === undefined || f.rx === undefined || !Number.isFinite(f.rx)) return false;
    const lag = f.rx - f.t;
    const ref = this.minLag ?? 0;
    this.minLag = this.minLag === null ? lag : Math.min(this.minLag, lag);
    return lag - ref > maxAge * 1000;
  }

  private accept(i: number, f: RawFix) {
    this.last = { i, f };
    this.pending = [];
    this.resumedPending = false;
  }

  private jump(i: number, f: RawFix): { index: number; decision: FilterDecision }[] {
    const o = this.opts;
    const prev = this.pending[this.pending.length - 1];
    const coherent =
      prev && f.t > prev.f.t && geodesicDistance([prev.f.lon, prev.f.lat], [f.lon, f.lat]) / ((f.t - prev.f.t) / 1000) <= o.maxSpeed;
    this.pending = coherent ? [...this.pending, { i, f }] : [{ i, f }];
    if (this.pending.length < o.confirmJump) return [{ index: i, decision: no('salto') }];
    // deslocação confirmada: aceitar as posições pendentes; a 1.ª abre uma lacuna
    const confirmed = this.pending;
    const res = confirmed.map((p, k) => ({ index: p.i, decision: ok(k === 0) }));
    this.accept(i, f);
    return res;
  }
}

/** Aplica o filtro a uma sequência completa (com mudanças de parte = pausas). */
export function filterTrack(fixes: (RawFix & { part: number })[], opts: TrackFilterOptions): FilterDecision[] {
  const flt = new TrackFilter(opts);
  const out: FilterDecision[] = new Array(fixes.length);
  let part = fixes[0]?.part ?? 0;
  fixes.forEach((f) => {
    if (f.part !== part) {
      part = f.part;
      flt.startPart();
    }
    for (const r of flt.push(f)) out[r.index] = r.decision;
  });
  return out;
}

/** Ponto de um percurso guardado (posição recebida, ou ponto acrescentado na revisão). */
export interface TrackPoint extends RawFix {
  /** Ordem no percurso (pontos acrescentados na revisão recebem valores intermédios). */
  seq: number;
  /** Parte (aumenta depois de cada pausa). */
  part: number;
  status: 'ok' | 'rejeitado';
  reason: RejectReason | null;
  gap: boolean;
  /** Decisão manual na revisão: true = excluído, false = incluído à força, null = segue o filtro. */
  excluded: boolean | null;
  /** Alteração manual da posição (a posição recebida do GPS fica em `orig`). */
  manual: 'movido' | 'adicionado' | null;
  orig: LonLat | null;
}

export interface TrackGeometry {
  coords: LonLat[];
  /** Índices i em `coords` em que o segmento (i-1 → i) não conta. */
  breaks: number[];
  /** Tipo de cada quebra (mesma ordem de `breaks`). */
  breakKinds: ('pausa' | 'lacuna')[];
  /** Índice em `coords` → seq do ponto de origem. */
  seqs: number[];
}

/** Ponto usado na trajetória: decisão manual, se existir; senão aceite pelo filtro ou acrescentado. */
export function isUsed(p: Pick<TrackPoint, 'status' | 'manual' | 'excluded'>): boolean {
  if (p.excluded !== null) return !p.excluded;
  return p.manual === 'adicionado' || p.status === 'ok';
}

/**
 * Trajetória a medir a partir dos pontos de um percurso.
 * `includeGaps`: contabilizar os segmentos de lacuna (perda de sinal) como linha reta.
 */
export function buildTrackGeometry(points: TrackPoint[], includeGaps = false): TrackGeometry {
  const sorted = [...points].sort((a, b) => a.seq - b.seq);
  const g: TrackGeometry = { coords: [], breaks: [], breakKinds: [], seqs: [] };
  let lastPart: number | null = null;
  let pendingGap = false;
  for (const p of sorted) {
    if (!isUsed(p)) {
      // uma lacuna num ponto excluído passa para o ponto seguinte
      if (p.gap && p.status === 'ok') pendingGap = true;
      continue;
    }
    const idx = g.coords.length;
    if (idx > 0) {
      if (p.part !== lastPart) {
        g.breaks.push(idx);
        g.breakKinds.push('pausa');
      } else if ((p.gap || pendingGap) && !includeGaps) {
        g.breaks.push(idx);
        g.breakKinds.push('lacuna');
      }
    }
    pendingGap = false;
    lastPart = p.part;
    g.coords.push([p.lon, p.lat]);
    g.seqs.push(p.seq);
  }
  return g;
}

/** Contagens por motivo de rejeição (para o resumo da revisão). */
export function rejectCounts(points: Pick<TrackPoint, 'status' | 'reason'>[]): Partial<Record<RejectReason, number>> {
  const c: Partial<Record<RejectReason, number>> = {};
  for (const p of points) if (p.status === 'rejeitado' && p.reason) c[p.reason] = (c[p.reason] ?? 0) + 1;
  return c;
}
