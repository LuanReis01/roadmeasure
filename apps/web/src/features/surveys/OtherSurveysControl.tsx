/** E8 — Camadas → Outros levantamentos: medições e fotografias dos restantes levantamentos (só leitura). */
import { useOtherSurveys } from './otherSurveys';

export default function OtherSurveysControl() {
  const { visible, data, surveys, setVisible } = useOtherSurveys();
  const n = data.features.length;
  return (
    <div>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Outros levantamentos</h3>
      <label className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-800">
        <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Medições, percursos e fotografias dos outros levantamentos
      </label>
      <p className="px-2 text-xs text-slate-400">
        {visible
          ? n
            ? `${surveys} levantamento(s) a cinzento tracejado, só para consulta. Toque num deles para ver de onde vem; para alterar, torne-o o levantamento ativo.`
            : 'Os outros levantamentos deste aparelho não têm medições nem fotografias com posição.'
          : 'Por omissão só aparece o levantamento ativo.'}
      </p>
    </div>
  );
}
