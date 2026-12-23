/** Escolha do período, igual no auto e na memória de cálculo. */
import { fmtDay } from '../producao/model';
import { input } from '../producao/ui';
import type { Range } from './auto';

export const monthName = (m: string) => {
  const s = new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
  return s[0].toUpperCase() + s.slice(1);
};
export const periodText = (month: string, r: Range) => (month ? `${monthName(month)} (${fmtDay(r.from)} a ${fmtDay(r.to)})` : 'Desde o início');

export function PeriodSelect({ label, months, value, onChange }: { label: string; months: string[]; value: string; onChange: (m: string) => void }) {
  const all = [...new Set([value, ...months])].filter(Boolean).sort().reverse();
  return (
    <label className="block text-xs text-slate-400">{label}
      <select className={`${input} mt-1`} value={value} onChange={(e) => onChange(e.target.value)}>
        {all.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
        <option value="">Desde o início</option>
      </select>
    </label>
  );
}
