import { Suspense, lazy, useState } from 'react';
import { usePkStore } from './pkStore';
import { QualityBadge } from './PkInfo';
import DatasetList from './DatasetList';
import { STATE_COLOR } from './pkEngine';
import { AXIS_COLOR } from '../../map/pkLayer';
// a janela de importação (leitores de Shapefile/KML/CSV) só é descarregada quando é aberta
const ImportDialog = lazy(() => import('./ImportDialog'));

/** Secção do painel lateral: camada de PK, conjuntos de dados e importação. */
export default function PkPanel() {
  const { datasets, refs, report, status, error, showTicks, showMarkers, showAxes, tickMinZoom, useOsm, setPrefs } = usePkStore();
  const [importing, setImporting] = useState(false);
  const [showWarnings, setShowWarnings] = useState(false);

  return (
    <section>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Pontos quilométricos (PK)</h3>

      <label className="flex cursor-pointer items-start gap-2 rounded px-2 py-1 hover:bg-slate-800">
        <input type="checkbox" checked={showTicks} onChange={(e) => setPrefs({ showTicks: e.target.checked })} className="mt-0.5 accent-sky-500" />
        <span className="text-sm text-slate-100">Marcas de PK a cada 100 m</span>
      </label>
      {showTicks && (
        <label className="flex items-center gap-2 px-2 py-1 pl-8 text-xs text-slate-400">
          Visíveis a partir do zoom
          <select value={tickMinZoom} onChange={(e) => setPrefs({ tickMinZoom: Number(e.target.value) })} className="rounded border border-slate-600 bg-slate-800 px-1 text-slate-100">
            {[12, 13, 14, 15, 16].map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex cursor-pointer items-start gap-2 rounded px-2 py-1 hover:bg-slate-800">
        <input type="checkbox" checked={showMarkers} onChange={(e) => setPrefs({ showMarkers: e.target.checked })} className="mt-0.5 accent-sky-500" />
        <span className="text-sm text-slate-100">Referências observadas e marcos (importados e OpenStreetMap)</span>
      </label>
      {datasets.some((d) => d.axisCount > 0) && (
        <label className="flex cursor-pointer items-start gap-2 rounded px-2 py-1 hover:bg-slate-800">
          <input type="checkbox" checked={showAxes} onChange={(e) => setPrefs({ showAxes: e.target.checked })} className="mt-0.5 accent-sky-500" />
          <span className="text-sm text-slate-100">Eixos importados</span>
        </label>
      )}
      {showTicks && (
        <p className="px-2 text-[11px] text-slate-400">
          {(
            [
              ['#16a34a', 'PK oficial'],
              ['#f97316', 'não oficial'],
              [STATE_COLOR.recalibrado, 'recalibrado'],
              ['#f59e0b', 'confirmado, por validar'],
              [STATE_COLOR.confirmado, 'confirmado e validado'],
              ...(datasets.some((d) => d.axisCount > 0) ? [[AXIS_COLOR, 'eixo importado']] : []),
            ] as [string, string][]
          ).map(([c, t]) => (
            <span key={t} className="mr-2 whitespace-nowrap">
              <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: c }} />
              {t}
            </span>
          ))}
        </p>
      )}

      <div className="mt-2 rounded border border-orange-800/60 px-2 py-1.5">
        <label className="flex cursor-pointer items-start gap-2">
          <input type="checkbox" checked={useOsm} onChange={(e) => setPrefs({ useOsm: e.target.checked })} className="mt-0.5 accent-orange-500" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-slate-100">Marcos quilométricos do OpenStreetMap</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
              <QualityBadge quality="nao-oficial" />
              {useOsm && report?.osm
                ? `${report.osm.used}/${report.osm.markers} marcos usados · ≈ ${Math.round(report.osm.km).toLocaleString('pt-PT')} km com PK em ${report.osm.roads} estradas`
                : 'desligado'}
            </span>
            <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">
              Dados comunitários lidos dos marcos no terreno (sobretudo autoestradas). PK calculado só entre marcos, nunca extrapolado. Basta registar um PK (botão PK) para a ferramenta recalcular os troços à volta: substitui o marco OSM do mesmo quilómetro e prolonga a cobertura.
              {useOsm && report?.osm && report.osm.observedUsed > 0 && ` Neste momento: ${report.osm.observedUsed} referência(s) sua(s) em uso, ${report.osm.replaced} marco(s) OSM substituído(s).`}
              {report?.osm?.osmTimestamp && ` Dados de ${new Date(report.osm.osmTimestamp).toLocaleDateString('pt-PT')}.`} © contribuidores OpenStreetMap (ODbL).
            </span>
          </span>
        </label>
      </div>

      <div className="mt-2 space-y-1">
        {status === 'loading' && <p className="px-2 text-xs text-slate-400">A preparar dados de PK…</p>}
        {status === 'error' && <p className="px-2 text-xs text-red-400">{error}</p>}
        {datasets.length === 0 && refs.length === 0 && !(useOsm && report?.osm) && status !== 'loading' && (
          <p className="rounded border border-amber-700/60 bg-amber-950/40 px-2 py-1.5 text-[11px] leading-snug text-amber-200">
            Sem dados de PK. Os dados abertos da IP não incluem PK. Registe referências observadas (botão PK na barra do mapa), ative os marcos do OpenStreetMap ou importe dados autorizados.
          </p>
        )}
        {refs.length > 0 && (
          <p className="px-2 text-xs text-slate-400">
            {refs.length} referência(s) observada(s) — gestão no separador PK.
          </p>
        )}
        <DatasetList />
        {report && datasets.length > 0 && (
          <p className="px-2 text-[11px] text-slate-400">
            {report.routes} eixo(s) calibrado(s) · {report.markersUsed}/{report.markersTotal} marcos usados
          </p>
        )}
        {report && report.warnings.length > 0 && (
          <div className="px-2 text-[11px]">
            <button className="text-amber-300 hover:underline" onClick={() => setShowWarnings((v) => !v)}>
              {report.warnings.length} aviso(s) de calibração {showWarnings ? '▴' : '▾'}
            </button>
            {showWarnings && (
              <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-4 text-amber-200/90">
                {report.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <button onClick={() => setImporting(true)} className="mt-1 w-full rounded border border-sky-700 py-1.5 text-sm text-sky-300 hover:bg-sky-950">
          Importar eixos e PK…
        </button>
      </div>
      {importing && (
        <Suspense fallback={null}>
          <ImportDialog onClose={() => setImporting(false)} />
        </Suspense>
      )}
    </section>
  );
}
