/** Ecrã inteiro para escolher a marcação que se está a contornar com a ferramenta Área. */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ensureCatalog, listCatalog } from './catalogRepo';
import { choosable, fmtFactor, hasBars, lineName } from './model';
import type { Choice } from './paintFlow';
import { btn, useLive } from './ui';

export default function AreaPicker({ value, onPick, onClose }: { value: Choice | null | undefined; onPick: (c: Choice | null) => void; onClose: () => void }) {
  const list = useLive(async () => (await listCatalog()).filter((c) => choosable(c) && c.unit === 'm²' && !hasBars(c)), []);
  useEffect(() => void ensureCatalog(), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const row = (on: boolean) => `min-h-12 w-full rounded-lg border px-3 py-2 text-left text-sm ${on ? 'border-sky-500 bg-sky-900 text-sky-50' : 'border-slate-600 text-slate-200'}`;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Que marcação é?" className="fixed inset-0 z-[60] flex flex-col bg-slate-950 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-slate-100 [color-scheme:dark]">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        <h1 className="min-w-0 flex-1 truncate font-semibold">Que marcação é?</h1>
        <button className={btn} onClick={onClose} aria-label="Fechar sem mudar">✕</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-3xl space-y-2 p-3">
          <button aria-pressed={value === null} className={row(value === null)} onClick={() => onPick(null)}>Só medir (não vai para a folha)</button>
          <p className="text-xs text-slate-400">Passadeiras e barras de paragem não se contornam: use Medir → Marcas transversais e indique a quantidade e o comprimento.</p>
          {list?.flatMap((c) => {
            const vs = c.images.map((i) => i.label).filter(Boolean);
            return (vs.length ? vs : ['']).map((variant) => {
              const on = value?.item.id === c.id && value.variant === variant;
              return (
                <button key={`${c.id}|${variant}`} aria-pressed={on} className={row(on)} onClick={() => onPick({ item: c, variant })}>
                  <span className="block font-medium">{lineName({ name: c.name, variant })}</span>
                  <span className="block text-xs text-slate-400">fator {fmtFactor(c.factor)}</span>
                </button>
              );
            });
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
