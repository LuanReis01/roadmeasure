/** Corrigir ou acrescentar uma linha da lista de preços. */
import { useState } from 'react';
import { Note, btn, btnDanger, btnMain, input } from '../producao/ui';
import type { LpuItem } from './lpuModel';
import { cell } from './table';
import { parseNumber } from './units';

const show = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
export default function ItemForm({ item, onSave, onCancel, onDelete }: { item: LpuItem; onSave: (i: LpuItem) => void; onCancel: () => void; onDelete?: () => void }) {
  const [v, setV] = useState({ code: item.code, text: item.text, unit: item.unit, qty: show(item.qty), price: show(item.price) });
  const [err, setErr] = useState('');
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const save = () => {
    const qty = parseNumber(cell(v.qty));
    const price = parseNumber(cell(v.price));
    if (!v.text.trim() && !v.code.trim()) return setErr('Escreva a designação.');
    if (v.qty.trim() && qty === null) return setErr('A quantidade não é um número.');
    if (v.price.trim() && price === null) return setErr('O preço não é um número.');
    onSave({ ...item, code: v.code.trim(), text: v.text.trim(), ...(item.kind === 'artigo' ? { unit: v.unit.trim(), qty, price } : {}) });
  };
  return (
    <form className="space-y-2 rounded-xl border border-sky-700 bg-slate-900 p-3" onSubmit={(e) => (e.preventDefault(), save())}>
      <label className="block text-xs text-slate-400">Número do artigo<input className={`${input} mt-1`} maxLength={40} value={v.code} onChange={set('code')} /></label>
      <label className="block text-xs text-slate-400">Designação<textarea className={`${input} mt-1`} rows={3} maxLength={4000} value={v.text} onChange={set('text')} /></label>
      {item.kind === 'artigo' && (
        <div className="grid grid-cols-3 gap-2">
          <label className="block text-xs text-slate-400">Unidade<input className={`${input} mt-1`} maxLength={20} value={v.unit} onChange={set('unit')} placeholder="ml, m², un" /></label>
          <label className="block text-xs text-slate-400">Quantidade<input className={`${input} mt-1`} inputMode="decimal" value={v.qty} onChange={set('qty')} /></label>
          <label className="block text-xs text-slate-400">Preço (€)<input className={`${input} mt-1`} inputMode="decimal" value={v.price} onChange={set('price')} /></label>
        </div>
      )}
      {err && <Note tone="error">{err}</Note>}
      <div className="flex flex-wrap gap-2">
        <button className={`${btnMain} flex-1`}>Gravar</button>
        <button type="button" className={`${btn} flex-1`} onClick={onCancel}>Cancelar</button>
        {onDelete && <button type="button" className={btnDanger} onClick={onDelete}>Tirar da lista</button>}
      </div>
    </form>
  );
}
