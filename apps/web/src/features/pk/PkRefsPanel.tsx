import { Suspense, lazy, useMemo, useRef, useState } from 'react';
import { formatLength, formatPk, normalizeRoadRef, parsePkValue, type RefStatus } from '@roadmeasure/geo';
import { useMapStore } from '../../store/mapStore';
import { usePkStore } from './pkStore';
import { useRefUi } from './refUiStore';
import RefDetail, { StatusBadge } from './RefDetail';
import CalibrationList from './CalibrationList';
const ImportDialog = lazy(() => import('./ImportDialog')); // carregada só quando é aberta
import { exportPackage, importPackage } from './refsDb';
import { setUserName, userName } from './identity';
import { calculatedToGeoJSON, download, refsToCsv, refsToGeoJSON } from './refsExport';
import { CALIB_COLOR, CALIB_LABEL } from './pkEngine';
import type { SyncPackage } from './refsModel';

const input = 'rounded border border-slate-600 bg-slate-800 px-2 py-1 text-xs text-slate-100';
const h3 = 'mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400';
const km = (m: number) => (m / 1000).toLocaleString('pt-PT', { maximumFractionDigits: 1 });
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

function fitTo(points: [number, number][]) {
  const map = useMapStore.getState().map;
  if (!map || !points.length) return;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 60, maxZoom: 17, duration: 800 });
}

/** Painel de gestão da base de referências de PK observadas. */
export default function PkRefsPanel() {
  const refs = usePkStore((s) => s.refs);
  const engine = usePkStore((s) => s.engine);
  const refresh = usePkStore((s) => s.refresh);
  const setPrefs = usePkStore((s) => s.setPrefs);
  const selected = useRefUi((s) => s.selectedRefId);
  const selectRef = useRefUi((s) => s.selectRef);
  const [user, setUser] = useState(userName());
  const [road, setRoad] = useState('');
  const [pkFrom, setPkFrom] = useState('');
  const [pkTo, setPkTo] = useState('');
  const [status, setStatus] = useState<RefStatus | 'todas' | 'problemas' | 'conflitos'>('todas');
  const [importing, setImporting] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const issuesOf = (id: string) => engine?.issuesByRef.get(id) ?? [];
  const roads = useMemo(() => [...new Set(refs.map((r) => r.road))].sort((a, b) => a.localeCompare(b, 'pt', { numeric: true })), [refs]);

  const filtered = useMemo(() => {
    const a = parsePkValue(pkFrom, 'km');
    const b = parsePkValue(pkTo, 'km');
    return refs
      .filter((r) => !road || r.road === road)
      .filter((r) => a === null || r.pk >= a)
      .filter((r) => b === null || r.pk <= b)
      .filter((r) =>
        status === 'todas' ? true : status === 'problemas' ? issuesOf(r.id).length > 0 : status === 'conflitos' ? !!r.conflict : r.status === status,
      )
      .sort((x, y) => x.road.localeCompare(y.road, 'pt', { numeric: true }) || x.pk - y.pk);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs, road, pkFrom, pkTo, status, engine]);

  const counts = useMemo(
    () => ({
      total: refs.length,
      validada: refs.filter((r) => r.status === 'validada').length,
      porValidar: refs.filter((r) => r.status === 'por-validar').length,
      rejeitada: refs.filter((r) => r.status === 'rejeitada').length,
      problemas: refs.filter((r) => (engine?.issuesByRef.get(r.id) ?? []).length > 0).length,
      conflitos: refs.filter((r) => r.conflict).length,
    }),
    [refs, engine],
  );

  const coverage = (engine?.refCalib.coverage ?? []).slice().sort((a, b) => a.road.localeCompare(b.road, 'pt', { numeric: true }));
  const roadCov = road ? coverage.find((c) => c.road === road) : null;
  const runs = road ? (engine?.refCalib.runs ?? []).filter((r) => r.road === road) : [];

  async function onSyncFile(f: File | undefined) {
    if (!f) return;
    setSyncMsg(null);
    try {
      const pkg = JSON.parse(await f.text()) as SyncPackage;
      const r = await importPackage(pkg);
      await refresh();
      setSyncMsg(`Pacote de ${pkg.user || 'outro utilizador'}: ${r.added} novas, ${r.updated} atualizadas, ${r.unchanged} sem alterações, ${r.conflicts} conflito(s) a decidir.`);
    } catch (e) {
      setSyncMsg(`Erro: ${(e as Error).message}`);
    }
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <section className="space-y-4 text-xs">
      <div className="space-y-2">
        <label className="block text-slate-400">
          Utilizador responsável (neste dispositivo)
          <div className="mt-0.5 flex gap-1.5">
            <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="Nome" className={`${input} flex-1`} />
            {user.trim() !== userName() && (
              <button className="rounded bg-slate-700 px-2 text-slate-100 hover:bg-slate-600" onClick={() => setUserName(user)}>
                Guardar
              </button>
            )}
          </div>
        </label>
        <button className="w-full rounded bg-cyan-700 py-2 text-sm font-semibold text-white hover:bg-cyan-600" onClick={() => useRefUi.getState().openRegister()}>
          ◆ Registar referência PK
        </button>
        <p className="text-slate-400">
          {counts.total} referências · {counts.validada} validadas · {counts.porValidar} por validar · {counts.rejeitada} rejeitadas
          {counts.problemas ? <span className="text-amber-300"> · {counts.problemas} com problemas</span> : null}
          {counts.conflitos ? <span className="text-amber-300"> · {counts.conflitos} conflitos</span> : null}
        </p>
        <p className="text-[11px] text-slate-500">
          Legenda: <span className="text-cyan-300">◆ observado</span> (registado no terreno/IPKm) · <span className="text-slate-300">• calculado</span> (interpolado entre referências, a cada 100 m).
        </p>
      </div>

      <CalibrationList road={road} />

      {coverage.length > 0 && (
        <div>
          <h3 className={h3}>Cobertura por estrada</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="text-slate-500">
                <tr>
                  <th className="pr-1 font-normal">Estrada</th>
                  <th className="pr-1 text-right font-normal" title="Referências registadas / usadas no cálculo">Ref.</th>
                  <th className="pr-1 text-right font-normal" title="Extensão com PK calculado (km)">Calib.</th>
                  <th className="pr-1 text-right font-normal" title="Extensão sem referências (km)">Sem</th>
                  <th className="pr-1 text-right font-normal">%</th>
                  <th className="text-right font-normal" title="Referências com problemas">⚠</th>
                </tr>
              </thead>
              <tbody>
                {coverage.map((c) => (
                  <tr key={c.road} className={`cursor-pointer hover:bg-slate-800 ${road === c.road ? 'bg-slate-800' : ''}`} onClick={() => setRoad(road === c.road ? '' : c.road)}>
                    <td className="pr-1 font-semibold text-slate-100">{c.road}</td>
                    <td className="pr-1 text-right text-slate-200">
                      {c.refs}/{c.used}
                    </td>
                    <td className="pr-1 text-right text-slate-200">{km(c.calibrated)}</td>
                    <td className="pr-1 text-right text-slate-400">{km(c.uncalibrated)}</td>
                    <td className="pr-1 text-right text-slate-200">{c.percent.toFixed(1)}</td>
                    <td className={`text-right ${c.withIssues ? 'text-amber-300' : 'text-slate-500'}`}>{c.withIssues}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {roadCov && engine && (
        <div className="space-y-1.5 rounded border border-slate-700 p-2">
          <h3 className={h3}>{roadCov.road} — calibração</h3>
          <p className="text-slate-300">
            Extensão total {km(roadCov.length)} km · calibrada {km(roadCov.calibrated)} km ({roadCov.percent.toFixed(1)} %)
          </p>
          {roadCov.spacings.length > 0 && (
            <p className="text-slate-400">
              Distância entre referências consecutivas: {roadCov.spacings.map((s) => formatLength(s)).join(' · ')}
            </p>
          )}
          {runs.map((r, i) => (
            <div key={i} className="text-slate-300">
              PK calculados {formatPk(r.route.pkMin)} → {formatPk(r.route.pkMax)} ({r.route.ticks(100).length} marcas de 100 m) ·{' '}
              {r.segments.map((s, k) => (
                <span key={k} style={{ color: CALIB_COLOR[s.quality] }}>
                  {CALIB_LABEL[s.quality]}
                  {k < r.segments.length - 1 ? ', ' : ''}
                </span>
              ))}
            </div>
          ))}
          {engine.refCalib.segments.filter((s) => s.road === roadCov.road && s.broken).map((s, i) => (
            <p key={`b${i}`} className="text-red-300">
              Não interpolado {formatPk(s.pkFrom)} → {formatPk(s.pkTo)} (escala {s.ratio.toFixed(2)}) — validar as referências.
            </p>
          ))}
          <details>
            <summary className="cursor-pointer text-slate-400">Troços sem calibração ({roadCov.gaps.length})</summary>
            <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto">
              {roadCov.gaps.map((g, i) => (
                <li key={i} className="flex items-center gap-2 text-slate-400">
                  Eixo {g.axis + 1}: {formatLength(g.length)}
                  <button
                    className="ml-auto text-sky-300 hover:underline"
                    onClick={() => {
                      const ax = engine.refCalib.axes.get(roadCov.road)?.[g.axis];
                      if (ax) fitTo(ax.slice(g.from, g.to) as [number, number][]);
                    }}
                  >
                    ver
                  </button>
                </li>
              ))}
            </ul>
          </details>
          <button
            className="text-sky-300 hover:underline"
            onClick={() => download(JSON.stringify(calculatedToGeoJSON(engine, roadCov.road), null, 1), `pk-calculados-${roadCov.road}-${stamp()}.geojson`, 'application/geo+json')}
          >
            Exportar PK calculados da {roadCov.road} (GeoJSON)
          </button>
        </div>
      )}

      <div>
        <h3 className={h3}>Referências</h3>
        <div className="mb-2 grid grid-cols-3 gap-1.5">
          <select value={road} onChange={(e) => setRoad(e.target.value)} className={input} aria-label="Filtrar por estrada">
            <option value="">Todas</option>
            {roads.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <input value={pkFrom} onChange={(e) => setPkFrom(e.target.value)} placeholder="PK de" aria-label="PK de" className={`${input} font-mono`} />
          <input value={pkTo} onChange={(e) => setPkTo(e.target.value)} placeholder="PK até" aria-label="PK até" className={`${input} font-mono`} />
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={`${input} col-span-2`} aria-label="Filtrar por estado">
            <option value="todas">Todos os estados</option>
            <option value="por-validar">Por validar</option>
            <option value="validada">Validadas</option>
            <option value="rejeitada">Rejeitadas</option>
            <option value="problemas">Com problemas</option>
            <option value="conflitos">Com conflito</option>
          </select>
          <button
            className="rounded border border-slate-600 text-slate-200 hover:bg-slate-700"
            onClick={() => {
              setPrefs({ showMarkers: true });
              fitTo(filtered.map((r) => [r.lon, r.lat]));
            }}
            disabled={!filtered.length}
          >
            Ver no mapa
          </button>
        </div>
        {filtered.length === 0 ? (
          <p className="text-slate-500">{refs.length ? 'Nenhuma referência com estes filtros.' : 'Ainda não há referências registadas.'}</p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {filtered.map((r) => {
              const is = issuesOf(r.id);
              const sev = is.some((i) => i.severity === 'erro') ? 'erro' : is.length ? 'aviso' : null;
              return (
                <li key={r.id}>
                  <button
                    onClick={() => {
                      selectRef(r.id === selected ? null : r.id);
                      useMapStore.getState().map?.flyTo({ center: [r.lon, r.lat], zoom: Math.max(useMapStore.getState().map!.getZoom(), 16) });
                    }}
                    className={`flex w-full items-center gap-2 rounded border px-2 py-1 text-left ${r.id === selected ? 'border-cyan-500 bg-cyan-950/40' : 'border-slate-700 hover:bg-slate-800'}`}
                  >
                    <span className="font-mono text-slate-100">
                      ◆ {r.road} {formatPk(r.pk)}
                    </span>
                    {sev && <span className={sev === 'erro' ? 'text-red-400' : 'text-amber-300'}>{sev === 'erro' ? '✖' : '⚠'}</span>}
                    {r.conflict && <span className="text-amber-300">⇄</span>}
                    <span className="ml-auto">
                      <StatusBadge status={r.status} />
                    </span>
                  </button>
                  {r.id === selected && (
                    <div className="mt-1 rounded border border-cyan-800 p-2">
                      <RefDetail refId={r.id} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-1.5">
        <h3 className={h3}>Exportar · importar · sincronizar</h3>
        <div className="grid grid-cols-2 gap-1.5">
          <button className="rounded border border-slate-600 py-1 text-slate-200 hover:bg-slate-700" disabled={!refs.length} onClick={() => download(refsToCsv(filtered, engine), `referencias-pk-${stamp()}.csv`, 'text/csv;charset=utf-8')}>
            CSV (filtradas)
          </button>
          <button
            className="rounded border border-slate-600 py-1 text-slate-200 hover:bg-slate-700"
            disabled={!refs.length}
            onClick={() => download(JSON.stringify(refsToGeoJSON(filtered, engine), null, 1), `referencias-pk-${stamp()}.geojson`, 'application/geo+json')}
          >
            GeoJSON (filtradas)
          </button>
          <button className="rounded border border-slate-600 py-1 text-slate-200 hover:bg-slate-700" onClick={() => setImporting(true)}>
            Importar CSV/GeoJSON/KML
          </button>
          <button
            className="rounded border border-cyan-700 py-1 text-cyan-200 hover:bg-cyan-950"
            disabled={!refs.length}
            onClick={async () => download(JSON.stringify(await exportPackage()), `sincronizacao-pk-${stamp()}.json`, 'application/json')}
          >
            Pacote de sincronização
          </button>
          <button className="col-span-2 rounded border border-cyan-700 py-1 text-cyan-200 hover:bg-cyan-950" onClick={() => fileRef.current?.click()}>
            Receber pacote de outro utilizador…
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => void onSyncFile(e.target.files?.[0])} aria-label="Pacote de sincronização" />
        </div>
        {syncMsg && <p className={syncMsg.startsWith('Erro') ? 'text-red-300' : 'text-cyan-200'}>{syncMsg}</p>}
        <p className="text-[11px] text-slate-500">
          Com sessão iniciada, as referências sincronizam-se sozinhas com a equipa. Sem conta, use a troca de pacotes (email, pasta partilhada…): as referências novas são acrescentadas, as corrigidas atualizadas e as alterações simultâneas ficam em conflito para decisão. Nada é apagado.
        </p>
      </div>
      {importing && (
        <Suspense fallback={null}>
          <ImportDialog target="refs" onClose={() => setImporting(false)} />
        </Suspense>
      )}
      {/* consulta rápida de PK calculado */}
      <PkLookup />
    </section>
  );
}

function PkLookup() {
  const engine = usePkStore((s) => s.engine);
  const [q, setQ] = useState('');
  const [res, setRes] = useState<string | null>(null);
  const go = () => {
    const m = q.trim().match(/^(\S+)\s+(?:pk\s*)?(.+)$/i);
    const road = m ? normalizeRoadRef(m[1]) : null;
    const pk = m ? parsePkValue(m[2], 'km') : null;
    if (!engine || !road || pk === null) return setRes('Use o formato "A25 12+350".');
    const hit = engine.findPk(road, pk);
    if (!hit) return setRes(`Sem PK calculado para ${road} ${formatPk(pk)}${engine.rangesFor(road).length ? ` (disponível: ${engine.rangesFor(road).join(', ')})` : ''}.`);
    useMapStore.getState().map?.flyTo({ center: hit.point, zoom: 17 });
    useMapStore.getState().setPicked({ lngLat: hit.point, maxDist: 30 });
    setRes(`${road} ${formatPk(pk)}: ${hit.point[1].toFixed(6)}, ${hit.point[0].toFixed(6)} (PK calculado).`);
  };
  return (
    <div>
      <h3 className={h3}>Consultar PK calculado</h3>
      <div className="flex gap-1.5">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder="A25 12+350" className={`${input} flex-1 font-mono`} />
        <button className="rounded bg-slate-700 px-2 text-slate-100 hover:bg-slate-600" onClick={go}>
          Ir
        </button>
      </div>
      {res && <p className="mt-1 text-slate-300">{res}</p>}
    </div>
  );
}
