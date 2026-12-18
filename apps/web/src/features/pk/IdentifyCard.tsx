import { Fragment, useEffect, useMemo } from 'react';
import { formatDms, formatPk, lonLatToPtTm06 } from '@roadmeasure/geo';
import { useMapStore } from '../../store/mapStore';
import { RRN_CLASS_COLORS, highlightRoad } from '../../map/rrnLayer';
import { usePkStore } from './pkStore';
import { PkBlock, QualityBadge } from './PkInfo';
import type { ImportedAxisProps, PkEngine } from './pkEngine';
import RefDetail from './RefDetail';
import { useRefUi } from './refUiStore';

/** Eixo importado: proveniência, troço, sentido e atributos do ficheiro. */
function AxisInfo({ axis }: { axis: ImportedAxisProps }) {
  const attrs = Object.entries(axis.attrs ?? {}).filter(([, v]) => v !== null && v !== '' && typeof v !== 'object');
  return (
    <div className="rounded border border-purple-800 p-2 text-xs">
      <p className="text-slate-100">
        Eixo de "{axis.dataset}"{axis.hasPk ? '' : ' (sem PK)'}
      </p>
      {(axis.section || axis.direction) && (
        <p className="text-slate-300">
          {axis.section ? `Troço: ${axis.section}` : ''}
          {axis.section && axis.direction ? ' · ' : ''}
          {axis.direction ? `Sentido: ${axis.direction}` : ''}
        </p>
      )}
      {attrs.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-slate-400">Atributos do ficheiro ({attrs.length})</summary>
          <dl className="mt-1 grid max-h-40 grid-cols-[auto_1fr] gap-x-3 overflow-y-auto">
            {attrs.map(([k, v]) => (
              <Fragment key={k}>
                <dt className="text-slate-400">{k}</dt>
                <dd className="break-words text-slate-100">{String(v)}</dd>
              </Fragment>
            ))}
          </dl>
        </details>
      )}
    </div>
  );
}

const KIND = { confirmado: 'confirmado no terreno', original: 'marco importado', osm: 'marco OpenStreetMap' } as const;

/** Referências de PK mais próximas em linha reta (tocar mostra-as no mapa). */
export function NearbyRefs({ refs }: { refs: ReturnType<PkEngine['nearbyRefs']> }) {
  if (!refs.length) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-slate-400">Referências próximas ({refs.length})</summary>
      {refs.map((r, i) => (
        <button key={i} className="block w-full rounded py-1 text-left text-slate-200 hover:bg-slate-800" onClick={() => useMapStore.getState().map?.flyTo({ center: r.point, zoom: 17 })}>
          <b>{r.label}</b> · {Math.round(r.distance)} m · <span className="text-slate-400">{KIND[r.kind]}</span>
        </button>
      ))}
    </details>
  );
}

/** Ficha de identificação do ponto clicado: estrada oficial (IP), PK e coordenadas. */
export default function IdentifyCard() {
  const picked = useMapStore((s) => s.picked);
  const setPicked = useMapStore((s) => s.setPicked);
  const map = useMapStore((s) => s.map);
  const engine = usePkStore((s) => s.engine);
  const refresh = usePkStore((s) => s.refresh);
  const status = usePkStore((s) => s.status);

  useEffect(() => {
    if (picked && !engine && status === 'idle') void refresh();
  }, [picked, engine, status, refresh]);

  const ident = useMemo(() => (picked && engine ? engine.identify(picked.lngLat, picked.maxDist) : null), [picked, engine]);
  const road = ident?.road?.line.props ?? null;

  useEffect(() => {
    if (map && picked) highlightRoad(map, road?.ref ?? null);
  }, [map, picked, road?.ref]);

  if (!picked) return null;
  const ll = picked.lngLat;
  const tm = lonLatToPtTm06(ll);
  const color = road ? (RRN_CLASS_COLORS[road.cls]?.color ?? RRN_CLASS_COLORS.OUTRA.color) : '#475569';

  const close = () => {
    setPicked(null);
    if (map) highlightRoad(map, null);
  };

  return (
    <div className="absolute bottom-3 left-2 z-20 max-h-[calc(100%-1.5rem)] w-80 max-w-[calc(100%-5rem)] overflow-y-auto rounded border border-slate-600 bg-slate-900/95 shadow-xl backdrop-blur">
      <div className="flex items-center gap-2 border-b border-slate-700 px-3 py-2">
        <span className="rounded px-1.5 py-0.5 text-sm font-bold text-white" style={{ background: color }}>
          {road ? road.ref || 'S/ designação' : 'Ponto'}
        </span>
        <span className="truncate text-xs text-slate-400">{road ? road.cat : 'Identificação'}</span>
        <button className="ml-auto text-lg leading-none text-slate-400 hover:text-slate-100" aria-label="Fechar" onClick={close}>
          ×
        </button>
      </div>

      <div className="space-y-3 px-3 py-2">
        {picked.marker && (
          <div className="rounded border border-slate-700 p-2 text-xs">
            <div className="mb-1 flex items-center gap-2">
              <span className="font-semibold text-slate-100">
                Marco {picked.marker.road} PK {formatPk(Number(picked.marker.pk))}
              </span>
              <QualityBadge quality={picked.marker.quality as 'oficial' | 'nao-oficial' | 'manual'} />
              <span className="text-slate-400">marco importado</span>
            </div>
            <div className="text-slate-400">Fonte: {picked.marker.source}</div>
          </div>
        )}

        {picked.refId && (
          <div className="rounded border border-cyan-800 p-2">
            <RefDetail refId={picked.refId} compact />
          </div>
        )}

        <PkBlock ident={ident} />

        {road ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            <dt className="text-slate-400">Distrito</dt>
            <dd className="text-slate-100">{road.distrito || '—'}</dd>
            <dt className="text-slate-400">Gestão</dt>
            <dd className="text-slate-100">{road.gestao || '—'}</dd>
            <dt className="text-slate-400">Estado · vias</dt>
            <dd className="text-slate-100">
              {road.estado || '—'} · {road.n_vias || '—'}
            </dd>
            <dt className="text-slate-400">Traçado</dt>
            <dd className="text-slate-100">{road.sit === 'osm' ? 'OpenStreetMap, mais recente que o da IP' : road.cat === 'Eixo importado' ? 'Eixo importado' : 'Infraestruturas de Portugal'}</dd>
            <dt className="text-slate-400">Distância ao eixo</dt>
            <dd className="text-slate-100">{ident!.road!.distance.toFixed(1)} m</dd>
          </dl>
        ) : (
          engine && <p className="text-xs text-slate-400">Nenhuma estrada da rede nacional a menos de {Math.round(picked.maxDist)} m.</p>
        )}

        {ident?.axis && <AxisInfo axis={ident.axis} />}
        {engine && <NearbyRefs refs={engine.nearbyRefs(ll, road?.ref || null)} />}

        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 border-t border-slate-700 pt-2 text-xs">
          <dt className="text-slate-400">WGS84</dt>
          <dd className="font-mono text-slate-100">
            {ll[1].toFixed(6)}, {ll[0].toFixed(6)}
          </dd>
          <dt className="text-slate-400">DMS</dt>
          <dd className="font-mono text-slate-100">{formatDms(ll)}</dd>
          <dt className="text-slate-400">PT-TM06</dt>
          <dd className="font-mono text-slate-100">
            {tm[0].toFixed(2)} {tm[1].toFixed(2)}
          </dd>
        </dl>

      </div>

      <div className="flex flex-wrap gap-2 border-t border-slate-700 px-3 py-2">
        {!picked.refId && (
          <button
            className="rounded border border-cyan-600 px-2 py-1 text-xs text-cyan-200 hover:bg-cyan-900/50"
            onClick={() => useRefUi.getState().openRegister({ point: ll, road: road?.ref ?? '', coordSource: 'mapa' })}
          >
            Registar referência PK aqui
          </button>
        )}
        <button
          className="rounded border border-slate-600 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700"
          onClick={() => void navigator.clipboard?.writeText(`${ll[1].toFixed(6)}, ${ll[0].toFixed(6)}`)}
        >
          Copiar coordenadas
        </button>
      </div>
      {road && <div className="px-3 pb-2 text-[10px] text-slate-500">Estrada: {road.cat === 'Eixo importado' ? ident!.axis?.dataset : 'Infraestruturas de Portugal, S.A. — CC-BY 4.0'}{road.sit === 'osm' && ' · Traçado: © contribuidores OpenStreetMap (ODbL)'}</div>}
    </div>
  );
}
