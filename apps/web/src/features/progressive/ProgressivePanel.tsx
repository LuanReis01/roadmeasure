/** E10 — Progressiva: medições e elementos de uma estrada entre dois PK (separador Medições). */
import { useMemo, useState } from 'react';
import { formatPk, parsePkValue } from '@roadmeasure/geo';
import { useMeasureStore } from '../measure/measureStore';
import { useElementStore } from '../elements/elementStore';
import { usePkStore } from '../pk/pkStore';
import { useMapStore } from '../../store/mapStore';
import { buildProgressive, progressiveCsv, progressiveFileName, type CalibratedRange } from './progressiveModel';

const field = 'mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100';

export default function ProgressivePanel() {
  const measurements = useMeasureStore((s) => s.list);
  const elements = useElementStore((s) => s.list);
  const engine = usePkStore((s) => s.engine);
  const map = useMapStore((s) => s.map);
  const [open, setOpen] = useState(false);
  const [road, setRoad] = useState('');
  const [fromIn, setFromIn] = useState('');
  const [toIn, setToIn] = useState('');
  const [limit, setLimit] = useState(300);

  const roads = useMemo(
    () =>
      [...new Set([...measurements.filter((m) => !m.deletedAt).map((m) => m.road), ...elements.filter((e) => !e.archivedAt).map((e) => e.road)].filter((r): r is string => !!r).map((r) => r.toUpperCase()))].sort((a, b) =>
        a.localeCompare(b, 'pt', { numeric: true }),
      ),
    [measurements, elements],
  );
  const from = parsePkValue(fromIn);
  const to = parsePkValue(toIn);
  const invalid = (fromIn.trim() && from == null) || (toIn.trim() && to == null);

  const calibrated: CalibratedRange[] = useMemo(() => (engine && road ? engine.routes.filter((r) => r.road.toUpperCase() === road).map((r) => ({ pkMin: r.pkMin, pkMax: r.pkMax, quality: r.quality })) : []), [engine, road]);

  // Sem PK escritos: usa a extensão dos itens da estrada
  const extent = useMemo(() => {
    const pks = [
      ...measurements.filter((m) => !m.deletedAt && m.road?.toUpperCase() === road).flatMap((m) => [m.pkStart, m.pkEnd]),
      ...elements.filter((e) => !e.archivedAt && e.road?.toUpperCase() === road).flatMap((e) => [e.pk, e.pkEnd]),
    ].filter((v): v is number => v != null);
    return pks.length ? { a: Math.min(...pks), b: Math.max(...pks) } : null;
  }, [measurements, elements, road]);

  const a = from ?? extent?.a ?? null;
  const b = to ?? extent?.b ?? null;
  const prog = useMemo(() => (road && a != null && b != null && !invalid ? buildProgressive({ road, from: a, to: b }, measurements, elements, calibrated) : null), [road, a, b, invalid, measurements, elements, calibrated]);

  function download() {
    if (!prog) return;
    const url = URL.createObjectURL(new Blob([progressiveCsv(prog)], { type: 'text/csv;charset=utf-8' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: progressiveFileName(prog) });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function showOnMap() {
    if (!prog || !map || !engine) return;
    const s = engine.slicePk(prog.road, prog.from, prog.to);
    if (!s || !s.coords.length) return;
    const xs = s.coords.map((c) => c[0]);
    const ys = s.coords.map((c) => c[1]);
    map.fitBounds(
      [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ],
      { padding: 40, maxZoom: 18 },
    );
  }

  const len = prog ? prog.to - prog.from : 0;
  const pct = (v: number) => (len > 0 ? `${((v - prog!.from) / len) * 100}%` : '0%');

  return (
    <div className="rounded border border-slate-700 p-2">
      <button className="flex w-full items-center text-left text-xs font-semibold text-slate-200" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Progressiva (entre PK)
        <span className="ml-auto text-slate-500">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2 text-xs">
          <label className="block text-slate-400">
            Estrada
            <select value={road} onChange={(e) => setRoad(e.target.value)} className={field}>
              <option value="">Escolher…</option>
              {roads.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-slate-400">
              PK de
              <input className={field} value={fromIn} onChange={(e) => setFromIn(e.target.value)} placeholder={extent ? formatPk(extent.a) : 'ex.: 12+000'} />
            </label>
            <label className="block text-slate-400">
              até
              <input className={field} value={toIn} onChange={(e) => setToIn(e.target.value)} placeholder={extent ? formatPk(extent.b) : 'ex.: 14+500'} />
            </label>
          </div>
          {invalid && <p className="text-red-300">PK inválido (ex.: 12+350).</p>}
          {roads.length === 0 && <p className="text-slate-400">Ainda não há medições nem elementos com estrada e PK.</p>}
          {prog && (
            <>
              <div>
                <p className="text-slate-300">
                  {prog.road} · PK {formatPk(prog.from)} a {formatPk(prog.to)} ({Math.round(len)} m) · cobertura por medições {(prog.coverage * 100).toFixed(0)} %
                </p>
                <div className="relative mt-1 h-3 overflow-hidden rounded bg-slate-800" title="Verde: com medições · vermelho: sem medições · amarelo: sem referência calibrada" aria-hidden>
                  {prog.uncalibrated.map((g, i) => (
                    <span key={`u${i}`} className="absolute inset-y-0 bg-amber-500/40" style={{ left: pct(g.a), width: `${((g.b - g.a) / len) * 100}%` }} />
                  ))}
                  {prog.gaps.map((g, i) => (
                    <span key={`g${i}`} className="absolute bottom-0 h-1 bg-red-500" style={{ left: pct(g.a), width: `${((g.b - g.a) / len) * 100}%` }} />
                  ))}
                  {prog.items
                    .filter((it) => it.kind === 'medicao' && it.pkB > it.pkA)
                    .map((it) => (
                      <span key={it.id} className="absolute top-0 h-1.5 bg-emerald-500" style={{ left: pct(Math.max(it.pkA, prog.from)), width: `${((Math.min(it.pkB, prog.to) - Math.max(it.pkA, prog.from)) / len) * 100}%` }} />
                    ))}
                  {prog.items
                    .filter((it) => it.kind === 'elemento')
                    .map((it) => (
                      <span key={it.id} className="absolute bottom-0 h-3 w-0.5 bg-sky-300" style={{ left: pct(Math.min(Math.max(it.pkA, prog.from), prog.to)) }} />
                    ))}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {prog.totals.measurements} medição(ões): {prog.totals.lengthM.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} m
                  {prog.totals.areaM2 > 0 && `, ${prog.totals.areaM2.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} m²`}
                  {prog.totals.units > 0 && `, ${prog.totals.units} un`} · {prog.totals.elements} elemento(s)
                  {prog.totals.byCategory.length > 0 && ` (${prog.totals.byCategory.map((c) => `${c.category} ${c.count}`).join(', ')})`}
                </p>
              </div>
              {prog.warnings.length > 0 && (
                <ul className="space-y-0.5 rounded border border-amber-800/60 bg-amber-950/30 p-1.5 text-[11px] text-amber-200">
                  {prog.warnings.map((w, i) => (
                    <li key={i}>⚠ {w}</li>
                  ))}
                </ul>
              )}
              <ol className="max-h-72 space-y-0.5 overflow-auto">
                {prog.items.slice(0, limit).map((it) => (
                  <li key={it.kind + it.id}>
                    <button
                      className="w-full rounded px-1 py-0.5 text-left hover:bg-slate-800"
                      onClick={() => (it.kind === 'medicao' ? useMeasureStore.getState().select(it.id) : useElementStore.getState().select(it.id))}
                    >
                      <span className="font-mono text-slate-300">{it.pkA === it.pkB ? formatPk(it.pkA) : `${formatPk(it.pkA)}–${formatPk(it.pkB)}`}</span>{' '}
                      <span className={it.kind === 'medicao' ? 'text-emerald-300' : 'text-sky-300'}>{it.label}</span>
                      {it.quantity && <span className="text-slate-400"> · {it.quantity}</span>}
                      <span className="block text-[10px] text-slate-500">
                        {it.detail} · PK {it.pkNote}
                        {it.warnings.length > 0 && <span className="text-amber-300"> · {it.warnings.join(' ')}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              {prog.items.length > limit && (
                <button className="w-full rounded border border-slate-700 py-1 text-slate-300 hover:bg-slate-800" onClick={() => setLimit((l) => l + 300)}>
                  Mostrar mais (faltam {prog.items.length - limit}; o CSV tem todos)
                </button>
              )}
              <div className="flex gap-2">
                <button className="rounded border border-slate-600 px-2 py-1 hover:bg-slate-700" onClick={download} disabled={!prog.items.length}>
                  Descarregar CSV
                </button>
                {engine && map && (
                  <button className="rounded border border-slate-600 px-2 py-1 hover:bg-slate-700" onClick={showOnMap}>
                    Ver no mapa
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500">Cada PK mostra a sua proveniência (calculado, estimado ou indicado); nenhum é apresentado como valor oficial.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
