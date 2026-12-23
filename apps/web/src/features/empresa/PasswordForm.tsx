/** Mudar a palavra-passe. Com a provisória pede só a nova; depois, também a atual. */
import { useState, type FormEvent } from 'react';
import { useSyncStore } from '../sync/syncStore';
import { passwordProblem } from './account';

const field = 'w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm pointer-coarse:min-h-11';

export default function PasswordForm() {
  const { user, changePassword } = useSyncStore();
  const provisional = !!user?.provisional;
  const [open, setOpen] = useState(false);
  const [askCurrent, setAskCurrent] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!user) return null;
  const needCurrent = !provisional || askCurrent;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad = passwordProblem(next, repeat);
    if (bad) return setMsg({ ok: false, text: bad });
    setBusy(true);
    setMsg(null);
    try {
      await changePassword(next, needCurrent ? current : null);
      setCurrent('');
      setNext('');
      setRepeat('');
      setOpen(false);
      setMsg({ ok: true, text: 'Palavra-passe mudada. Use a nova na próxima vez que entrar.' });
    } catch (x) {
      if (/palavra-passe atual/.test((x as Error).message)) setAskCurrent(true);
      setMsg({ ok: false, text: (x as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const text = msg && <p role="status" className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg.text}</p>;
  if (!provisional && !open)
    return (
      <div className="space-y-1">
        {text}
        <button onClick={() => { setMsg(null); setOpen(true); }} className="text-xs text-slate-400 underline hover:text-slate-200 pointer-coarse:min-h-11">Mudar palavra-passe</button>
      </div>
    );
  return (
    <form onSubmit={submit} className={`space-y-2 rounded-lg border p-2.5 ${provisional ? 'border-amber-600' : 'border-slate-600'}`}>
      <h4 className="text-sm font-semibold">{provisional ? 'Escolha a sua palavra-passe' : 'Mudar palavra-passe'}</h4>
      {provisional && <p className="text-xs text-slate-300">Está a usar uma palavra-passe provisória, que outra pessoa conhece.</p>}
      {/* para o gestor de palavras-passe do telemóvel saber de que conta se trata */}
      <input type="email" autoComplete="username" value={user.email} readOnly hidden />
      {needCurrent && <input type="password" required autoComplete="current-password" aria-label="Palavra-passe atual" placeholder="Palavra-passe atual" className={field} value={current} onChange={(e) => setCurrent(e.target.value)} />}
      <input type="password" required autoComplete="new-password" aria-label="Palavra-passe nova" placeholder="Palavra-passe nova (8 ou mais)" className={field} value={next} onChange={(e) => setNext(e.target.value)} />
      <input type="password" required autoComplete="new-password" aria-label="Repetir a palavra-passe nova" placeholder="Repetir a nova" className={field} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      {text}
      <div className="flex gap-2">
        <button disabled={busy} className="flex-1 rounded bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 pointer-coarse:min-h-11">{busy ? 'A guardar…' : 'Guardar'}</button>
        {!provisional && <button type="button" disabled={busy} onClick={() => { setOpen(false); setMsg(null); }} className="rounded border border-slate-600 px-3 py-2 text-xs hover:bg-slate-800 pointer-coarse:min-h-11">Cancelar</button>}
      </div>
    </form>
  );
}
