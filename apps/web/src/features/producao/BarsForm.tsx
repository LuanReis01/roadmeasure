/** Passadeiras e barras de paragem: quantas são e o comprimento; a largura já vem preenchida. */
import { useState } from 'react';
import { BAR_WIDTH, barsQty, barsText, fmt, parseQty, type Bars } from './model';
import { btnMain, input } from './ui';

export default function BarsForm({ label, onSubmit }: { label: string; onSubmit: (b: Bars) => void | Promise<unknown> }) {
  const [n, setN] = useState('');
  const [length, setLength] = useState('');
  const [width, setWidth] = useState(BAR_WIDTH.toFixed(2).replace('.', ','));
  const count = parseQty(n);
  const whole = count === null || Number.isInteger(count);
  const [l, w] = [parseQty(length), parseQty(width)];
  const bars: Bars | null = count !== null && whole && l !== null && w !== null ? { n: count, length: l, width: w } : null;
  const field = (text: string, value: string, set: (v: string) => void, mode: 'numeric' | 'decimal', bad: boolean) => (
    <label className="flex min-w-0 flex-col justify-end text-xs text-slate-400">
      {text}
      <input className={`${input} mt-1`} inputMode={mode} value={value} onChange={(e) => set(e.target.value)} aria-invalid={bad} />
    </label>
  );
  return (
    <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault();
      if (bars) void onSubmit(bars);
    }}>
      <div className="grid grid-cols-3 gap-2">
        {field('Quantidade', n, setN, 'numeric', n !== '' && (count === null || !whole))}
        {field('Comprimento (m)', length, setLength, 'decimal', length !== '' && l === null)}
        {field('Largura (m)', width, setWidth, 'decimal', w === null)}
      </div>
      <p className="text-center text-sm text-slate-300" role="status">
        {bars ? <>{barsText(bars)} = <b className="text-sky-300">{fmt(barsQty(bars))} m²</b></> : !whole ? 'A quantidade é um número inteiro.' : 'Indique quantas são e o comprimento de cada uma.'}
      </p>
      <button className={`${btnMain} w-full`} disabled={!bars}>{label}</button>
    </form>
  );
}
