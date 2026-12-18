import { formatPk } from '@roadmeasure/geo';
import { STATE_LABEL, roadKeyLabel } from '../pk/pkEngine';
import { openConfirmHere } from '../pk/confirmStore';
import { useRoadMatch } from './roadMatchStore';

const chip = 'rounded border border-cyan-600 px-3 py-1.5 font-semibold text-cyan-100 hover:bg-cyan-900/60 pointer-coarse:py-2';

/** Estrada e PK da posição atual, sempre à vista no painel do GPS (mesmo recolhido). */
export default function RoadStrip({ stale }: { stale: boolean }) {
  const { match, ident, direction, internal, choose } = useRoadMatch();
  if (!match) return null;
  const others = match.options.filter((o) => o.key !== match.key && o.p > 0.02);

  if (match.ambiguous)
    return (
      <div className="px-3 py-2">
        <p className="mb-1.5 text-amber-200">Há várias estradas aqui. Em qual está?</p>
        <div className="flex flex-wrap gap-1.5">
          {match.options.filter((o) => o.p > 0.02).slice(0, 4).map((o) => (
            <button key={o.key} className={chip} onClick={() => choose(o.key)}>
              {roadKeyLabel(o.key)} <span className="font-normal text-slate-400">{Math.round(o.distance)} m</span>
            </button>
          ))}
        </div>
      </div>
    );

  if (!match.key) return <p className="px-3 py-1.5 text-slate-400">Sem estrada conhecida por perto.</p>;
  const pk = ident?.pk ?? null;
  // a confiança conjunta é a pior das duas: a da estrada e a do PK
  const rank = ['baixa', 'média', 'alta'];
  const conf = [match.confidence, pk ? ident!.confidence : null].filter(Boolean).sort((a, b) => rank.indexOf(a!) - rank.indexOf(b!))[0];
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2 ${stale ? 'opacity-50' : ''}`}>
      <div className="min-w-0 flex-1">
        <p className="text-base font-bold leading-tight text-white">
          {roadKeyLabel(match.key)}
          {pk && <span className="font-mono"> · PK {formatPk(pk.pk)}</span>}
        </p>
        <p className="text-slate-400">
          {pk ? STATE_LABEL[ident!.state!] : 'sem PK neste troço'}
          {conf && ` · confiança ${conf}`}
          {direction && ` · PK ${direction}`}
          {stale && ' · posição antiga'}
        </p>
        {internal.chosen === match.key && others.length > 0 && (
          <p className="text-slate-400">
            Escolhida por si.{' '}
            {others.slice(0, 2).map((o) => (
              <button key={o.key} className="mr-2 text-cyan-300 underline" onClick={() => choose(o.key)}>
                Mudar para {roadKeyLabel(o.key)}
              </button>
            ))}
          </p>
        )}
      </div>
      <button className={chip} onClick={() => openConfirmHere()} disabled={stale}>
        Confirmar PK
      </button>
    </div>
  );
}
