/** Camadas do inventário (E9): mostrar/esconder por categoria e por levantamento. */
import { catalog } from './catalog';
import { useElementStore } from './elementStore';
import { DASH_PATTERN, symbolDataUrl, typeDash, typeShape } from './symbols';

/** Legenda dos símbolos por tipo (formas genéricas; o contorno no mapa é a cor do estado). */
function SymbolLegend() {
  return (
    <details className="mt-1 px-2 text-xs text-slate-300">
      <summary className="cursor-pointer text-slate-400">Símbolos por tipo</summary>
      <p className="mt-1 text-[11px] text-slate-500">Formas genéricas, não são os sinais oficiais. No mapa, o contorno indica o estado (verde bom … vermelho em falta).</p>
      {catalog().map((c) => (
        <div key={c.name} className="mt-1">
          <div className="text-[11px] font-semibold text-slate-400">{c.name}</div>
          <ul>
            {c.types.map((t) => {
              const url = symbolDataUrl(typeShape(t), c.color);
              const d = typeDash(t);
              return (
                <li key={t} className="flex items-center gap-1.5 py-0.5">
                  {url && <img src={url} alt="" width={14} height={14} />}
                  {c.geomKind === 'linha' && (
                    <svg width="22" height="6" aria-hidden>
                      <line x1="1" y1="3" x2="21" y2="3" stroke={c.color} strokeWidth="2.5" strokeDasharray={d === 'continua' ? undefined : DASH_PATTERN[d].map((v) => v * 2.5).join(' ')} />
                    </svg>
                  )}
                  <span>{t}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </details>
  );
}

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
      {visible && <SymbolLegend />}
    </div>
  );
}
