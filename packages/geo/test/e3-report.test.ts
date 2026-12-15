/** Tabela de métricas por cenário (filtro original vs adaptativo). Só corre com E3_REPORT=1. */
import { it } from 'vitest';
import { TRACK_PRESETS } from '../src';
import { SCENARIOS, averageOver, compareScenario } from './trajectories';

// sem tipos do Node neste pacote: ler o ambiente e o sistema de ficheiros sem depender deles
const env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

it.runIf(env.E3_REPORT === '1')('relatório E3', async () => {
  const f = (x: number) => (Number.isFinite(x) ? x.toFixed(1).replace('.', ',') : '—');
  const rows = [
    `| Cenário | Ref. contada (m) | Original: dif. dist. (m · %) · erro médio/mediana/P95 (m) · parado (m) | Adaptativo: dif. dist. (m · %) · erro médio/mediana/P95 (m) · parado (m) |`,
    '|---|---|---|---|',
  ];
  for (const sc of SCENARIOS) {
    const { orig: o, adapt: n } = averageOver(sc, Number(env.E3_SEEDS ?? 10), (s) => compareScenario(s, TRACK_PRESETS[s.mode]));
    const cell = (r: typeof o) => `${f(r.lengthDiff)} m · ${f(r.lengthDiffPct)} % (|dif.| ${f(r.absDiff)} m) · ${f(r.mean)}/${f(r.median)}/${f(r.p95)} · ${f(r.falseStill)}`;
    rows.push(`| ${sc.name} | ${f(o.refLength)} | ${cell(o)} | ${cell(n)} |`);
  }
  const fsName = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsName)) as { writeFileSync(p: string, s: string): void };
  fs.writeFileSync(env.E3_OUT ?? 'e3-report.md', rows.join('\n') + '\n');
});