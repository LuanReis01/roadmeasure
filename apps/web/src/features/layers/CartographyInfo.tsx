import { checkCartography, snapshotDate, useCartoStore } from '../../map/cartography';
import { useMapStore } from '../../store/mapStore';

const day = (iso: string) => new Date(iso).toLocaleDateString('pt-PT', { timeZone: 'UTC' });

/** Data e atualização das ruas e nomes do mapa (separador Camadas). */
export default function CartographyInfo() {
  const c = useCartoStore();
  const map = useMapStore((s) => s.map);
  const ready = useMapStore((s) => s.styleReady);
  const center = map?.getCenter();
  const snap = c.version ? snapshotDate(c.version) : null;
  return (
    <div>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Atualização do mapa</h3>
      <dl className="space-y-1.5 px-2 text-xs">
        <div>
          <dt className="text-slate-400">Ruas, estradas e nomes (OpenStreetMap)</dt>
          <dd className="text-slate-200">{snap ? `Dados de ${day(snap)} (versão semanal)` : 'Data ainda desconhecida'}</dd>
        </div>
        {c.recent && (
          <div>
            <dt className="text-slate-400">Alterações mais recentes em Portugal</dt>
            <dd className="text-slate-200">
              Até {day(c.recent.osmTimestamp)}: {(c.recent.counts.novas + c.recent.counts.alteradas).toLocaleString('pt-PT')} troços novos ou alterados
            </dd>
          </div>
        )}
        <div>
          <dt className="text-slate-400">Última verificação</dt>
          <dd className="text-slate-200" role="status">
            {c.checking ? 'A verificar…' : c.checkedAt ? new Date(c.checkedAt).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : 'Por fazer'}
            {c.updated && !c.checking && <span className="text-emerald-400"> · mapa atualizado agora</span>}
          </dd>
        </div>
      </dl>
      {c.error && <p className="mt-1 px-2 text-xs text-amber-300">{c.error}</p>}
      <label className="mt-1.5 flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 hover:bg-slate-800">
        <input type="checkbox" checked={c.showRecent} onChange={(e) => c.setShowRecent(e.target.checked)} className="mt-0.5 accent-sky-500" />
        <span>
          <span className="block text-sm text-slate-100">Mostrar alterações recentes</span>
          <span className="flex items-center gap-2 text-xs text-slate-400">
            <span className="inline-block h-1.5 w-5 rounded border border-teal-500 bg-white" /> a partir do zoom 12
          </span>
        </span>
      </label>
      <div className="mt-1 flex flex-wrap gap-2 px-2">
        <button
          disabled={!map || !ready || c.checking}
          onClick={() => map && void checkCartography(map)}
          className="rounded bg-slate-700 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-slate-600 disabled:opacity-50"
        >
          Verificar agora
        </button>
        <a
          href={center ? `https://www.openstreetmap.org/note/new#map=18/${center.lat.toFixed(5)}/${center.lng.toFixed(5)}` : 'https://www.openstreetmap.org/note/new'}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded border border-slate-600 px-2.5 py-1.5 text-xs text-sky-300 hover:bg-slate-800"
        >
          Comunicar erro ao OpenStreetMap
        </a>
      </div>
      <p className="mt-2 px-2 text-[11px] leading-snug text-slate-500">
        O mapa atualiza-se sozinho, sem instalar nada. A posição GPS é outra coisa: vem do aparelho, em tempo real. As medições e os PK guardados não mudam com o mapa.
      </p>
    </div>
  );
}
