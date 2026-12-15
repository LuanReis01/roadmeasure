/**
 * Avaliação da qualidade do sinal GPS a partir das posições recentes.
 *
 * A precisão que o aparelho declara é uma estimativa do próprio aparelho, não um erro medido.
 * Por isso a classificação parte da precisão declarada e só desce (nunca sobe) quando as posições
 * recentes mostram problemas verificáveis:
 * - idade: sem posições há mais de `STALE_S` → "desatualizado";
 * - poucas posições: menos de 3 nos últimos 30 s → no máximo "razoável" (não há como avaliar);
 * - frequência: intervalo mediano > 5 s → no máximo "fraco";
 * - saltos: velocidade implícita entre posições seguidas > 70 m/s → no máximo "fraco";
 * - precisão instável: a declarada varia mais do dobro e mais de 10 m → desce um nível;
 * - oscilação parado: com velocidade ~0, a dispersão das posições é maior do que a precisão
 *   declarada → desce um nível (o aparelho está a ser otimista).
 * "Adequado para medir" = bom ou razoável. Os motivos são sempre devolvidos, para serem mostrados.
 */
import { geodesicDistance } from './geodesic';

export interface SignalSample {
  /** Hora da posição (ms). */
  t: number;
  /** Hora de receção pela aplicação (ms). */
  rx: number;
  lon: number;
  lat: number;
  /** Precisão horizontal declarada (m). */
  acc: number;
  speed: number | null;
}

export type SignalLevel = 'bom' | 'razoável' | 'fraco' | 'mau' | 'desatualizado';

export interface SignalAssessment {
  level: SignalLevel;
  /** Adequado para medições (bom ou razoável). */
  usable: boolean;
  /** Motivos que baixaram a classificação (vazio = só a precisão declarada). */
  reasons: string[];
  /** Precisão declarada da última posição (m). */
  acc: number;
  /** Segundos desde a receção da última posição. */
  ageS: number;
  /** Nº de posições na janela de avaliação. */
  samples: number;
  /** Intervalo mediano entre posições (s), se houver pelo menos 2. */
  intervalS: number | null;
  /** Precisão declarada mínima e máxima na janela (m). */
  accRange: [number, number];
  /** Dispersão (m, RMS ao centro) quando parado; null se em movimento ou sem dados. */
  dispersion: number | null;
  jumps: number;
}

export const SIGNAL_WINDOW_MS = 30_000;
export const STALE_S = 15;
const ORDER: SignalLevel[] = ['bom', 'razoável', 'fraco', 'mau'];
const JUMP_SPEED = 70; // m/s (≈ 250 km/h)

const worse = (a: SignalLevel, b: SignalLevel) => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);
const down = (l: SignalLevel) => ORDER[Math.min(ORDER.length - 1, ORDER.indexOf(l) + 1)];
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fmt = (v: number) => (v < 10 ? v.toFixed(1).replace('.', ',') : String(Math.round(v)));

/** Classificação só pela precisão declarada. */
export function levelFromAccuracy(acc: number): SignalLevel {
  if (acc <= 5) return 'bom';
  if (acc <= 15) return 'razoável';
  if (acc <= 50) return 'fraco';
  return 'mau';
}

/** Avalia o sinal. `samples` por ordem de receção (a última é a posição atual). */
export function assessSignal(samples: SignalSample[], now: number): SignalAssessment | null {
  const last = samples[samples.length - 1];
  if (!last) return null;
  const win = samples.filter((s) => s.rx >= now - SIGNAL_WINDOW_MS);
  const accs = win.map((s) => s.acc);
  const res: SignalAssessment = {
    level: levelFromAccuracy(last.acc),
    usable: false,
    reasons: [],
    acc: last.acc,
    ageS: Math.max(0, (now - last.rx) / 1000),
    samples: win.length,
    intervalS: null,
    accRange: accs.length ? [Math.min(...accs), Math.max(...accs)] : [last.acc, last.acc],
    dispersion: null,
    jumps: 0,
  };

  if (res.ageS > STALE_S) {
    res.level = 'desatualizado';
    res.reasons.push(`sem posições há ${Math.round(res.ageS)} s`);
    return res;
  }

  if (win.length < 3) {
    if (res.level === 'bom') res.level = 'razoável';
    res.reasons.push('ainda poucas posições para avaliar a estabilidade');
  }

  if (win.length >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < win.length; i++) {
      const a = win[i - 1];
      const b = win[i];
      gaps.push((b.rx - a.rx) / 1000);
      const dt = (b.t - a.t) / 1000;
      if (dt > 0 && geodesicDistance([a.lon, a.lat], [b.lon, b.lat]) / dt > JUMP_SPEED) res.jumps++;
    }
    res.intervalS = median(gaps);
    if (res.intervalS > 5) {
      res.level = worse(res.level, 'fraco');
      res.reasons.push(`posições pouco frequentes (uma a cada ${fmt(res.intervalS)} s)`);
    }
    if (res.jumps > 0) {
      res.level = worse(res.level, 'fraco');
      res.reasons.push(`${res.jumps} salto(s) de posição nos últimos 30 s`);
    }
  }

  const [lo, hi] = res.accRange;
  if (win.length >= 3 && hi > 2 * lo && hi - lo > 10) {
    res.level = down(res.level);
    res.reasons.push(`precisão declarada instável (± ${fmt(lo)} a ${fmt(hi)} m)`);
  }

  // parado: todas as posições da janela com velocidade conhecida e ~0
  if (win.length >= 5 && win.every((s) => s.speed !== null && s.speed < 0.5)) {
    const cx = win.reduce((s, p) => s + p.lon, 0) / win.length;
    const cy = win.reduce((s, p) => s + p.lat, 0) / win.length;
    res.dispersion = Math.sqrt(win.reduce((s, p) => s + geodesicDistance([cx, cy], [p.lon, p.lat]) ** 2, 0) / win.length);
    const accMed = median(accs);
    if (res.dispersion > Math.max(2, accMed)) {
      res.level = down(res.level);
      res.reasons.push(`parado, a posição oscila ≈ ${fmt(res.dispersion)} m, mais do que a precisão declarada (± ${fmt(accMed)} m)`);
    }
  }

  res.usable = res.level === 'bom' || res.level === 'razoável';
  return res;
}
