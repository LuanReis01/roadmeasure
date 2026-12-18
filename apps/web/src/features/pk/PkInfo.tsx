import { formatPk, type PkResult } from '@roadmeasure/geo';
import { CALIB_COLOR, CALIB_LABEL, QUALITY_COLOR, QUALITY_LABEL, STATE_COLOR, STATE_LABEL, type Identification, type PkState } from './pkEngine';
import { usePkStore } from './pkStore';
import { OSM_SOURCE_ID } from './osmPk';

const CARDINAL = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
export const cardinal = (deg: number) => CARDINAL[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

export function QualityBadge({ quality }: { quality: PkResult['quality'] }) {
  return (
    <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white" style={{ background: QUALITY_COLOR[quality] }}>
      {QUALITY_LABEL[quality]}
    </span>
  );
}

/** Etiqueta "PK calculado" — valor obtido por interpolação, nunca uma referência observada. */
export function CalculatedBadge() {
  return <span className="rounded border border-cyan-400 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-200">PK calculado</span>;
}

/** De onde vem o PK: original da fonte, estimado, recalibrado ou confirmado no terreno. */
export function StateBadge({ state }: { state: PkState }) {
  return (
    <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white" style={{ background: STATE_COLOR[state] }}>
      {STATE_LABEL[state]}
    </span>
  );
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('pt-PT');

/** Bloco com o resultado de PK de uma identificação (ou o motivo de não haver PK). */
export function PkBlock({ ident }: { ident: Identification | null }) {
  const status = usePkStore((s) => s.status);
  const engine = usePkStore((s) => s.engine);
  if (status === 'loading' && !engine) return <p className="text-xs text-slate-400">A carregar dados de referência…</p>;
  if (!ident) return null;
  const pk = ident.pk;
  if (!pk) {
    if (ident.outside)
      return (
        <p className="text-xs text-amber-300">
          Sem PK calculado: ponto fora do intervalo entre referências da {ident.outside.road} ({ident.outside.ranges.join(', ')}), a {Math.round(ident.outside.distance)} m da referência mais próxima. Os PK não são extrapolados — registe uma referência aqui para alargar a calibração.
        </p>
      );
    const road = ident.road?.line.props.ref;
    if (!road) return null; // fora da rede: a ficha já o indica
    const cov = engine?.refCalib.coverage.find((c) => c.road === road);
    return (
      <p className="text-xs text-amber-300">
        PK indisponível na {road}:{' '}
        {!cov
          ? 'ainda sem referências observadas.'
          : cov.used < 2
            ? `${cov.refs} referência(s) registada(s), ${cov.used} utilizável(is).`
            : 'este troço não está entre referências compatíveis.'}{' '}
        São precisas pelo menos 2 referências na mesma estrada — as registadas por si ou, com a camada OpenStreetMap ligada, 1 registada junto a um marco OSM já basta.
      </p>
    );
  }
  const c = ident.calc;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-lg font-bold text-white">
          {pk.road} — PK {formatPk(pk.pk)}
        </span>
        {ident.state ? <StateBadge state={ident.state} /> : <CalculatedBadge />}
        {pk.quality !== 'observado' && <QualityBadge quality={pk.quality} />}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        {ident.confidence && (
          <>
            <dt className="text-slate-400">Confiança</dt>
            <dd className="text-slate-100">{ident.confidence}</dd>
          </>
        )}
        {ident.original && (
          <>
            <dt className="text-slate-400">PK original</dt>
            <dd className="text-slate-100">
              {formatPk(ident.original.pk)} ({ident.original.source}) · correção {pk.pk - ident.original.pk >= 0 ? '+' : '−'}
              {Math.round(Math.abs(pk.pk - ident.original.pk))} m
            </dd>
          </>
        )}
        <dt className="text-slate-400">Tipo</dt>
        <dd className="text-slate-100">
          {ident.original
            ? 'Fonte importada, corrigida com PK confirmados no terreno'
            : pk.quality === 'observado'
            ? 'Interpolado entre referências observadas'
            : pk.sourceId === OSM_SOURCE_ID
              ? 'Interpolado entre marcos do OpenStreetMap (não oficial, aproximado)'
              : `Interpolado entre marcos importados (${QUALITY_LABEL[pk.quality].toLowerCase()})`}
        </dd>
        {c && (
          <>
            <dt className="text-slate-400">Qualidade da calibração</dt>
            <dd>
              <span className="font-semibold" style={{ color: CALIB_COLOR[c.quality] }}>
                {CALIB_LABEL[c.quality]}
              </span>
            </dd>
            <dt className="text-slate-400">Entre referências</dt>
            <dd className="text-slate-100">
              ◆ {formatPk(c.from.pk)} ({fmtDate(c.from.observedAt)}) e ◆ {formatPk(c.to.pk)} ({fmtDate(c.to.observedAt)})
            </dd>
            <dt className="text-slate-400">Referência mais próxima</dt>
            <dd className="text-slate-100">
              {c.nearestDistance < 0.5 ? 'coincide com a referência observada ' : `${Math.round(c.nearestDistance)} m de `}◆ {formatPk(c.nearest.pk)} ({c.nearest.user}, {fmtDate(c.nearest.observedAt)})
            </dd>
          </>
        )}
        {ident.span && (
          <>
            <dt className="text-slate-400">Qualidade do troço</dt>
            <dd>
              <span className="font-semibold" style={{ color: CALIB_COLOR[ident.span.quality] }}>
                {CALIB_LABEL[ident.span.quality]}
              </span>
            </dd>
            <dt className="text-slate-400">Entre marcos</dt>
            <dd className="text-slate-100">
              {(() => {
                const s = ident.span;
                const ends = [
                  { pk: s.fromPk, obs: s.fromObserved },
                  { pk: s.toPk, obs: s.toObserved },
                ].sort((a, b) => a.pk - b.pk);
                const fmt = (e: { pk: number; obs: boolean }) => (e.obs ? `◆ ${formatPk(e.pk)} (referência registada)` : `${formatPk(e.pk)} (OSM)`);
                return `${fmt(ends[0])} e ${fmt(ends[1])} · ${(s.length / 1000).toLocaleString('pt-PT', { maximumFractionDigits: 1 })} km`;
              })()}
            </dd>
          </>
        )}
        {!c && (
          <>
            <dt className="text-slate-400">Marco mais próximo</dt>
            <dd className="text-slate-100">{Math.round(pk.distanceToReference)} m ao longo do eixo</dd>
          </>
        )}
        <dt className="text-slate-400">Sentido crescente</dt>
        <dd className="text-slate-100">
          para {cardinal(pk.increasingBearing)} ({Math.round(pk.increasingBearing)}°)
        </dd>
        <dt className="text-slate-400">Afastamento ao eixo</dt>
        <dd className="text-slate-100">
          {pk.offset.toFixed(1)} m {pk.side !== 'sobre' ? `à ${pk.side} (sentido crescente)` : ''}
        </dd>
        <dt className="text-slate-400">Fonte</dt>
        <dd className="text-slate-100">{pk.sourceName}</dd>
      </dl>
    </div>
  );
}
