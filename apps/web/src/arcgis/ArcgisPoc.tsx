import { useEffect, useMemo, useRef, useState } from 'react';
import { Route, calibrateReferences, chainLines, formatArea, formatLength, formatPk, normalizeRoadRef, primaryAxes, type LonLat, type RefCalibration } from '@roadmeasure/geo';
import { loadRrnData, type RrnData } from '../features/pk/rrnData';
import { listReferences } from '../features/pk/refsDb';
import { toObserved, type PkReference } from '../features/pk/refsModel';
import { BASEMAPS, PocMap, enableEsriBasemaps, measuredToGeoJSON, type BasemapId, type Measured } from './pocMap';
import { loadArcgisOperators } from '../features/arcgis/lrArcgis';
import { runComparison, type CompareResult } from '../features/arcgis/lrCompare';
import { buildCases } from '../features/arcgis/compareCases';
import ImportAxes from './ImportAxes';

const h2 = 'mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400';
const btn = 'rounded border border-slate-600 px-2 py-1 text-slate-100 hover:bg-slate-700 disabled:opacity-40';

function download(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Prova de conceito ArcGIS — página experimental. Não altera nem substitui a aplicação principal. */
export default function ArcgisPoc() {
  const el = useRef<HTMLDivElement>(null);
  const poc = useRef<PocMap | null>(null);
  const [status, setStatus] = useState('A iniciar o ArcGIS Maps SDK…');
  const [basemap, setBasemap] = useState<BasemapId>('dgt-ortos2021');
  const [esri, setEsri] = useState<{ ok: boolean; message: string } | null>(null);
  const [rrn, setRrn] = useState<RrnData | null>(null);
  const [refs, setRefs] = useState<PkReference[]>([]);
  const [road, setRoad] = useState<{ ref: string; attrs: Record<string, unknown> | null } | null>(null);
  const [roadQuery, setRoadQuery] = useState('');
  const [gps, setGps] = useState<{ lonLat: LonLat; accuracy: number } | null>(null);
  const [measured, setMeasured] = useState<Measured[]>([]);
  const [cmp, setCmp] = useState<CompareResult[] | null>(null);
  const [cmpBusy, setCmpBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const p = new PocMap(el.current, {
      onRoadClick: (attrs) => {
        const ref = attrs?.ref ? String(attrs.ref) : '';
        if (ref && attrs?.cls !== 'RAMO') setRoad({ ref, attrs });
      },
      onMeasured: (m) => setMeasured((list) => [...list.filter((x) => x.id !== m.id), m]),
      onLocate: setGps,
      onError: setError,
    });
    poc.current = p;
    (window as unknown as { __poc: PocMap }).__poc = p;
    p.ready().then(
      () => setStatus('Mapa ArcGIS pronto.'),
      (e) => setStatus(`Erro ao iniciar o mapa: ${(e as Error).message}`),
    );
    void loadRrnData().then(setRrn, (e) => setError((e as Error).message));
    void listReferences().then(setRefs, () => setRefs([]));
    return () => p.destroy();
  }, []);

  // calibração com o motor RoadMeasure (o ArcGIS só desenha o resultado)
  const calib: RefCalibration | null = useMemo(() => (rrn ? calibrateReferences(rrn.roadLines, refs.map(toObserved)) : null), [rrn, refs]);

  const roadInfo = useMemo(() => {
    if (!road || !rrn) return null;
    const lines = rrn.roadLines.get(road.ref) ?? [];
    const { axes, twins } = primaryAxes(chainLines(lines).map((c) => new Route(c)));
    const myRefs = refs.filter((r) => r.road === road.ref);
    const runs = calib?.runs.filter((r) => r.road === road.ref) ?? [];
    const ticks = runs.flatMap((r) => r.route.ticks(100).map((t) => ({ lonLat: t.point, label: formatPk(t.pk), major: Math.round(t.pk) % 1000 === 0 })));
    return { axes, twins: twins.reduce((s, t) => s + t.length, 0), myRefs, runs, ticks };
  }, [road, rrn, refs, calib]);

  useEffect(() => {
    const p = poc.current;
    if (!p || !roadInfo) return;
    p.showRoad(roadInfo.axes.map((a) => a.coords as LonLat[]));
    p.showPk(
      roadInfo.myRefs.map((r) => ({ lonLat: [r.lon, r.lat], label: `${r.road} ${formatPk(r.pk)}`, status: r.status })),
      roadInfo.ticks,
    );
  }, [roadInfo]);

  const chooseBasemap = async (id: BasemapId) => {
    const def = BASEMAPS.find((b) => b.id === id)!;
    if (def.esri && !esri?.ok) {
      const r = await enableEsriBasemaps();
      setEsri(r);
      if (!r.ok) return;
    }
    setBasemap(id);
    poc.current?.setBasemap(id);
  };

  const runCmp = async () => {
    if (!rrn) return;
    setCmpBusy(true);
    try {
      await loadArcgisOperators();
      setCmp(buildCases(rrn.roadLines).map((c) => runComparison(c)));
    } catch (e) {
      setError((e as Error).message);
    }
    setCmpBusy(false);
  };

  const fmtCoord = (p: LonLat) => `${p[1].toFixed(6)}, ${p[0].toFixed(6)}`;
  const gpsPk = useMemo(() => {
    if (!gps || !calib) return null;
    for (const run of calib.runs) {
      const r = run.route.locate(gps.lonLat);
      if (!r.extrapolated && r.offset <= Math.max(30, gps.accuracy * 1.5)) return `${run.road} ${formatPk(r.pk)} (calc.)`;
    }
    return null;
  }, [gps, calib]);

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-amber-600 bg-slate-900 px-3 text-sm">
        <span className="font-semibold">RoadMeasure</span>
        <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-950">Experimental · ArcGIS</span>
        <span className="hidden text-xs text-slate-400 sm:inline">Prova de conceito — não substitui o mapa principal</span>
        <a href="/" className="ml-auto text-xs text-sky-300 hover:underline">
          ← Aplicação principal
        </a>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="w-80 shrink-0 space-y-4 overflow-y-auto border-r border-slate-700 p-3 text-xs">
          <p className="text-slate-400">{status}</p>
          {error && <p className="text-red-300">{error}</p>}

          <section>
            <h2 className={h2}>1 · Mapa base</h2>
            <select value={basemap} onChange={(e) => void chooseBasemap(e.target.value as BasemapId)} className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1" aria-label="Mapa base">
              {BASEMAPS.map((b) => (
                <option key={b.id} value={b.id}>
                  [{b.kind}] {b.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-slate-500">{BASEMAPS.find((b) => b.id === basemap)?.note}</p>
            {esri && <p className={esri.ok ? 'text-green-300' : 'text-amber-300'}>Esri: {esri.message}</p>}
          </section>

          <section>
            <h2 className={h2}>2–5 · Rede rodoviária e PK</h2>
            <p className="text-slate-400">Clique numa estrada no mapa ou escreva a designação.</p>
            <form
              className="mt-1 flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                const r = normalizeRoadRef(roadQuery);
                if (r && rrn?.roadLines.has(r)) setRoad({ ref: r, attrs: null });
                else setError(`Estrada "${roadQuery}" não encontrada na RRN.`);
              }}
            >
              <input value={roadQuery} onChange={(e) => setRoadQuery(e.target.value)} placeholder="A25" className="flex-1 rounded border border-slate-600 bg-slate-800 px-2 py-1" aria-label="Estrada" />
              <button className={btn}>Selecionar</button>
            </form>
            {road && roadInfo && (
              <div className="mt-2 space-y-1 rounded border border-cyan-800 p-2">
                <p className="text-sm font-semibold text-cyan-200">{road.ref}</p>
                {road.attrs && <p className="text-slate-400">{String(road.attrs.cat ?? '')} · {String(road.attrs.distrito ?? '')}</p>}
                <p>
                  Eixos: {roadInfo.axes.length} principais ({formatLength(roadInfo.axes.reduce((s, a) => s + a.length, 0))}) + {roadInfo.twins} faixas gémeas
                </p>
                <p>
                  Referências observadas: {roadInfo.myRefs.length} · troços calibrados: {roadInfo.runs.length} · PK calculados: {roadInfo.ticks.length}
                </p>
                {roadInfo.runs.map((r, i) => (
                  <p key={i} className="text-slate-300">
                    {formatPk(r.route.pkMin)} → {formatPk(r.route.pkMax)} (calculado pelo motor RoadMeasure)
                  </p>
                ))}
                {!roadInfo.myRefs.length && <p className="text-amber-300">Sem referências PK registadas para esta estrada (registe-as na aplicação principal).</p>}
              </div>
            )}
          </section>

          <section>
            <h2 className={h2}>6 · GPS</h2>
            <p className="text-slate-400">Use o botão de localização do mapa (canto superior esquerdo).</p>
            {gps && (
              <p className="mt-1">
                {fmtCoord(gps.lonLat)} · ± {gps.accuracy.toFixed(1)} m{gpsPk ? ` · ${gpsPk}` : ''}
              </p>
            )}
          </section>

          <section>
            <h2 className={h2}>7–10 · Desenhar, medir e exportar</h2>
            <div className="flex flex-wrap gap-1.5">
              <button className={btn} onClick={() => poc.current?.draw('polyline')}>
                Desenhar linha
              </button>
              <button className={btn} onClick={() => poc.current?.draw('polygon')}>
                Desenhar polígono
              </button>
              <button className={btn} disabled={!measured.length} onClick={() => download(JSON.stringify(measuredToGeoJSON(measured), null, 1), 'roadmeasure-arcgis-poc.geojson', 'application/geo+json')}>
                Exportar GeoJSON
              </button>
            </div>
            <p className="mt-1 text-slate-500">Clique para adicionar vértices; duplo clique termina.</p>
            {measured.length > 0 && (
              <table className="mt-2 w-full text-left">
                <thead className="text-slate-500">
                  <tr>
                    <th className="font-normal">#</th>
                    <th className="font-normal">RoadMeasure</th>
                    <th className="font-normal">ArcGIS</th>
                    <th className="font-normal">Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {measured.flatMap((m) => {
                    const rows = [
                      { k: m.kind === 'linha' ? 'comp.' : 'perím.', a: m.roadmeasure.length, b: m.arcgis.length, f: formatLength },
                      ...(m.kind === 'area' ? [{ k: 'área', a: m.roadmeasure.area, b: m.arcgis.area, f: formatArea }] : []),
                    ];
                    return rows.map((r) => (
                      <tr key={m.id + r.k} data-testid="measure-row">
                        <td className="pr-1 text-slate-400">
                          {m.id} {r.k}
                        </td>
                        <td className="pr-1">{r.f(r.a)}</td>
                        <td className="pr-1">{r.f(r.b)}</td>
                        <td>{(r.b - r.a).toExponential(1)}</td>
                      </tr>
                    ));
                  })}
                </tbody>
              </table>
            )}
          </section>

          <ImportAxes poc={() => poc.current} />

          <section>
            <h2 className={h2}>Comparação dos motores de PK</h2>
            <p className="text-slate-400">Mesmo eixo real (A25) e mesmas referências fictícias nos dois motores.</p>
            <button className={`${btn} mt-1`} disabled={!rrn || cmpBusy} onClick={() => void runCmp()}>
              {cmpBusy ? 'A calcular…' : 'Executar comparação'}
            </button>
            {cmp?.map((c) => (
              <details key={c.caseId} className="mt-2" open={c.caseId === 'crescente'}>
                <summary className="cursor-pointer">
                  {c.title} — máx. ΔPK {c.maxPkDiff.toFixed(3)} m · Δposição {c.maxPosDiff.toFixed(3)} m
                </summary>
                <table className="mt-1 w-full text-left text-[10px]">
                  <tbody>
                    {c.rows.map((r, i) => (
                      <tr key={i} className={r.ok ? '' : 'text-amber-300'}>
                        <td className="pr-1 align-top">{r.check}</td>
                        <td className="pr-1 align-top">{r.a}</td>
                        <td className="pr-1 align-top">{r.b}</td>
                        <td className="align-top">
                          {r.diff}
                          {r.note ? ` — ${r.note}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            ))}
          </section>
        </aside>
        <main className="relative min-w-0 flex-1">
          <div ref={el} className="absolute inset-0" />
        </main>
      </div>
    </div>
  );
}
