/** Só medir, eixo, guias ou as duas coisas (Linha, 2 pontos e percursos). */
import { usePaintFlow } from '../producao/paintFlow';
import { useMeasureStore } from './measureStore';
import { ROLE_LABEL, type LineRole } from './lineRole';

const OPTIONS: [LineRole | null, string, string][] = [
  [null, 'Só medir', 'Comprimento simples'],
  ['eixo', ROLE_LABEL.eixo, 'Conta uma vez'],
  ['guias', `${ROLE_LABEL.guias} (× 2)`, 'Lado direito e lado esquerdo da mesma estrada'],
  ['ambos', ROLE_LABEL.ambos, 'Uma vez o eixo e duas vezes as guias'],
];

/** Nas ferramentas: o tipo do eixo só pode mudar pelo caminho num percurso GPS. */
export function RoadHint() {
  const go = () => {
    const d = useMeasureStore.getState().draft;
    if (d?.coords.length && !confirm('Cancelar a medição em curso e passar para o percurso?')) return;
    useMeasureStore.getState().cancel();
    usePaintFlow.getState().go({ at: 'estrada' });
  };
  return (
    <button type="button" onClick={go} className="w-full rounded-lg border border-amber-700 bg-amber-950/50 px-3 py-2 text-left text-xs text-amber-100 hover:bg-amber-900/60 pointer-coarse:min-h-11">
      O traço do eixo muda pelo caminho? <b className="underline">Medir em percurso</b>
    </button>
  );
}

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
