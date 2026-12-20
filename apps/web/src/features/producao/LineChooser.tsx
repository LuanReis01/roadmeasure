/** Escolher uma linha do catálogo: tipo → largura → traço/espaço. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CatalogItem } from './model';

const Chip = ({ on, onClick, children, wide }: { on: boolean; onClick: () => void; children: React.ReactNode; wide?: boolean }) => (
  <button role="radio" aria-checked={on} onClick={onClick} className={`min-h-11 rounded-lg border px-3 py-2 text-left text-sm ${wide ? 'col-span-full' : ''} ${on ? 'border-sky-500 bg-sky-900 text-sky-50' : 'border-slate-600 text-slate-200'}`}>{children}</button>
);
/** Sem a largura e o traço/espaço, que se escolhem a seguir. */
const typeName = (name: string) => name.replace(/ \d.*$/, '');
const typesOf = (c: CatalogItem) => (c.type === 'spray' ? c.group.split('/') : [c.width === null ? c.name : typeName(c.name)]);
const w = (v: number) => `${v.toFixed(2).replace('.', ',')} m`;

/** Linhas: tipo → largura → traço/espaço. O que só tem uma opção fica logo escolhido. */
export default function LineChooser({ list, value, onPick }: { list: CatalogItem[]; value: CatalogItem | null; onPick: (c: CatalogItem | null) => void }) {
  const [type, setType] = useState(value ? typesOf(value)[0] : '');
  const [width, setWidth] = useState<number | null | undefined>(value?.width);
  const types = useMemo(() => {
    const m = new Map<string, CatalogItem[]>();
    for (const c of list) for (const t of typesOf(c)) m.set(t, [...(m.get(t) ?? []), c]);
    return m;
  }, [list]);
  // o passo seguinte aparece abaixo da dobra no telemóvel: deslizar até ele
  const end = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else end.current?.scrollIntoView({ block: 'nearest' });
  }, [type, width]);
  const items = types.get(type) ?? [];
  const widths = [...new Set(items.map((c) => c.width))];
  const rest = items.filter((c) => c.width === width);
  const choose = (its: CatalogItem[]) => onPick(its.length === 1 ? its[0] : null);
  return (
    <div className="space-y-3">
      <Step title="Tipo de linha">
        {[...types].map(([t, its]) => {
          const own = its[0].type === 'spray';
          return (
            <Chip key={t} wide={!own} on={type === t} onClick={() => {
              const ws = [...new Set(its.map((c) => c.width))];
              setType(t);
              setWidth(ws.length === 1 ? ws[0] : undefined);
              if (ws.length === 1) choose(its);
              else onPick(null);
            }}>
              {own ? <><b>{t}</b><span className="block text-xs text-slate-400">{typeName(its[0].name)}</span></> : t}
            </Chip>
          );
        })}
      </Step>
      {widths.length > 1 && (
        <Step title="Largura">
          {widths.map((x) => <Chip key={String(x)} on={width === x} onClick={() => (setWidth(x), choose(items.filter((c) => c.width === x)))}>{x === null ? 'Outra' : w(x)}</Chip>)}
        </Step>
      )}
      {rest.length > 0 && (rest.length > 1 || rest[0].ratio) && (
        <Step title="Relação traço/espaço">
          {rest.map((c) => <Chip key={c.id} on={value?.id === c.id} onClick={() => onPick(c)}>{c.ratio || c.name}</Chip>)}
        </Step>
      )}
      <div ref={end} />
    </div>
  );
}
const Step = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div role="radiogroup" aria-label={title}>
    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">{title}</p>
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">{children}</div>
  </div>
);
