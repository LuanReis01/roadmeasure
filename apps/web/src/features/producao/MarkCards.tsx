/** Cartões com o desenho de cada marcação. */
import { lineName, needsImage, type CatalogItem } from './model';
import type { Choice } from './paintFlow';
import { MarkImage } from './ui';

export const hashOf = ({ item, variant }: Choice) => (item.images.find((i) => i.label === variant) ?? (item.images.length === 1 ? item.images[0] : undefined))?.hash ?? null;
const variantsOf = (c: CatalogItem) => c.images.filter((i) => i.label).map((i) => i.label);

export default function MarkCards({ list, choice, onPick }: { list: CatalogItem[]; choice: Choice | null; onPick: (c: CatalogItem, variant?: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Marcação">
      {list.flatMap((c) => {
        const vs = variantsOf(c);
        // cada símbolo tem o seu cartão: escolhe-se pelo desenho
        return (vs.length ? vs : ['']).map((v) => {
          const on = choice?.item.id === c.id && choice.variant === v;
          const ch = { item: c, variant: v };
          return (
            <button key={`${c.id}|${v}`} role="radio" aria-checked={on} onClick={() => onPick(c, v)} className={`flex flex-col gap-2 rounded-xl border p-2 text-left ${on ? 'border-sky-500 bg-sky-950' : 'border-slate-700'}`}>
              {(needsImage(c) || hashOf(ch)) && <MarkImage hash={hashOf(ch)} of={c.id} variant={v} alt={lineName({ name: c.name, variant: v })} className="h-20 w-full" />}
              <span>
                <span className="block text-sm font-medium leading-tight">{v || c.name}</span>
                <span className="mt-0.5 block text-xs text-slate-400">{[c.code || 'sem código RST', /^setas/i.test(c.group) ? c.group.replace('Sel. ', 'de ') : ''].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          );
        });
      })}
    </div>
  );
}
