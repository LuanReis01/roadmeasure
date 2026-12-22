import { fmt, lineName, passes, POSITION_LABEL } from './model';
import { useSheetFollow, type FollowLine } from './sheetFollow';
import { btn, btnMain } from './ui';

const qtyOf = (l: FollowLine, qty: number) => `${l.line.position === 'guias' ? '2 × ' : ''}${fmt(qty / passes(l.line.position))} ${l.line.unit}`;
const SHOWN = 4;

/** Pergunta, logo a seguir a apagar ou alterar uma medida no mapa, se a folha de medições acompanha. */
export default function SheetFollowCard() {
  const { ask, busy, error, apply, keep } = useSheetFollow();
  if (!ask) return null;
  const open = ask.lines.filter((l) => !l.locked);
  const locked = ask.lines.filter((l) => l.locked);
  const gone = ask.kind === 'apagada';
  const row = (l: FollowLine) => (
    <li key={l.line.id}>
      <b>{lineName(l.line)}</b>
      {l.line.position && ` · ${POSITION_LABEL[l.line.position]}`}: {gone || l.qty === null ? qtyOf(l, l.line.qty) : <>{qtyOf(l, l.line.qty)} → <b>{qtyOf(l, l.qty)}</b></>}
    </li>
  );
  const list = (ls: FollowLine[]) => (
    <ul className="space-y-0.5 text-slate-200">
      {ls.slice(0, SHOWN).map(row)}
      {ls.length > SHOWN && <li className="text-slate-400">e mais {ls.length - SHOWN}</li>}
    </ul>
  );
  return (
    <div className="fixed inset-x-2 bottom-[calc(0.5rem+var(--rm-safe-bottom))] z-[70] mx-auto max-w-lg space-y-2 rounded-xl border border-amber-500/80 bg-slate-900 p-3 text-sm shadow-2xl" role="alertdialog" aria-label="A folha de medições também muda?">
      <p className="font-semibold text-amber-200">
        {gone ? `Apagou ${ask.what} do mapa.` : `A medida ${ask.what} mudou no mapa.`} {open.length > 0 && (gone ? 'Retira-se também da folha de medições?' : 'Atualiza-se também a folha de medições?')}
      </p>
      {open.length > 0 && list(open)}
      {locked.length > 0 && (
        <div className="space-y-0.5 text-xs text-slate-300">
          <p>Fica como está, porque a folha já não se pode alterar ({[...new Set(locked.map((l) => l.doc))].join(', ')}):</p>
          {list(locked)}
        </div>
      )}
      {error && <p className="text-red-300">{error}</p>}
      <div className="flex gap-2">
        {open.length > 0 && (
          <button className={`${btnMain} flex-1 py-2.5`} disabled={busy} onClick={() => void apply()}>
            {gone ? 'Retirar da folha' : 'Atualizar a folha'}
          </button>
        )}
        <button className={`${btn} flex-1 py-2.5`} disabled={busy} onClick={keep}>
          {open.length > 0 ? 'Manter na folha' : 'Entendi'}
        </button>
      </div>
    </div>
  );
}
