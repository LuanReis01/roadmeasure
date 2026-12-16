/** Camadas do inventário (E9): mostrar/esconder por categoria e por levantamento. */
import { catalog } from './catalog';
import { useElementStore } from './elementStore';

export default function ElementLayersControl() {
  const { visible, hidden, allSurveys, list, setPrefs } = useElementStore();
  const cats = [...new Set([...catalog().map((c) => c.name), ...list.map((e) => e.category)])];
  const color = (n: string) => catalog().find((c) => c.name === n)?.color ?? '#94a3b8';
  const count = (n: string) => list.filter((e) => e.category === n && !e.archivedAt).length;
  return (
    <div>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Inventário</h3>
      <label className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-800">
        <input type="checkbox" checked={visible} onChange={(e) => setPrefs({ visible: e.target.checked })} /> Elementos no mapa
      </label>
      <label className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-800" title="Por omissão só aparece o levantamento (projeto) ativo">
        <input type="checkbox" checked={allSurveys} onChange={(e) => setPrefs({ allSurveys: e.target.checked })} /> Todos os levantamentos deste aparelho
      </label>
      {visible && (
        <ul className="mt-1 space-y-0.5 px-2">
          {cats.map((c) => (
            <li key={c}>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={!hidden.includes(c)} onChange={(e) => setPrefs({ hidden: e.target.checked ? hidden.filter((h) => h !== c) : [...hidden, c] })} />
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color(c) }} />
                <span className="flex-1">{c}</span>
                <span className="text-slate-500">{count(c)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
