/** Nas ferramentas Linha, 2 pontos e Área: o que se está a pintar. Com isto a medida vai sozinha para a folha. */
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ROLE_LABEL, hasEixo, hasGuias, type LineRole } from '../measure/lineRole';
import RolePicker from '../measure/RolePicker';
import { useMeasureStore } from '../measure/measureStore';
import { POSITION_LABEL, fmtFactor, lineName, type LinePosition } from './model';
import { useToolMark } from './toolMark';

const LinePicker = lazy(() => import('./LinePicker'));
const AreaPicker = lazy(() => import('./AreaPicker'));
const row = 'flex w-full items-center gap-2 rounded-lg border border-slate-600 px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800 disabled:opacity-40 pointer-coarse:min-h-11';
const hint = <p className="text-slate-400">Ao concluir, entra sozinha na folha de medições.</p>;

/**
 * `started`: já há pontos. Fica numa linha só, para não tapar o mapa no telemóvel.
 * `onReady`: a escolha ficou feita (o que se mede e os tipos), para a caixa dar lugar ao mapa.
 */
export function LineMark({ disabled, started, onReady }: { disabled?: boolean; started?: boolean; onReady?: () => void }) {
  const [full, setFull] = useState(false);
  const role = useMeasureStore((s) => s.role);
  const setRole = useMeasureStore((s) => s.setRole);
  const mark = useToolMark();
  const { load } = mark;
  useEffect(() => void load().catch(() => {}), [load]);
  // `next`: posição que só fica escolhida quando os tipos estiverem todos escolhidos
  const [open, setOpen] = useState<{ p: LinePosition; next: LineRole | null } | null>(null);
  const close = useCallback(() => setOpen(null), []);

  const missing = (r: LineRole | null): LinePosition | null => {
    const t = useToolMark.getState();
    return hasGuias(r) && !t.guias ? 'guias' : hasEixo(r) && !t.eixo ? 'eixo' : null;
  };
  const want = (r: LineRole | null) => {
    const p = missing(r);
    setOpen(p ? { p, next: r } : null);
    if (!p) {
      setRole(r);
      onReady?.();
    }
  };
  const shown = ([['guias', hasGuias(role)], ['eixo', hasEixo(role)]] as const).filter(([, on]) => on);
  if (started && !full)
    return (
      <button type="button" className={row} disabled={disabled} onClick={() => setFull(true)}>
        <span className="min-w-0 flex-1">
          <b className="text-amber-100">{role ? ROLE_LABEL[role] : 'Só medir'}</b>
          {shown.map(([p]) => <span key={p} className="block truncate text-slate-400">{mark[p]?.name ?? 'falta o tipo'}</span>)}
        </span>
        <span className="shrink-0 text-sky-300 underline">Mudar</span>
      </button>
    );
  return (
    <>
      <RolePicker value={role} onChange={want} disabled={disabled} />
      {shown.map(([p]) => (
        <button key={p} type="button" className={row} disabled={disabled} onClick={() => setOpen({ p, next: role })}>
          <span className="min-w-0 flex-1 truncate">{POSITION_LABEL[p]}: <b className="text-amber-100">{mark[p]?.name ?? 'escolher o tipo'}</b></span>
          <span className="shrink-0 text-sky-300 underline">Mudar</span>
        </button>
      ))}
      {role && !started && hint}
      {open && (
        <Suspense fallback={null}>
          <LinePicker key={open.p} title={open.p === 'guias' ? 'Tipo das guias' : 'Tipo do eixo'} position={open.p} value={mark[open.p] ?? null} onClose={close}>
            {(c) => (
              <button className="min-h-12 w-full rounded-lg bg-sky-600 px-3 py-3 text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-40" disabled={!c} onClick={() => c && (mark.setLine(open.p, c), want(open.next))}>
                Usar
              </button>
            )}
          </LinePicker>
        </Suspense>
      )}
    </>
  );
}

/** Numa linha só: o que se mede e os tipos escolhidos. Tocar volta às opções. */
export function LineSummary({ onOpen, disabled }: { onOpen: () => void; disabled?: boolean }) {
  const role = useMeasureStore((s) => s.role);
  const mark = useToolMark();
  const shown = ([['guias', hasGuias(role)], ['eixo', hasEixo(role)]] as const).filter(([, on]) => on);
  return (
    <button type="button" className={row} disabled={disabled} onClick={onOpen}>
      <span className="min-w-0 flex-1 truncate">
        <b className="text-amber-100">{role ? ROLE_LABEL[role] : 'Só medir'}</b>
        {shown.map(([p]) => <span key={p} className="text-slate-400"> · {mark[p]?.name ?? 'falta o tipo'}</span>)}
      </span>
      <span className="shrink-0 text-sky-300 underline">Mudar</span>
    </button>
  );
}

export function AreaMark({ started }: { started?: boolean }) {
  const { area, setArea, load } = useToolMark();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    useToolMark.setState({ area: undefined });
    void load().catch(() => {});
  }, [load]);
  return (
    <>
      <button type="button" className={row} onClick={() => setOpen(true)}>
        <span className="min-w-0 flex-1">
          Marcação: <b className="text-amber-100">{area ? lineName({ name: area.item.name, variant: area.variant }) : area === null ? 'só medir' : 'por escolher'}</b>
          {area && <span className="text-slate-400"> · fator {fmtFactor(area.item.factor)}</span>}
        </span>
        <span className="shrink-0 text-sky-300 underline">{area === undefined ? 'Escolher' : 'Mudar'}</span>
      </button>
      {area && !started && area.item.factor === 1 && <p className="text-amber-200">O fator é 1: contorne só a superfície pintada, sem os intervalos.</p>}
      {area && !started && hint}
      {open && (
        <Suspense fallback={null}>
          <AreaPicker value={area} onClose={close} onPick={(c) => (setArea(c), close())} />
        </Suspense>
      )}
    </>
  );
}
