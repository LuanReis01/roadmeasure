import { useMemo, type ReactNode } from 'react';
import { formatDms, formatPk, lonLatToPtTm06 } from '@roadmeasure/geo';
import { metersPerPixel, useMapStore } from '../store/mapStore';
import { usePkStore } from '../features/pk/pkStore';
import { QUALITY_COLOR } from '../features/pk/pkEngine';
import { useGpsStore } from '../features/gps/gpsStore';

function Field({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`flex items-baseline gap-1.5 whitespace-nowrap ${className}`}>
      <span className="text-[10px] uppercase tracking-wider text-slate-500">{label}</span>
      <span className="font-mono text-slate-200">{children}</span>
    </div>
  );
}

export default function StatusBar() {
  const cursor = useMapStore((s) => s.cursor);
  const zoom = useMapStore((s) => s.zoom);
  const engine = usePkStore((s) => s.engine);
  const gpsAccuracy = useGpsStore((s) => s.fix?.accuracy);
  const tm = cursor ? lonLatToPtTm06(cursor) : null;

  // estrada/PK sob o cursor (raio ≈ 10 px)
  const here = useMemo(() => {
    if (!cursor || !engine || zoom < 10) return null;
    return engine.identify(cursor, Math.min(300, Math.max(10, 10 * metersPerPixel(cursor[1], zoom))));
  }, [cursor, engine, zoom]);

  return (
    <footer className="flex h-7 shrink-0 items-center gap-5 overflow-hidden border-t border-slate-700 bg-slate-900 px-3 text-xs">
      <Field label="Estrada / PK">
        {here?.pk ? (
          <span style={{ color: QUALITY_COLOR[here.pk.quality] }}>
            {here.pk.road} {formatPk(here.pk.pk)}
            {' '}(calc.)
          </span>
        ) : here?.road ? (
          `${here.road.line.props.ref} · PK —${here.outside ? ' (fora do troço calibrado)' : ''}`
        ) : (
          '—'
        )}
      </Field>
      <Field label="WGS84">{cursor ? `${cursor[1].toFixed(6)}, ${cursor[0].toFixed(6)}` : '—'}</Field>
      <Field label="DMS" className="hidden xl:flex">{cursor ? formatDms(cursor) : '—'}</Field>
      <Field label="PT-TM06" className="hidden lg:flex">{tm ? `${tm[0].toFixed(2)}  ${tm[1].toFixed(2)}` : '—'}</Field>
      {gpsAccuracy !== undefined && <Field label="GPS">± {gpsAccuracy < 10 ? gpsAccuracy.toFixed(1) : Math.round(gpsAccuracy)} m</Field>}
      <Field label="Zoom" className="ml-auto">{zoom.toFixed(1)}</Field>
    </footer>
  );
}
