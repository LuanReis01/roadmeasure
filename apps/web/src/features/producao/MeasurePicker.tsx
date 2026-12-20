/** Escolher elementos e quantidades: Spray em tabela compacta, Manual em cartões com imagem. */
import { useMemo, useState } from 'react';
import { userName } from '../pk/identity';
import { listCatalog } from './catalogRepo';
import BarsForm from './BarsForm';
import { TYPE_LABEL, barsQty, choosable, fixedPosition, fmt, fmtFactor, hasBars, hasPosition, lineArea, needsImage, newLine, parseQty, passes, qtyText, searchCatalog, type Bars, type CatalogItem, type LinePosition, type MarkType, type ProdLine } from './model';
import { MarkImage, Note, PositionPicker, btnMain, input, useLive } from './ui';

export default function MeasurePicker({ onAdd }: { onAdd: (l: ProdLine) => Promise<boolean> }) {
  const [type, setType] = useState<MarkType>('spray');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [zone, setZone] = useState('');
  const [chosen, setChosen] = useState<LinePosition>();
  const [openId, setOpenId] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const all = useLive(listCatalog, []);
  const ofType = useMemo(() => (all ?? []).filter((c) => choosable(c) && c.type === type), [all, type]);
  const groups = useMemo(() => [...new Set(ofType.map((c) => c.group))], [ofType]);
  const list = useMemo(() => searchCatalog(group ? ofType.filter((c) => c.group === group) : ofType, q), [ofType, group, q]);

  /** undefined = não se aplica; null = falta escolher */
  const positionOf = (c: CatalogItem) => (hasPosition(c) ? (fixedPosition(c) ?? chosen ?? null) : undefined);

  const add = async (c: CatalogItem, qty: number, variant = '', bars?: Bars) => {
    const position = positionOf(c);
    if (position === null) return false;
    const l = newLine(c, { qty, variant, position, zone: zone.trim(), by: userName() || '—', bars });
    if (!(await onAdd(l))) return false;
    setDone(`Acrescentado: ${c.name} — ${qtyText(l)}${lineArea(l) === null ? '' : ` = ${fmt(lineArea(l))} m²`}`);
    return true;
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-800 p-1" role="tablist" aria-label="Tipo de marcação">
        {(['spray', 'manual'] as MarkType[]).map((t) => (
          <button key={t} role="tab" aria-selected={type === t} className={`rounded-md py-2 text-sm font-semibold pointer-coarse:min-h-11 ${type === t ? 'bg-sky-600 text-white' : 'text-slate-300'}`} onClick={() => (setType(t), setGroup(''), setOpenId(null))}>
            {TYPE_LABEL[t]}
          </button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <input className={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={type === 'spray' ? 'Procurar: M1, LBT, 0,12, 5/2…' : 'Procurar: seta, STOP, M11…'} aria-label="Procurar no catálogo" />
        <input className={input} value={zone} maxLength={200} onChange={(e) => setZone(e.target.value)} placeholder="Local / zona das próximas medições (opcional)" aria-label="Local ou zona" />
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Grupos">
        {['', ...groups].map((g) => (
          <button key={g} aria-pressed={group === g} onClick={() => setGroup(g)} className={`shrink-0 rounded-full border px-3 py-1.5 text-xs pointer-coarse:min-h-10 ${group === g ? 'border-sky-500 bg-sky-900 text-sky-100' : 'border-slate-600 text-slate-300'}`}>
            {g || 'Todos'}
          </button>
        ))}
      </div>
      {list.some((c) => hasPosition(c) && !fixedPosition(c)) && (
        <div>
          <p className="mb-1 text-xs text-slate-400">Posição das próximas linhas{!chosen && <b className="text-amber-200"> — escolha para poder acrescentar</b>}</p>
          <PositionPicker value={chosen} onChange={setChosen} />
        </div>
      )}
      <p className="min-h-8 text-xs text-emerald-300" role="status">{done}</p>
      {all && !list.length && <Note>Nenhum elemento corresponde à pesquisa.</Note>}
      {type === 'spray' ? (
        <div className="divide-y divide-slate-800 rounded-lg border border-slate-800">
          {list.map((c) => <SprayRow key={`${c.id}-${c.version}`} c={c} position={positionOf(c)} onAdd={add} />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {list.map((c) => <ManualCard key={`${c.id}-${c.version}`} c={c} position={positionOf(c)} open={openId === c.id} onOpen={() => setOpenId(openId === c.id ? null : c.id)} onAdd={add} />)}
        </div>
      )}
    </div>
  );
}

type Add = (c: CatalogItem, qty: number, variant?: string, bars?: Bars) => Promise<boolean>;

type Pos = LinePosition | null | undefined;
function SprayRow({ c, position, onAdd }: { c: CatalogItem; position: Pos; onAdd: Add }) {
  const [t, setT] = useState('');
  const qty = parseQty(t);
  const area = qty === null ? null : lineArea({ factor: c.factor, qty: qty * passes(position ?? undefined) });
  const go = async () => {
    if (qty !== null && (await onAdd(c, qty))) setT('');
  };
  return (
    <form className="flex items-center gap-2 px-2 py-1.5" onSubmit={(e) => (e.preventDefault(), void go())}>
      {(needsImage(c) || c.images[0]?.hash) && <MarkImage hash={c.images[0]?.hash ?? null} of={c.id} alt={c.name} className="h-10 w-12" />}
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-tight">{c.name}</span>
        <span className="block text-xs text-slate-400">
          {[c.code, c.group].filter(Boolean).join(' · ')} · fator {fmtFactor(c.factor)}{position === 'guias' && ' · guias × 2'}
          {area !== null && <b className="text-sky-300"> · {fmt(area)} m²</b>}
        </span>
      </span>
      <input className={`${input} !w-[4.5rem] text-right`} inputMode="decimal" value={t} onChange={(e) => setT(e.target.value)} placeholder={c.unit} aria-label={`Quantidade em ${c.unit}: ${c.name}`} aria-invalid={t !== '' && qty === null} />
      <button className={`${btnMain} !px-3 text-base`} disabled={qty === null || position === null} aria-label={`Acrescentar ${c.name}`}>+</button>
    </form>
  );
}

function ManualCard({ c, position, open, onOpen, onAdd }: { c: CatalogItem; position: Pos; open: boolean; onOpen: () => void; onAdd: Add }) {
  const [t, setT] = useState('');
  const [variant, setVariant] = useState('');
  const [added, setAdded] = useState(0);
  const variants = c.images.filter((i) => i.label);
  const hash = (variants.length ? c.images.find((i) => i.label === variant) : c.images[0])?.hash ?? null;
  const qty = parseQty(t);
  const whole = c.unit !== 'un' || qty === null || Number.isInteger(qty);
  const area = qty === null ? null : lineArea({ factor: c.factor, qty: qty * passes(position ?? undefined) });
  const go = async () => {
    if (qty !== null && whole && (await onAdd(c, qty, variant))) setT('');
  };
  return (
    <div className={`rounded-xl border p-2 ${open ? 'col-span-full border-sky-600 bg-slate-800/60' : 'border-slate-700'}`}>
      <button className={`flex w-full gap-3 text-left ${open ? 'items-center' : 'flex-col'}`} onClick={onOpen} aria-expanded={open}>
        {variants.length > 1 && !open ? (
          <span className="grid w-full grid-cols-4 gap-1">{variants.map((v) => <MarkImage key={v.label} hash={v.hash} of={c.id} variant={v.label} alt={v.label} className="h-14 w-full" />)}</span>
        ) : (
          (needsImage(c) || hash) && <MarkImage hash={hash} of={c.id} variant={variant} alt={c.name} className={open ? 'h-20 w-28' : 'h-16 w-full'} />
        )}
        <span className="min-w-0">
          <span className="block text-xs text-slate-400">{[c.code || 'sem código', c.group].join(' · ')}</span>
          <span className="block text-sm font-medium leading-tight">{c.name}</span>
          <span className="block text-xs text-slate-400">fator {fmtFactor(c.factor)} · {c.unit}</span>
        </span>
      </button>
      {open && hasBars(c) && <div className="mt-3"><BarsForm key={added} label="Acrescentar" onSubmit={async (b) => (await onAdd(c, barsQty(b), '', b)) && setAdded(added + 1)} /></div>}
      {open && !hasBars(c) && (
        <form className="mt-3 space-y-2" onSubmit={(e) => (e.preventDefault(), void go())}>
          {variants.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="radiogroup" aria-label="Símbolo">
              {variants.map((v) => (
                <button type="button" key={v.label} role="radio" aria-checked={variant === v.label} onClick={() => setVariant(v.label)} className={`flex items-center gap-2 rounded-lg border p-1.5 text-left text-xs ${variant === v.label ? 'border-sky-500 bg-sky-950' : 'border-slate-600'}`}>
                  <MarkImage hash={v.hash} of={c.id} variant={v.label} alt={v.label} className="h-9 w-12" />
                  {v.label}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <input autoFocus className={`${input} flex-1`} inputMode={c.unit === 'un' ? 'numeric' : 'decimal'} value={t} onChange={(e) => setT(e.target.value)} placeholder={`Qtd. (${c.unit})`} aria-label={`Quantidade em ${c.unit}`} />
            <span className="w-20 shrink-0 text-right text-sm font-semibold text-sky-300">{area === null ? '—' : `${fmt(area)} m²`}</span>
            <button className={btnMain} disabled={qty === null || !whole || position === null || (variants.length > 0 && !variant)}>Acrescentar</button>
          </div>
          {!whole && <p className="text-xs text-amber-300">Em unidades, indique um número inteiro.</p>}
          {variants.length > 0 && !variant && <p className="text-xs text-slate-400">Escolha primeiro o símbolo pintado.</p>}
          {c.factor === null && <p className="text-xs text-amber-300">Fator por confirmar: pode registar, mas não submeter até ser confirmado no catálogo.</p>}
        </form>
      )}
    </div>
  );
}
