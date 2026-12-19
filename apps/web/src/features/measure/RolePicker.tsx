/** Só medir, eixo, guias ou as duas coisas (Linha, 2 pontos e percursos). */
import { ROLE_LABEL, type LineRole } from './lineRole';

const OPTIONS: [LineRole | null, string, string][] = [
  [null, 'Só medir', 'Comprimento simples'],
  ['eixo', ROLE_LABEL.eixo, 'Conta uma vez'],
  ['guias', `${ROLE_LABEL.guias} (× 2)`, 'Lado direito e lado esquerdo da mesma estrada'],
  ['ambos', ROLE_LABEL.ambos, 'Uma vez o eixo e duas vezes as guias'],
];

export default function RolePicker({ value, onChange, disabled }: { value: LineRole | null; onChange: (r: LineRole | null) => void; disabled?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="radiogroup" aria-label="O que está a medir">
      {OPTIONS.map(([v, label, title]) => (
        <button
          key={label}
          type="button"
          role="radio"
          aria-checked={value === v}
          title={title}
          disabled={disabled}
          onClick={() => onChange(v)}
          className={`rounded-lg border px-2 py-2 text-xs font-medium disabled:opacity-40 pointer-coarse:min-h-11 pointer-coarse:text-sm ${value === v ? 'border-rose-400 bg-rose-600/30 text-white' : 'border-slate-600 text-slate-300 hover:bg-slate-800'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
