import type { SignalAssessment } from '@roadmeasure/geo';

/** Metros com 1 casa decimal abaixo de 10 m (vírgula decimal). */
export const fmtM = (v: number) => (v < 10 ? v.toFixed(1).replace('.', ',') : String(Math.round(v)));

/** Aviso quando o sinal não serve para medir, com os motivos verificáveis; nota quando serve com reservas. */
export function SignalWarning({ q, className = '' }: { q: SignalAssessment; className?: string }) {
  if (q.usable) return q.reasons.length ? <p className={`text-slate-400 ${className}`}>Nota: {q.reasons.join('; ')}.</p> : null;
  const why = q.reasons.length ? q.reasons.join('; ') : `precisão declarada ± ${fmtM(q.acc)} m`;
  return <p className={`rounded border border-amber-600/60 bg-amber-950/40 px-2 py-1 text-amber-200 ${className}`}>Sinal não adequado para medições: {why}.</p>;
}
