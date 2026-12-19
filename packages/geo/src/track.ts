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
 *   Nas regras adaptativas versão 2 conta o tempo sem RECEBER posições junto do último ponto: um
 *   carro parado com posições a chegar não perde o sinal.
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
  /**
   * Versão das regras adaptativas (E3). Ausente = filtro original (percursos gravados antes da E3
   * mantêm exatamente as mesmas decisões). 1 = deteção de paragem por janela de posições (sem
   * depender da velocidade do aparelho) e preservação de curvas pelo rumo declarado.
   * 2 = igual, mas uma paragem com posições a chegar não abre lacuna.
   */
  adaptive?: number;
}

/** Versão atual das regras adaptativas, gravada nos percursos novos. */
export const ADAPTIVE_VERSION = 2;

/** Valores por omissão (propostos; a ajustar com o teste de campo). */
export const TRACK_PRESETS: Record<TrackMode, TrackFilterOptions> = {
  pe: { maxAccuracy: 15, minDistance: 2, minInterval: 1, maxSpeed: 4, gapTime: 30, confirmJump: 3, maxAge: 10, adaptive: ADAPTIVE_VERSION },
  carro: { maxAccuracy: 25, minDistance: 5, minInterval: 1, maxSpeed: 55, gapTime: 15, confirmJump: 3, maxAge: 10, adaptive: ADAPTIVE_VERSION },
};

// —— regras adaptativas (E3) ——

/** Janela de posições recentes para detetar paragens e estimar a velocidade (s). */
export const MOTION_WINDOW_S = 30;
/** Velocidade abaixo da qual (descontado o ruído) se considera parado (m/s). */
export const STILL_SPEED = 0.15;
/** Mínimo de posições na janela para decidir (com menos, as regras adaptativas não atuam). */
const MOTION_MIN_SAMPLES = 10;

export interface MotionSample {
  t: number;
  lon: number;
  lat: number;
  acc: number;
}

export type MotionState = 'parado' | 'lento' | 'a-pe' | 'rapido' | 'veiculo';

export const MOTION_LABEL: Record<MotionState, string> = {
  parado: 'parado',
  lento: 'devagar',
  'a-pe': 'a pé',
  rapido: 'rápido (corrida/bicicleta)',
  veiculo: 'veículo',
};

/**
 * Deslocamento robusto numa janela de posições: compara o centro do 1.º terço com o do último
 * (a média reduz o ruído de cada posição). Devolve a distância entre os centros (m), o tempo entre
 * eles (s), a velocidade estimada e a margem de ruído (m): a deriva de um GPS parado fica dentro
 * de ~1× a precisão declarada mediana (mínimo 3 m). Devolve null com poucas posições ou janela curta.
 */
export function windowMotion(samples: MotionSample[]): { dist: number; dt: number; speed: number; noise: number } | null {
  if (samples.length < MOTION_MIN_SAMPLES) return null;
  const span = (samples[samples.length - 1].t - samples[0].t) / 1000;
  if (span < MOTION_WINDOW_S / 2) return null;
  const h = Math.max(3, Math.floor(samples.length / 3));
  const a = samples.slice(0, h);
  const b = samples.slice(samples.length - h);
  const mean = (xs: MotionSample[]) => ({
    lon: xs.reduce((s, x) => s + x.lon, 0) / xs.length,
    lat: xs.reduce((s, x) => s + x.lat, 0) / xs.length,
    t: xs.reduce((s, x) => s + x.t, 0) / xs.length,
  });
  const ca = mean(a);
  const cb = mean(b);
  const mid = Math.floor((samples.length - h) / 2);
  const cm = mean(samples.slice(mid, mid + h));
  // o maior afastamento entre os três centros: numa volta (rotunda) o 1.º e o último terço podem
  // coincidir, mas o do meio não
  const g = (p: { lon: number; lat: number }, q: { lon: number; lat: number }) => geodesicDistance([p.lon, p.lat], [q.lon, q.lat]);
  const dist = Math.max(g(ca, cb), g(ca, cm), g(cm, cb));
  const dt = (cb.t - ca.t) / 1000;
  const accs = samples.map((s) => s.acc).sort((x, y) => x - y);
  const medAcc = accs[Math.floor(accs.length / 2)];
  return { dist, dt, speed: dt > 0 ? dist / dt : 0, noise: Math.max(3, medAcc) };
}
/** Estado de movimento pela janela (para mostrar e para as regras adaptativas). */
export function motionState(samples: MotionSample[]): MotionState | null {
  const m = windowMotion(samples);
  if (!m) return null;
  if (m.dist <= m.noise + STILL_SPEED * m.dt) return 'parado';
  if (m.speed < 1) return 'lento';
  if (m.speed < 3) return 'a-pe';
  if (m.speed < 7) return 'rapido';
  return 'veiculo';
}

/** Espaçamento mínimo em reta (fração da precisão declarada), com rumo declarado estável. */
export const STRAIGHT_SPACING = 1;
/** Mudança de rumo (graus) a partir da qual se considera estar a fazer uma curva. */
export const CURVE_TURN_DEG = 30;

/** Diferença angular entre dois rumos (0–180°). */
function angleDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Rumo inicial (graus) de a para b, aproximação local (suficiente para distâncias de metros). */
function bearing(a: LonLat, b: LonLat): number {
  const y = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  const x = b[1] - a[1];
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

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

/**
 * Avisos de validação dos dados auxiliares de uma posição. NÃO rejeitam a posição: o valor
 * original fica gravado tal como foi recebido e o filtro passa a ignorá-lo (trata-o como ausente).
 */
export type FixFlag = 'velocidade-invalida' | 'velocidade-incoerente' | 'rumo-invalido' | 'altitude-invalida' | 'precisao-altitude-invalida';

export const FLAG_LABEL: Record<FixFlag, string> = {
  'velocidade-invalida': 'velocidade inválida (ignorada)',
  'velocidade-incoerente': 'velocidade declarada incoerente com o deslocamento (ignorada)',
  'rumo-invalido': 'rumo inválido (ignorado)',
  'altitude-invalida': 'altitude inválida (ignorada)',
  'precisao-altitude-invalida': 'precisão da altitude inválida (ignorada)',
};

/** Velocidade máxima plausível declarada por um aparelho (m/s ≈ 360 km/h). */
export const MAX_DEVICE_SPEED = 100;
/** Altitude plausível em Portugal e arredores (m): abaixo do nível do mar a cumes de montanha. */
export const ALT_RANGE: [number, number] = [-500, 5000];

const finiteOrNull = (v: number | null | undefined) => v === null || v === undefined || Number.isFinite(v);

/**
 * Valida velocidade, rumo e altitude. Devolve a posição "limpa" (valores inválidos → null) para uso
 * do filtro e a lista de avisos. A posição recebida nunca é alterada.
 */
export function sanitizeFix(f: RawFix): { fix: RawFix; flags: FixFlag[] } {
  const flags: FixFlag[] = [];
  let { speed, heading, alt } = f;
  let altAcc = f.altAcc;
  if (speed !== null && (!finiteOrNull(speed) || speed < 0 || speed > MAX_DEVICE_SPEED)) {
    flags.push('velocidade-invalida');
    speed = null;
  }
  if (heading !== null && (!finiteOrNull(heading) || heading < 0 || heading > 360)) {
    flags.push('rumo-invalido');
    heading = null;
  }
  if (alt !== null && (!finiteOrNull(alt) || alt < ALT_RANGE[0] || alt > ALT_RANGE[1])) {
    flags.push('altitude-invalida');
    alt = null;
  }
  if (altAcc !== null && altAcc !== undefined && (!Number.isFinite(altAcc) || altAcc < 0)) {
    flags.push('precisao-altitude-invalida');
    altAcc = null;
  }
  return { fix: flags.length ? { ...f, speed, heading, alt, altAcc } : f, flags };
}

export interface FilterDecision {
  status: 'ok' | 'rejeitado';
  reason: RejectReason | null;
  /** O segmento desde o ponto aceite anterior é uma lacuna (perda de sinal ou salto confirmado). */
  gap: boolean;
  /** Avisos de validação (só presente quando há algum). */
  flags?: FixFlag[];
}

const ok = (gap = false): FilterDecision => ({ status: 'ok', reason: null, gap });
const no = (reason: RejectReason): FilterDecision => ({ status: 'rejeitado', reason, gap: false });
const withFlags = (d: FilterDecision, flags: FixFlag[]): FilterDecision => (flags.length ? { ...d, flags } : d);

/**
 * Filtro incremental (usado durante a gravação e para recalcular um percurso).
 * `push` devolve a decisão para a nova posição e, quando um salto é confirmado, as decisões
 * revistas de posições anteriores (pelo índice com que foram acrescentadas).
 */
export class TrackFilter {
  private last: { i: number; f: RawFix } | null = null;
  private pending: { i: number; f: RawFix; flags: FixFlag[] }[] = [];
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
    this.recent = [];
    this.trailing = null;
  }

  /**
   * Fecho de uma parte (pausa ou fim do percurso), só com regras adaptativas: se a última posição
   * recebida foi rejeitada apenas por estar "próxima" (espaçamento), passa a aceite — sem ela a
   * medição pararia até 1× a precisão antes do sítio onde se parou. Devolve a decisão revista.
   */
  closePart(): { index: number; decision: FilterDecision }[] {
    const tr = this.trailing;
    this.trailing = null;
    if (!tr || !this.opts.adaptive || tr.i !== this.n - 1) return [];
    this.accept(tr.i, tr.f);
    return [{ index: tr.i, decision: withFlags(ok(), tr.flags) }];
  }

  /** Hora da última posição válida recebida junto do último ponto aceite (versão 2). */
  private seenT: number | null = null;

  /** Última posição rejeitada por "próximo" (candidata a fechar a parte). */
  private trailing: { i: number; f: RawFix; flags: FixFlag[] } | null = null;

  push(received: RawFix): { index: number; decision: FilterDecision }[] {
    const i = this.n++;
    const o = this.opts;
    // velocidade/rumo/altitude inválidos não rejeitam a posição: são ignorados (avisos guardados)
    const { fix: f, flags } = sanitizeFix(received);
    const out = (d: FilterDecision) => [{ index: i, decision: withFlags(d, flags) }];
    if (!isValidFix(f)) return out(no('invalido'));
    if (this.isStale(f)) return out(no('desatualizado'));
    if (f.resumed) this.resumedPending = true;
    if (!(f.acc <= o.maxAccuracy)) return out(no('impreciso'));
    if (o.adaptive) this.remember(f);
    const last = this.last;
    if (!last || this.newPart) {
      this.newPart = false;
      this.resumedPending = false;
      this.accept(i, f, false);
      return out(ok());
    }
    const dt = (f.t - last.f.t) / 1000;
    if (dt <= 0 || (f.lon === last.f.lon && f.lat === last.f.lat)) {
      // a mesma posição com velocidade ~0 declarada: parado (sem velocidade pode ser um aparelho preso na última posição)
      if (dt > 0 && f.speed !== null && f.speed < 0.3) this.seenT = f.t;
      return out(no('duplicado'));
    }
    const d = geodesicDistance([last.f.lon, last.f.lat], [f.lon, f.lat]);
    if (d / dt > o.maxSpeed) return this.jump(i, f, flags);
    // velocidade declarada incoerente com o deslocamento (intervalos curtos, descontada a incerteza
    // das duas posições): o valor declarado deixa de ser usado
    let speed = f.speed;
    if (speed !== null && dt <= 5) {
      const implied = d / dt;
      if (Math.abs(speed - implied) > Math.max(5, (f.acc + last.f.acc) / dt)) {
        flags.push('velocidade-incoerente');
        speed = null;
      }
    }
    // versão 2: parado com posições a chegar (carro parado na berma, semáforo) não é perda de sinal;
    // conta o tempo sem receber posições, não o tempo desde o último ponto aceite
    const v2 = (o.adaptive ?? 0) >= 2;
    const quiet = v2 ? (f.t - Math.max(this.seenT ?? last.f.t, last.f.t)) / 1000 : dt;
    const lost = quiet > o.gapTime || (v2 && dt > o.gapTime && d / Math.max(quiet, 0.001) > o.maxSpeed);
    this.seenT = f.t;
    if (lost || this.resumedPending) {
      // perda de sinal ou regresso do segundo plano: aceita-se a nova posição, mas o segmento
      // não conta por omissão (não se sabe por onde se andou entretanto)
      this.accept(i, f, false);
      return out(ok(true));
    }
    if (dt < o.minInterval) return out(no('intervalo'));
    if (speed !== null && speed < 0.3 && d < Math.max(f.acc, o.minDistance)) return out(no('parado'));
    if (o.adaptive) {
      // E3: paragem pela janela de posições (não depende da velocidade do aparelho). Uma deriva
      // parada fica dentro de ~2× a precisão; se o deslocamento desde o último ponto aceite já
      // passou disso, é movimento real (caminhada muito lenta) e não se rejeita.
      // (uma velocidade declarada coerente de ≥ 0,5 m/s indica movimento e prevalece)
      if (!(speed !== null && speed >= 0.5) && motionState(this.recent) === 'parado' && d < 2 * Math.max(f.acc, last.f.acc, o.minDistance)) return out(no('parado'));
      // E3: espaçamento adaptado ao rumo declarado (Doppler, independente do ruído da posição):
      // - em reta (rumo estável): 1× a precisão, para o ruído lateral não somar distância;
      // - em curva (o rumo muda ≥ CURVE_TURN_DEG face ao último segmento aceite): ¼ da precisão,
      //   para não cortar a curva (um limiar progressivo foi testado e era pior com sinal fraco);
      // - sem rumo declarado: o limiar original (½ da precisão).
      const prev = this.prevAccepted;
      const hdg = f.heading !== null && (speed ?? 0) >= 0.5 ? f.heading : null;
      let factor = 0.5;
      if (hdg !== null && prev) factor = angleDiff(bearing([prev.lon, prev.lat], [last.f.lon, last.f.lat]), hdg) >= CURVE_TURN_DEG ? 0.25 : STRAIGHT_SPACING;
      if (d < Math.max(o.minDistance, f.acc * factor)) {
        this.trailing = { i, f, flags: [...flags] };
        return out(no('proximo'));
      }
      this.accept(i, f);
      return out(ok());
    }    if (d < Math.max(o.minDistance, f.acc / 2)) return out(no('proximo'));
    this.accept(i, f);
    return out(ok());
  }

  /** Posições recentes válidas (janela de movimento, só com regras adaptativas). */
  private recent: MotionSample[] = [];
  /** Ponto aceite antes do último (rumo do último segmento). */
  private prevAccepted: { lon: number; lat: number } | null = null;

  private remember(f: RawFix) {
    const lastT = this.recent[this.recent.length - 1]?.t;
    if (lastT !== undefined && f.t <= lastT) return; // fora de ordem ou repetida: não entra na janela
    this.recent.push({ t: f.t, lon: f.lon, lat: f.lat, acc: f.acc });
    const from = f.t - MOTION_WINDOW_S * 1000;
    while (this.recent.length && this.recent[0].t < from) this.recent.shift();
  }

  /** Estado de movimento estimado pela janela atual (null sem regras adaptativas ou poucas posições). */
  get motion(): MotionState | null {
    return this.opts.adaptive ? motionState(this.recent) : null;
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

  private accept(i: number, f: RawFix, continuous = true) {
    this.trailing = null;
    // o segmento anterior só serve para o rumo se for contínuo (sem lacuna/pausa/salto pelo meio)
    this.prevAccepted = continuous && this.last ? { lon: this.last.f.lon, lat: this.last.f.lat } : null;
    this.last = { i, f };
    this.pending = [];
    this.resumedPending = false;
  }

  private jump(i: number, f: RawFix, flags: FixFlag[]): { index: number; decision: FilterDecision }[] {
    const o = this.opts;
    const prev = this.pending[this.pending.length - 1];
    const coherent =
      prev && f.t > prev.f.t && geodesicDistance([prev.f.lon, prev.f.lat], [f.lon, f.lat]) / ((f.t - prev.f.t) / 1000) <= o.maxSpeed;
    this.pending = coherent ? [...this.pending, { i, f, flags }] : [{ i, f, flags }];
    if (this.pending.length < o.confirmJump) return [{ index: i, decision: withFlags(no('salto'), flags) }];
    // deslocação confirmada: aceitar as posições pendentes; a 1.ª abre uma lacuna (avisos mantidos)
    const confirmed = this.pending;
    const res = confirmed.map((p, k) => ({ index: p.i, decision: withFlags(ok(k === 0), p.flags) }));
    this.accept(i, f, false);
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
      for (const r of flt.closePart()) out[r.index] = r.decision;
      flt.startPart();
    }
    for (const r of flt.push(f)) out[r.index] = r.decision;
  });
  for (const r of flt.closePart()) out[r.index] = r.decision;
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
  /** Avisos de validação de velocidade/rumo/altitude (ausente/null = nenhum; o valor recebido fica intacto). */
  flags?: FixFlag[] | null;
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

// —— estado da gravação e períodos sem posições ——

/** Segundos sem receber posições a partir dos quais a gravação deixa de se apresentar como ativa. */
export const NO_FIX_S = 10;

export type RecordingState = 'gravando' | 'sem-posicoes' | 'pausado';

/**
 * Estado real da gravação: "a gravar" só enquanto chegam posições. `lastRx` = hora de receção da
 * última posição (qualquer, mesmo rejeitada: o GPS está a responder); `since` = início/retoma da
 * parte atual (uma posição recebida antes disso não conta). `gpsOk` = o serviço de localização não
 * está em erro (permissão negada, indisponível…).
 */
export function recordingState(
  status: 'gravando' | 'pausado' | 'terminado' | 'descartado',
  lastRx: number | null,
  since: number,
  now: number,
  gpsOk = true,
): { state: RecordingState; silentS: number } {
  if (status !== 'gravando') return { state: 'pausado', silentS: 0 };
  const ref = Math.max(lastRx ?? since, since);
  const silentS = Math.max(0, (now - ref) / 1000);
  return { state: !gpsOk || silentS > NO_FIX_S ? 'sem-posicoes' : 'gravando', silentS };
}

/**
 * Períodos sem posições recebidas (> `NO_FIX_S`) dentro de cada parte, a partir dos pontos gravados
 * (hora de receção quando existe; senão a hora da posição). Os pontos acrescentados na revisão não
 * contam. Nada é inventado: estes períodos só são registados, e o troço correspondente é lacuna
 * (não contado) quando passa de `gapTime` ou tem uma posição marcada como regresso do segundo plano.
 */
export function noFixPeriods(points: Pick<TrackPoint, 'seq' | 'part' | 't' | 'rx' | 'manual'>[]): { from: number; to: number; seconds: number }[] {
  const pts = points.filter((p) => p.manual !== 'adicionado').sort((a, b) => a.seq - b.seq);
  const out: { from: number; to: number; seconds: number }[] = [];
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1];
    const b = pts[k];
    if (a.part !== b.part) continue; // pausa: não é falta de sinal
    const ta = a.rx ?? a.t;
    const tb = b.rx ?? b.t;
    const s = (tb - ta) / 1000;
    if (s > NO_FIX_S) out.push({ from: ta, to: tb, seconds: s });
  }
  return out;
}
