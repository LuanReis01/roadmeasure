/**
 * E4: indicador de confiança de um percurso GPS, com os motivos.
 *
 * Resume o que os dados recebidos permitem dizer sobre a medição: precisão declarada, posições
 * rejeitadas, lacunas e períodos sem posições, interrupções, decisões manuais e avisos. NÃO é uma
 * garantia de exatidão: a precisão declarada pelo aparelho é uma estimativa dele, e a confiança
 * "alta" só diz que nada nos dados indica um problema.
 */
import { measure } from './measure';
import { buildTrackGeometry, isUsed, noFixPeriods, type TrackPoint } from './track';

export type ConfidenceLevel = 'alta' | 'media' | 'baixa';

export const CONFIDENCE_LABEL: Record<ConfidenceLevel, string> = { alta: 'alta', media: 'média', baixa: 'baixa' };

export interface ConfidenceReason {
  /** Identificador estável (para testes, exportação e relatórios). */
  code:
    | 'poucos-pontos'
    | 'precisao-fraca'
    | 'precisao-razoavel'
    | 'muitas-rejeitadas'
    | 'lacunas-grandes'
    | 'lacunas'
    | 'lacunas-contadas'
    | 'sem-posicoes'
    | 'interrupcoes'
    | 'edicoes-muitas'
    | 'edicoes'
    | 'avisos';
  /** Nível máximo que este motivo permite. */
  cap: Exclude<ConfidenceLevel, 'alta'>;
  text: string;
}

export interface TrackConfidence {
  level: ConfidenceLevel;
  /** Motivos, do mais grave para o menos grave (vazio = nada nos dados indica um problema). */
  reasons: ConfidenceReason[];
  metrics: {
    used: number;
    received: number;
    rejectedPct: number;
    /** Precisão declarada dos pontos usados recebidos do GPS (m): mediana e percentil 90. */
    accMedian: number | null;
    accP90: number | null;
    /** Distância contada e distância não contada por lacunas de sinal (m). */
    length: number;
    gapLength: number;
    /** Distância em linha reta contada sobre lacunas (só com "contabilizar lacunas"). */
    gapCounted: number;
    noFixSeconds: number;
    durationSeconds: number;
    resumes: number;
    moved: number;
    added: number;
    manualExcluded: number;
    manualIncluded: number;
    flagged: number;
  };
}

const fmt = (x: number) => (x < 10 ? x.toFixed(1) : String(Math.round(x))).replace('.', ',');

function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

/** Limiares (documentados na AUDITORIA §5.10). */
export const CONFIDENCE_LIMITS = {
  /** Precisão mediana dos pontos usados (m): acima de `fraca` → baixa; acima de `razoavel` → média. */
  accFraca: 15,
  accRazoavel: 8,
  /** Percentil 90 da precisão (m) acima do qual a confiança não passa de média. */
  accP90: 20,
  /** Fração de posições rejeitadas acima da qual a confiança não passa de média. */
  rejected: 0.5,
  /** Fração da distância total (contada + não contada) em lacunas: acima → baixa. */
  gapsBig: 0.25,
  /** Fração de pontos usados movidos ou acrescentados à mão: acima → baixa. */
  editsBig: 0.2,
  /** Fração da duração sem posições: acima → baixa. */
  noFixBig: 0.2,
} as const;

export function trackConfidence(points: TrackPoint[], includeGaps = false): TrackConfidence {
  const L = CONFIDENCE_LIMITS;
  const geom = buildTrackGeometry(points, includeGaps);
  const r = measure('percurso', geom.coords, geom.breaks);
  // comprimento de todos os troços sobre lacunas (contados ou não), pela geometria sem lacunas contadas
  const g0 = includeGaps ? buildTrackGeometry(points, false) : geom;
  const r0 = includeGaps ? measure('percurso', g0.coords, g0.breaks) : r;
  const gapLength = g0.breaks.reduce((s, idx, k) => (g0.breakKinds[k] === 'lacuna' ? s + r0.segments[idx - 1] : s), 0);
  const gaps = g0.breakKinds.filter((k) => k === 'lacuna').length;

  const received = points.filter((p) => p.manual !== 'adicionado');
  const used = points.filter((p) => isUsed(p));
  const usedGps = used.filter((p) => p.manual !== 'adicionado');
  const accs = usedGps.map((p) => p.acc).sort((a, b) => a - b);
  const rejected = received.filter((p) => p.status === 'rejeitado').length;
  const noFix = noFixPeriods(points);
  const noFixSeconds = noFix.reduce((s, p) => s + p.seconds, 0);
  const byPart = new Map<number, [number, number]>();
  for (const p of received) {
    const x = byPart.get(p.part);
    byPart.set(p.part, x ? [Math.min(x[0], p.t), Math.max(x[1], p.t)] : [p.t, p.t]);
  }
  let durationSeconds = 0;
  for (const [a, b] of byPart.values()) durationSeconds += (b - a) / 1000;

  const m: TrackConfidence['metrics'] = {
    used: used.length,
    received: received.length,
    rejectedPct: received.length ? (100 * rejected) / received.length : 0,
    accMedian: quantile(accs, 0.5),
    accP90: quantile(accs, 0.9),
    length: r.length,
    gapLength: includeGaps ? 0 : gapLength,
    gapCounted: includeGaps ? gapLength : 0,
    noFixSeconds,
    durationSeconds,
    resumes: points.filter((p) => p.resumed).length,
    moved: points.filter((p) => p.manual === 'movido').length,
    added: points.filter((p) => p.manual === 'adicionado' && isUsed(p)).length,
    manualExcluded: points.filter((p) => p.excluded === true).length,
    manualIncluded: points.filter((p) => p.excluded === false && p.manual !== 'movido' && p.manual !== 'adicionado').length,
    flagged: points.filter((p) => p.flags && p.flags.length).length,
  };

  const reasons: ConfidenceReason[] = [];
  const add = (code: ConfidenceReason['code'], cap: ConfidenceReason['cap'], text: string) => reasons.push({ code, cap, text });

  if (used.length < 2) add('poucos-pontos', 'baixa', 'Menos de 2 pontos usados: não há medição.');
  if (m.accMedian !== null && m.accMedian > L.accFraca) add('precisao-fraca', 'baixa', `Precisão declarada mediana de ± ${fmt(m.accMedian)} m (acima de ${L.accFraca} m): o ruído pode somar ou cortar distância.`);
  else if (m.accMedian !== null && (m.accMedian > L.accRazoavel || (m.accP90 ?? 0) > L.accP90))
    add('precisao-razoavel', 'media', `Precisão declarada mediana de ± ${fmt(m.accMedian)} m (90 % dos pontos até ± ${fmt(m.accP90 ?? m.accMedian)} m).`);
  const total = m.length + gapLength;
  if (gaps > 0 && !includeGaps) {
    if (total > 0 && gapLength / total > L.gapsBig) add('lacunas-grandes', 'baixa', `${gaps} lacuna(s) de sinal com ${fmt(gapLength)} m não contados (${Math.round((100 * gapLength) / total)} % do percurso).`);
    else add('lacunas', 'media', `${gaps} lacuna(s) de sinal com ${fmt(gapLength)} m não contados.`);
  }
  if (gaps > 0 && includeGaps) add('lacunas-contadas', total > 0 && gapLength / total > L.gapsBig ? 'baixa' : 'media', `${gaps} lacuna(s) contadas em linha reta (${fmt(gapLength)} m sem posições GPS).`);
  if (noFixSeconds > 0) add('sem-posicoes', durationSeconds > 0 && noFixSeconds / durationSeconds > L.noFixBig ? 'baixa' : 'media', `${noFix.length} período(s) sem posições, ${Math.round(noFixSeconds)} s no total.`);
  if (m.resumes > 0) add('interrupcoes', 'media', `${m.resumes} interrupção(ões) por a aplicação ter ido para segundo plano.`);
  const edited = m.moved + m.added;
  if (used.length && edited / used.length > L.editsBig) add('edicoes-muitas', 'baixa', `${edited} de ${used.length} pontos usados foram movidos ou acrescentados à mão.`);
  else if (edited + m.manualExcluded + m.manualIncluded > 0)
    add('edicoes', 'media', `Decisões manuais: ${m.moved} movido(s), ${m.added} acrescentado(s), ${m.manualExcluded} excluído(s), ${m.manualIncluded} incluído(s) contra o filtro.`);
  if (received.length && rejected / received.length > L.rejected) add('muitas-rejeitadas', 'media', `${Math.round(m.rejectedPct)} % das posições recebidas foram rejeitadas pelo filtro.`);
  if (m.flagged > 0) add('avisos', 'media', `${m.flagged} posição(ões) com velocidade, rumo ou altitude inválidos (ignorados).`);

  reasons.sort((a, b) => (a.cap === b.cap ? 0 : a.cap === 'baixa' ? -1 : 1));
  const level: ConfidenceLevel = reasons.some((x) => x.cap === 'baixa') ? 'baixa' : reasons.length ? 'media' : 'alta';
  return { level, reasons, metrics: m };
}
