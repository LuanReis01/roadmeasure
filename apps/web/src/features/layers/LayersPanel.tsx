import { BASE_MODES, IMAGERY } from '../../map/basemaps';
import { RRN_CLASS_COLORS } from '../../map/rrnLayer';
import { useMapStore } from '../../store/mapStore';
import PkPanel from '../pk/PkPanel';
import OfflinePanel from '../../pwa/OfflinePanel';
import ElementLayersControl from '../elements/ElementLayersControl';
import OtherSurveysControl from '../surveys/OtherSurveysControl';
import TechDetails from '../tech/TechDetails';
import CartographyInfo from './CartographyInfo';
import OfflineAreasPanel from '../offline/OfflineAreasPanel';

const STATUS: Record<string, string> = { idle: '', loading: 'a carregar…', ready: '', error: 'erro ao carregar' };

export default function LayersPanel() {
  const { baseMode, imagery, showRrn, rrnStatus, setBaseMode, setImagery, setShowRrn } = useMapStore();

  return (
    <section className="space-y-4">
      <div>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Mapa base</h3>
        <div className="grid grid-cols-3 overflow-hidden rounded border border-slate-600" role="radiogroup" aria-label="Mapa base">
          {BASE_MODES.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={baseMode === m.id}
              onClick={() => setBaseMode(m.id)}
              className={`py-1.5 text-xs ${baseMode === m.id ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {baseMode !== 'map' && (
        <div>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Imagem</h3>
          <div className="space-y-1">
            {IMAGERY.map((i) => (
              <label key={i.id} className="flex cursor-pointer gap-2 rounded px-2 py-1.5 hover:bg-slate-800">
                <input type="radio" name="imagery" checked={imagery === i.id} onChange={() => setImagery(i.id)} className="mt-0.5 accent-sky-500" />
                <span>
                  <span className="block text-sm text-slate-100">{i.label}</span>
                  <span className="block text-xs text-slate-400">{i.description}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="mt-1 px-2 text-[11px] text-slate-500">Cobertura: Portugal Continental.</p>
        </div>
      )}

      <div>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Camadas</h3>
        <label className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 hover:bg-slate-800">
          <input type="checkbox" checked={showRrn} onChange={(e) => setShowRrn(e.target.checked)} className="mt-0.5 accent-sky-500" />
          <span>
            <span className="block text-sm text-slate-100">
              Rede Rodoviária Nacional <span className="text-xs text-slate-400">{STATUS[rrnStatus]}</span>
            </span>
            <span className="block text-xs text-slate-400">Dados oficiais IP (CC-BY). Clique no mapa para identificar estrada e PK.</span>
          </span>
        </label>
        {showRrn && (
          <ul className="mt-1 space-y-0.5 px-2">
            {Object.entries(RRN_CLASS_COLORS).map(([k, v]) => (
              <li key={k} className="flex items-center gap-2 text-xs text-slate-300">
                <span className="inline-block h-1 w-5 rounded" style={{ background: v.color }} />
                {v.label}
              </li>
            ))}
          </ul>
        )}
      </div>

      <CartographyInfo />

      <ElementLayersControl />

      <OtherSurveysControl />

      <PkPanel />

      <OfflinePanel />

      <OfflineAreasPanel />

      <TechDetails />
    </section>
  );
}
