/** Memória de cálculo: cada medição com a imagem, o fator × quantidade e a área; subtotais por grupo. */
import { useState, type ReactNode } from 'react';
import type { LinePatch } from './docRepo';
import { POSITION_LABEL, TYPE_LABEL, byGroup, calcText, fmt, fmtFactor, lineArea, lineName, hasPosition, measuredOf, needsImage, parseQty, passes, qtyText, totals, type Bars, type CatalogItem, type LinePosition, type MarkType, type ProdLine } from './model';
import { useParts } from '../../components/parts';
import { Field, MarkImage, PositionPicker, btn, btnDanger } from './ui';

export interface LineActions {
  update: (id: string, p: LinePatch) => void;
  remove: (id: string) => void;
  position: (id: string, p: LinePosition) => void;
  refresh: (id: string, c: CatalogItem) => void;
  photo?: (id: string) => void;
}

/** As linhas de um grupo, por partes; os totais do grupo e do tipo contam sempre todas. */
function Rows({ lines, children }: { lines: ProdLine[]; children: (l: ProdLine) => ReactNode }) {
  const { shown, more } = useParts(lines, '');
  return (
    <>
      {shown.map(children)}
      {more && <div className="px-2 pb-1.5">{more}</div>}
    </>
  );
}

export default function LinesTable({ lines, actions, catalog, photos, meta, detail }: {
  lines: ProdLine[];
  actions?: LineActions | ((l: ProdLine) => LineActions | undefined);
  catalog?: Map<string, CatalogItem>;
  photos?: Map<string, number>;
  /** mais uma linha de texto por medição (data, empreitada…) */
  meta?: (l: ProdLine) => string;
  detail?: (l: ProdLine) => ReactNode;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const act = (l: ProdLine) => (typeof actions === 'function' ? actions(l) : actions);
  const opens = !!(actions || detail);
  return (
    <div className="space-y-4">
      {(['spray', 'manual'] as MarkType[]).map((type) => {
        const ls = lines.filter((l) => l.type === type);
        if (!ls.length) return null;
        return (
          <div key={type}>
            <h4 className="mb-1 flex justify-between text-sm font-semibold">
              <span>Pintura {TYPE_LABEL[type]}</span>
              <span>{fmt(totals(ls).total)} m²</span>
            </h4>
            {byGroup(ls).map((g) => (
              <div key={g.group} className="mb-2 overflow-hidden rounded-lg border border-slate-800">
                <div className="flex justify-between bg-slate-800 px-2 py-1 text-xs font-semibold text-slate-300">
                  <span>{g.group}</span>
                  <span>{fmt(g.area)} m²</span>
                </div>
                <Rows lines={g.lines}>{(l) => (
                  <div key={l.id} className="border-t border-slate-800 first:border-t-0">
                    <button disabled={!opens} onClick={() => setSel(sel === l.id ? null : l.id)} aria-expanded={opens ? sel === l.id : undefined} className="flex w-full items-center gap-2 px-2 py-1.5 text-left">
                      {(needsImage(l) || l.imageHash) && <MarkImage hash={l.imageHash} of={l.elementId} variant={l.variant} alt={lineName(l)} className="h-11 w-14" />}
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm leading-tight">{lineName(l)}</span>
                        <span className="block text-xs text-slate-400">
                          {l.code && `${l.code} · `}{l.position && `${POSITION_LABEL[l.position]} · `}{l.bars ? calcText(l) : `${fmtFactor(l.factor)} × ${qtyText(l)}`}
                          {l.zone && ` · ${l.zone}`}
                          {photos?.get(l.id) ? ` · ${photos.get(l.id)} foto(s)` : ''}
                        </span>
                        {meta && <span className="block text-xs text-slate-500">{meta(l)}</span>}
                      </span>
                      <span className={`shrink-0 text-right text-sm font-semibold ${l.factor === null ? 'text-amber-300' : ''}`}>{l.factor === null ? 'fator por confirmar' : `${fmt(lineArea(l))} m²`}</span>
                    </button>
                    {sel === l.id && detail?.(l)}
                    {sel === l.id && act(l) && <EditLine l={l} a={act(l)!} newer={newer(l, catalog)} />}
                  </div>
                )}</Rows>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export const newer = (l: ProdLine, c?: Map<string, CatalogItem>) => {
  const x = c?.get(l.elementId);
  return x && x.version > l.catalogVersion ? x : undefined;
};

export function EditLine({ l, a, newer: c }: { l: ProdLine; a: LineActions; newer?: CatalogItem }) {
  const [bad, setBad] = useState(false);
  const bar = (label: string, k: keyof Bars, b: Bars) => (
    <Field label={label} inputMode={k === 'n' ? 'numeric' : 'decimal'} value={String(b[k]).replace('.', ',')} onSave={(t) => {
      const v = parseQty(t);
      const ok = v !== null && (k !== 'n' || Number.isInteger(v));
      setBad(!ok);
      if (ok) a.update(l.id, { bars: { ...b, [k]: v } });
    }} />
  );
  return (
    <div className="space-y-2 bg-slate-800/40 p-2">
      {l.bars && <div className="grid grid-cols-3 items-end gap-2">{bar('Quantidade', 'n', l.bars)}{bar('Comprimento (m)', 'length', l.bars)}{bar('Largura (m)', 'width', l.bars)}</div>}
      <div className={l.bars ? '' : 'grid grid-cols-2 gap-2'}>
        {!l.bars && <Field label={l.position === 'guias' ? `Comprimento medido (${l.unit}), conta × 2` : `Quantidade (${l.unit})`} inputMode="decimal" value={String(measuredOf(l)).replace('.', ',')} onSave={(t) => {
          const q = parseQty(t);
          const ok = q !== null && (l.unit !== 'un' || Number.isInteger(q));
          setBad(!ok);
          if (ok) a.update(l.id, { qty: q * passes(l.position) });
        }} />}
        <Field label="Local / zona" value={l.zone} onSave={(zone) => a.update(l.id, { zone })} />
      </div>
      {hasPosition(l) && <PositionPicker item={l} value={l.position} onChange={(p) => p !== l.position && a.position(l.id, p)} />}
      {bad && <p className="text-xs text-amber-300">Quantidade inválida: não foi gravada.</p>}
      <Field label="Observações" value={l.notes} onSave={(notes) => a.update(l.id, { notes })} />
      <p className="text-[11px] text-slate-500">Catálogo v{l.catalogVersion} · registada por {l.by}</p>
      {c && (
        <p className="text-xs text-amber-200">
          O catálogo tem uma versão mais recente (v{c.version}, fator {fmtFactor(c.factor)}). Esta medição mantém a v{l.catalogVersion}.{' '}
          <button className="underline" onClick={() => a.refresh(l.id, c)}>Passar para a v{c.version}</button>
        </p>
      )}
      <div className="flex gap-2">
        {a.photo && <button className={`${btn} flex-1`} onClick={() => a.photo!(l.id)}>Fotografar</button>}
        <button className={`${btnDanger} flex-1`} onClick={() => a.remove(l.id)}>Retirar</button>
      </div>
    </div>
  );
}
