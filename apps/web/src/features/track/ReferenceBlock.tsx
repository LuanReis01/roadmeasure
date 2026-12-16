/**
 * E15: comparar o percurso com uma linha de referência conhecida (medição desenhada sobre o
 * ortofotomapa, ou ficheiro GeoJSON/GPX/KML). Só lê: nada no percurso nem na medição é alterado.
 */
import { useState } from 'react';
import { compareToReference, isUsed, type LonLat, type ReferenceComparison } from '@roadmeasure/geo';
import type { TrackPointRow, TrackRow } from '../measure/db';
import { useMeasureStore } from '../measure/measureStore';
import { parseReferenceLine } from './referenceLine';

const btn = 'rounded px-2.5 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40';
const m1 = (v: number) => `${v.toLocaleString('pt-PT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m`;
const p0 = (v: number) => `${Math.round(v)} %`;

/** Linhas de texto dos resultados (painel e CSV usam os mesmos números). */
export function referenceSummary(r: ReferenceComparison): string[] {
  if (!r.n) return [`Nenhuma posição do percurso fica no troço da referência (${r.outside} fora das pontas).`];
  return [
    `${r.n} posições comparadas${r.outside ? ` (${r.outside} fora das pontas da referência, não comparadas)` : ''}.`,
    `Distância à referência: média ${m1(r.mean)} · mediana ${m1(r.median)} · P95 ${m1(r.p95)} · máximo ${m1(r.max)}.`,
    `A ≤ 2 m: ${p0(r.within[2])} · ≤ 5 m: ${p0(r.within[5])} · ≤ 10 m: ${p0(r.within[10])}.`,
    r.lengthDiffPct == null
      ? 'Troço comum curto demais para comparar comprimentos.'
      : `Comprimento no troço comum: percurso ${m1(r.trackLength)}, referência ${m1(r.referenceLength)} (${r.lengthDiffPct >= 0 ? '+' : ''}${r.lengthDiffPct.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} %).`,
  ];
}

export function referenceCsv(track: Pick<TrackRow, 'name' | 'mode' | 'startedAt'>, refName: string, r: ReferenceComparison): string {
  const n = (v: number | null) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(2).replace('.', ','));
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const head = ['Percurso', 'Modo', 'Início', 'Referência', 'Posições comparadas', 'Fora das pontas', 'Média (m)', 'Mediana (m)', 'P95 (m)', 'Máximo (m)', '% ≤ 2 m', '% ≤ 5 m', '% ≤ 10 m', 'Comprimento percurso (m)', 'Comprimento referência (m)', 'Diferença (%)'];
  const row = [q(track.name), q(String(track.mode ?? '')), q(track.startedAt), q(refName), r.n, r.outside, n(r.mean), n(r.median), n(r.p95), n(r.max), n(r.within[2]), n(r.within[5]), n(r.within[10]), n(r.trackLength), n(r.referenceLength), n(r.lengthDiffPct)];
  return '﻿' + head.join(';') + '\r\n' + row.join(';') + '\r\n';
}

export default function ReferenceBlock({ track, points }: { track: TrackRow; points: TrackPointRow[] }) {
  const measures = useMeasureStore((s) => s.list).filter((m) => m.kind !== 'area' && m.kind !== 'pontos' && m.coords.length >= 2);
  const [res, setRes] = useState<{ name: string; r: ReferenceComparison } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = (name: string, ref: LonLat[]) => {
    setErr(null);
    const used = points.filter(isUsed).map((p) => [p.lon, p.lat] as LonLat);
    const r = compareToReference(used, ref);
    if (!r) setErr('A referência precisa de pelo menos 2 pontos.');
    else setRes({ name, r });
  };
  const download = () => {
    if (!res) return;
    const url = URL.createObjectURL(new Blob([referenceCsv(track, res.name, res.r)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `comparacao-${track.name.replace(/[^\w\-]+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  return (
    <details className="border-t border-slate-700 px-3 py-1.5 text-slate-400">
      <summary className="cursor-pointer text-slate-300">Comparar com referência (validação E15)</summary>
      <div className="mt-1 space-y-1.5">
        <p className="text-[11px]">
          Referência: uma medição desenhada sobre o ortofotomapa (ex.: o bordo da estrada) ou um ficheiro GeoJSON, GPX ou KML (WGS84). Mede a distância de cada posição usada à referência. Os resultados dependem da qualidade da referência.
        </p>
        <select
          className="w-full rounded bg-slate-800 px-2 py-1.5 text-xs text-slate-100"
          value=""
          onChange={(e) => {
            const m = measures.find((x) => x.id === e.target.value);
            if (m) run(`medição "${m.name}"`, m.coords);
          }}
        >
          <option value="">Escolher uma medição como referência…</option>
          {measures.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <label className={`${btn} inline-block cursor-pointer bg-slate-700 text-slate-100 hover:bg-slate-600`}>
          Importar ficheiro de referência
          <input
            type="file"
            accept=".geojson,.json,.gpx,.kml,application/geo+json,application/gpx+xml,application/vnd.google-earth.kml+xml"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                if (f.size > 20 * 1024 * 1024) throw new Error('Ficheiro grande demais (máximo 20 MB).');
                run(`ficheiro "${f.name}"`, parseReferenceLine(await f.text(), f.name));
              } catch (x) {
                setErr((x as Error).message);
              }
            }}
          />
        </label>
        {err && <p className="text-amber-300">{err}</p>}
        {res && (
          <div className="space-y-0.5 rounded border border-slate-700 p-2 text-slate-200">
            <p className="font-semibold">Comparado com: {res.name}</p>
            {referenceSummary(res.r).map((t, i) => (
              <p key={i}>{t}</p>
            ))}
            <p className="text-[11px] text-slate-400">A precisão declarada pelo aparelho não entra aqui: é a distância medida à referência.</p>
            <button className={`${btn} bg-slate-700 text-slate-100 hover:bg-slate-600`} onClick={download}>
              Descarregar resultados (CSV)
            </button>
          </div>
        )}
      </div>
    </details>
  );
}
