/** Escolher uma linha do catálogo: tipo → espessura → traço/espaço. Guias, LBC e LBT são tipos à parte. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { lineTypes, typeKeyOf, type LineType } from './lineTypes';
import type { CatalogItem } from './model';

const Chip = ({ on, onClick, children, wide }: { on: boolean; onClick: () => void; children: React.ReactNode; wide?: boolean }) => (
  <button role="radio" aria-checked={on} onClick={onClick} className={`min-h-11 rounded-lg border px-3 py-2 text-left text-sm ${wide ? 'col-span-full' : ''} ${on ? 'border-sky-500 bg-sky-900 text-sky-50' : 'border-slate-600 text-slate-200'}`}>{children}</button>
);
const w = (v: number) => `${v.toFixed(2).replace('.', ',')} m`;

/** Linhas: tipo → espessura → traço/espaço. O que só tem uma opção fica logo escolhido. */
export default function LineChooser({ list, value, onPick }: { list: CatalogItem[]; value: CatalogItem | null; onPick: (c: CatalogItem | null) => void }) {
  const [type, setType] = useState(value ? typeKeyOf(value) : '');
  const [width, setWidth] = useState<number | null | undefined>(value?.width);
  const { main, other } = useMemo(() => lineTypes(list), [list]);
  // o passo seguinte aparece abaixo da dobra no telemóvel: deslizar até ele
  const end = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else end.current?.scrollIntoView({ block: 'nearest' });
  }, [type, width]);
  const items = [...main, ...other].find((t) => t.key === type)?.items ?? [];
  const widths = [...new Set(items.map((c) => c.width))];
  const rest = items.filter((c) => c.width === width);
  const choose = (its: CatalogItem[]) => onPick(its.length === 1 ? its[0] : null);
  const chip = (t: LineType) => (
    <Chip key={t.key} wide={!t.hint} on={type === t.key} onClick={() => {
      const ws = [...new Set(t.items.map((c) => c.width))];
      setType(t.key);
      setWidth(ws.length === 1 ? ws[0] : undefined);
      if (ws.length === 1) choose(t.items);
      else onPick(null);
    }}>
      {t.hint ? <><b>{t.label}</b>{t.hint !== t.label && <span className="block text-xs text-slate-400">{t.hint}</span>}</> : t.label}
    </Chip>
  );
  return (
    <div className="space-y-3">
      {main.length > 0 && <Step title="Tipo de linha">{main.map(chip)}</Step>}
      {other.length > 0 && <Step title={main.length ? 'Outras linhas' : 'Tipo de linha'}>{other.map(chip)}</Step>}
      {widths.length > 1 && (
        <Step title="Espessura">
          {widths.map((x) => <Chip key={String(x)} on={width === x} onClick={() => (setWidth(x), choose(items.filter((c) => c.width === x)))}>{x === null ? 'Outra' : w(x)}</Chip>)}
        </Step>
      )}
      {rest.length > 0 && (rest.length > 1 || rest[0].ratio) && (
        <Step title="Relação traço/espaço">
          {rest.map((c) => (
            <Chip key={c.id} on={value?.id === c.id} onClick={() => onPick(c)}>
              {c.ratio || c.name}
              {c.group.includes('/') && <span className="block text-xs text-slate-400">{c.group}</span>}
            </Chip>
          ))}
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
