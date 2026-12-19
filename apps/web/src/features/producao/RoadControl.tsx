/** Durante o percurso: o tipo de eixo atual, mudar a partir daqui e os comprimentos até agora. */
import { useCallback, useMemo, useState } from 'react';
import { formatLength, type TrackGeometry } from '@roadmeasure/geo';
import { isStale } from '../gps/follow';
import { useGpsStore } from '../gps/gpsStore';
import type { TrackPointRow, TrackRow } from '../measure/db';
import { useTrackStore } from '../track/trackStore';
import LinePicker from './LinePicker';
import type { CatalogItem } from './model';
import { changeAxis, currentAxis, fixAxis, recentAxis, stretchesOf, undoAxis } from './roadPlan';
import { btn, btnMain } from './ui';

export default function RoadControl({ track, points, geom }: { track: TrackRow; points: TrackPointRow[]; geom: TrackGeometry }) {
  const plan = track.road!;
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const setRoad = useTrackStore((s) => s.setRoad);
  const { stretches, total } = useMemo(() => (geom.coords.length ? stretchesOf(plan, geom, points) : { stretches: [], total: 0 }), [plan, geom, points]);
  const now = currentAxis(plan);
  const last = stretches[stretches.length - 1];
  const here = last && (last.item?.id ?? null) === (now?.id ?? null) ? total - last.start : 0;

  const change = (item: CatalogItem | null) => {
    const g = useGpsStore.getState();
    const at = g.fix && g.status === 'ok' && !isStale(g.fix) ? g.fix.lonLat : null;
    void setRoad((p) => changeAxis(p, { t: Date.now(), at, item }));
  };

  return (
    <div className="space-y-2 border-b border-slate-700 bg-amber-950/30 px-3 py-2">
      <div className="flex items-end gap-2">
        <p className="min-w-0 flex-1 text-sm">
          <span className="block text-xs text-slate-400">Eixo agora</span>
          <b className="text-amber-100" role="status">{now?.name ?? 'Sem eixo'}</b>
        </p>
        <span className="shrink-0 font-mono text-sm text-amber-100">{formatLength(here)}</span>
      </div>
      <button className="min-h-12 w-full rounded-xl bg-amber-700 px-3 py-2.5 text-base font-semibold text-white hover:bg-amber-600" onClick={() => setOpen(true)}>Mudar o tipo do eixo</button>
      {recentAxis(plan).slice(0, 2).map((c) => (
        <button key={c.id} className={`${btn} w-full text-left`} onClick={() => change(c)}>↺ Mudar já para <b>{c.name}</b></button>
      ))}
      <p className="text-slate-300">
        {plan.guia ? <>Guias: <b>{plan.guia.name}</b> · 2 × {formatLength(total)}</> : 'Sem guias'}
        {plan.eixo.length > 1 && (
          <button className="block py-1 text-sky-300 underline" onClick={() => void setRoad(undoAxis)}>Anular a última mudança</button>
        )}
      </p>
      {open && (
        <LinePicker title="Novo tipo do eixo" position="eixo" value={null} none="Sem eixo pintado" onClose={close}>
          {(c) => (
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <button className={`${btnMain} flex-1 py-3`} disabled={c === undefined} onClick={() => (change(c!), close())}>Mudar a partir daqui</button>
              <button className={`${btn} flex-1`} disabled={c === undefined} onClick={() => (void setRoad((p) => fixAxis(p, c!)), close())}>Enganei-me: corrigir o troço atual</button>
            </div>
          )}
        </LinePicker>
      )}
    </div>
  );
}
