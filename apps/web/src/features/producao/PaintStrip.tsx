/** Faixa com a marcação que se está a medir, dentro do painel da ferramenta (imagem, fator e área já medida). */
import { Suspense, lazy } from 'react';
import { POSITION_LABEL, fmt, fmtFactor, lineArea, lineName, needsImage, passes, roundQty } from './model';
import { usePaintFlow } from './paintFlow';

// os desenhos só se carregam quando são precisos
const MarkImage = lazy(() => import('./ui').then((m) => ({ default: m.MarkImage })));

export default function PaintStrip({ qty, inline }: { qty: number | null; inline?: boolean }) {
  const stage = usePaintFlow((s) => s.stage);
  if (stage?.at !== 'medir') return null;
  const { item: c, variant, position } = stage.choice;
  const q = qty === null ? null : roundQty(qty) * passes(position);
  const area = q === null ? null : lineArea({ factor: c.factor, qty: q });
  if (inline) return <span className="text-amber-200">{lineName({ name: c.name, variant })}{position === 'guias' && ' · guias × 2'}{area !== null && <b> · {fmt(area)} m²</b>}</span>;
  return (
    <div className="flex items-center gap-2 border-b border-slate-700 bg-amber-950/40 px-3 py-1.5">
      {needsImage(c) && (
        <Suspense fallback={null}>
          <MarkImage hash={(c.images.find((i) => i.label === variant) ?? c.images[0])?.hash ?? null} of={c.id} variant={variant} alt={c.name} className="h-9 w-12" />
        </Suspense>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-amber-100">{lineName({ name: c.name, variant })}</span>
        <span className="block text-slate-400">{position && `${POSITION_LABEL[position]}${position === 'guias' ? ' (× 2)' : ''} · `}fator {fmtFactor(c.factor)}</span>
      </span>
      {area !== null && <span className="shrink-0 font-mono text-sm text-amber-100">{fmt(area)} m²</span>}
    </div>
  );
}
