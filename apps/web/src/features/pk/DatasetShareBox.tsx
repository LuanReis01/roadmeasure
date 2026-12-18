import { useState } from 'react';
import { useSyncStore } from '../sync/syncStore';
import type { PkDataset } from './db';

const btn = 'rounded border border-slate-600 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50 pointer-coarse:py-2';

/** Partilhar um conjunto com os membros de um projeto, e deixar de partilhar. */
export default function DatasetShareBox({ d }: { d: PkDataset }) {
  const { configured, user, projects, shareDataset, unshareDataset } = useSyncStore();
  const [open, setOpen] = useState(false);
  const [project, setProject] = useState('');
  const [allowed, setAllowed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  const shares = d.shares ?? [];
  const targets = projects.filter((p) => !p.deletedAt && !p.revoked && p.role !== 'leitor' && !shares.some((s) => s.project === p.remoteId));
  if (!configured) return null;

  async function run(f: () => Promise<string | null>) {
    setBusy(true);
    setMsg(null);
    try {
      const warning = await f();
      setMsg(warning ? { text: warning, bad: true } : null);
    } catch (e) {
      setMsg({ text: navigator.onLine ? (e as Error).message : 'Sem rede. Tente de novo quando tiver ligação.', bad: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5 border-t border-slate-700 pt-2">
      {shares
        .filter((s) => s.canRemove)
        .map((s) => (
          <div key={s.project} className="flex items-center justify-between gap-2">
            <span className="min-w-0 break-words text-slate-300">{s.projectName}</span>
            <button
              className={`${btn} shrink-0`}
              disabled={busy || !user}
              onClick={() => {
                if (confirm(`Deixar de partilhar "${d.name}" no projeto "${s.projectName}"?\n\nOs colegas perdem o acesso já. A cópia deles é retirada quando sincronizarem.`)) void run(() => unshareDataset(d.id, s.project));
              }}
            >
              Deixar de partilhar
            </button>
          </div>
        ))}
      {!d.received && !open && (
        <button className={btn} onClick={() => (user ? setOpen(true) : setMsg({ text: 'Entre na sua conta (botão Entrar, no topo) para partilhar.', bad: true }))}>
          Partilhar com um projeto…
        </button>
      )}
      {!d.received && open && (
        <div className="space-y-2">
          <label className="block">
            <span className="text-slate-400">Projeto</span>
            <select className="mt-1 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm text-slate-100" value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">— escolher —</option>
              {targets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <p className="text-slate-400">Todos os membros deste projeto recebem os eixos e os PK, incluindo quem entrar depois. O ficheiro original não é enviado.</p>
          <label className="flex items-start gap-2 text-slate-200">
            <input type="checkbox" className="mt-0.5 accent-sky-500" checked={allowed} onChange={(e) => setAllowed(e.target.checked)} />
            Tenho autorização para partilhar estes dados com estas pessoas.
          </label>
          <div className="flex flex-wrap gap-1.5">
            <button
              className="rounded bg-sky-600 px-3 py-1 text-xs text-white hover:bg-sky-500 disabled:opacity-50 pointer-coarse:py-2"
              disabled={!project || !allowed || busy}
              onClick={() =>
                void run(async () => {
                  await shareDataset(d.id, project);
                  setOpen(false);
                  setProject('');
                  setAllowed(false);
                  return null;
                })
              }
            >
              {busy ? 'A partilhar…' : 'Partilhar'}
            </button>
            <button className={btn} disabled={busy} onClick={() => setOpen(false)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
      {msg && <p className={msg.bad ? 'text-amber-300' : 'text-cyan-200'}>{msg.text}</p>}
    </div>
  );
}
