/** Pessoas e cargos da empresa: só o administrador os muda (o servidor verifica e regista). */
import { useEffect, useState } from 'react';
import { useSyncStore } from '../sync/syncStore';
import AddPerson from './AddPerson';
import { CARGOS, CARGO_LABEL, CARGO_TEXT, type Cargo, type CompanyPerson } from './cargo';

export default function CompanyPanel({ onBack }: { onBack: () => void }) {
  const { people, setCargo, user } = useSyncStore();
  const [list, setList] = useState<CompanyPerson[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // volta a ler a lista ao abrir e depois de adicionar alguém
  useEffect(() => {
    if (!adding) void people().then(setList, (e: Error) => setMsg({ ok: false, text: e.message }));
  }, [people, adding]);

  const change = async (p: CompanyPerson, cargo: Cargo) => {
    const me = p.userId === user?.id;
    if (cargo === 'administrador' && !confirm(`Tornar ${p.name} administrador? Passa a ver e a gerir todos os projetos, com preços, e a poder mudar os cargos.`)) return;
    if (me && !confirm(`Deixar de ser administrador? Passa a ${CARGO_LABEL[cargo].toLowerCase()} e só outro administrador lhe pode devolver o cargo.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const next = await setCargo(p.userId, cargo);
      if (me) return onBack();
      setList(next);
      setMsg({ ok: true, text: `${p.name} passou a ${CARGO_LABEL[cargo].toLowerCase()}. Conta para essa pessoa na próxima sincronização.` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button onClick={onBack} className="min-w-8 text-slate-400 hover:text-slate-200 pointer-coarse:min-h-11" aria-label="Voltar">←</button>
        <h3 className="min-w-0 flex-1 truncate font-semibold">Pessoas e cargos</h3>
      </div>
      {msg && <p role="status" className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg.text}</p>}
      {adding ? <AddPerson onDone={() => setAdding(false)} /> : <button onClick={() => { setMsg(null); setAdding(true); }} className="w-full rounded bg-sky-600 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-500 pointer-coarse:min-h-11">+ Adicionar pessoa</button>}
      {!list && !msg && <p className="text-xs text-slate-400">A carregar…</p>}
      {list && (
        <ul className="space-y-1.5">
          {list.map((p) => (
            <li key={p.userId} className="space-y-1.5 rounded-lg bg-slate-800 p-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{p.name}{p.userId === user?.id && ' (a sua conta)'}</p>
                <p className="truncate text-xs text-slate-400">{p.email !== p.name && `${p.email} · `}{p.cargo === 'administrador' ? 'todos os projetos' : `${p.projects} projeto(s)`}</p>
              </div>
              <select aria-label={`Cargo de ${p.name}`} disabled={busy} value={p.cargo} onChange={(e) => void change(p, e.target.value as Cargo)} className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm pointer-coarse:min-h-11">
                {CARGOS.map((c) => <option key={c} value={c}>{CARGO_LABEL[c]}</option>)}
              </select>
            </li>
          ))}
        </ul>
      )}
      <dl className="space-y-1.5 border-t border-slate-700 pt-2 text-xs">
        {CARGOS.map((c) => <div key={c}><dt className="font-semibold">{CARGO_LABEL[c]}</dt><dd className="text-slate-400">{CARGO_TEXT[c]}</dd></div>)}
      </dl>
      <p className="text-[11px] leading-snug text-slate-500">Um coordenador ou utilizador não vê nenhum projeto até ser adicionado a um. O “Projeto local” de cada pessoa é só dela.</p>
    </div>
  );
}
