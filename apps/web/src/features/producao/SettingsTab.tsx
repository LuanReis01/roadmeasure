/** Empreitada: dados por omissão, passos de validação e funções de cada pessoa (altera quem gere o projeto). */
import { useEffect, useState } from 'react';
import { measureDb, type LocalProject } from '../measure/db';
import { CARGO_LABEL, canManage } from '../empresa/cargo';
import { ROLE_LABEL } from '../measure/projects';
import { saveSettings, setFunctions } from './actions';
import { DEFAULT_WORKFLOW, FUNCS, FUNC_LABEL, STEPS, STEP_LABEL, type ProdFunc, type Step } from './model';
import { Note, btnMain, input, useLive } from './ui';

export default function SettingsTab({ project }: { project: LocalProject | undefined }) {
  const id = project?.id ?? '';
  const s = useLive(() => measureDb.prodSettings.get(id), [id]);
  const [form, setForm] = useState({ cliente: '', local: '', centroCusto: '', workflow: DEFAULT_WORKFLOW as Step[] });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  useEffect(() => {
    if (s) setForm({ cliente: s.cliente, local: s.local, centroCusto: s.centroCusto, workflow: s.workflow });
  }, [s]);
  if (!project) return <div className="p-3"><Note>Escolha uma empreitada em cima para ver as definições.</Note></div>;
  if (!s)
    return (
      <div className="mx-auto max-w-3xl p-3">
        <Note tone="warn">As definições desta empreitada ainda não chegaram da base central. Entre com a sua conta e sincronize. Até lá pode criar folhas e diários: ficam guardados neste aparelho.</Note>
      </div>
    );
  const owner = !!project.remoteId && canManage(project);
  const cargos = s.people.some((p) => p.cargo);
  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: 'info', text: ok });
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const toggle = (userId: string, funcs: ProdFunc[], f: ProdFunc) => void run(() => setFunctions(id, userId, funcs.includes(f) ? funcs.filter((x) => x !== f) : [...funcs, f]), 'Funções gravadas.');
  const noOne = s.workflow.filter((w) => !s.people.some((p) => p.funcs.includes(w)));

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 pb-24">
      <h2 className="text-lg font-semibold">{project.name}</h2>
      {!owner && <Note>Só {cargos ? 'um administrador ou coordenador' : 'o dono da empreitada'} altera estas definições. As suas funções: {s.mine.length ? s.mine.map((f) => FUNC_LABEL[f]).join(', ') : 'nenhuma atribuída'}.</Note>}
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      <fieldset disabled={!owner || busy} className="space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-3">
        <legend className="px-1 text-sm font-semibold">Dados que entram nos registos novos</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {([['cliente', 'Cliente'], ['local', 'Local'], ['centroCusto', 'Centro de custo']] as const).map(([k, l]) => (
            <label key={k} className="block"><span className="mb-1 block text-xs text-slate-400">{l}</span><input className={input} value={form[k]} maxLength={200} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>
          ))}
        </div>
        <div>
          <p className="mb-1 text-xs text-slate-400">Passos de validação, por esta ordem</p>
          {STEPS.map((w) => (
            <label key={w} className="flex items-center gap-2 py-1.5 text-sm">
              <input type="checkbox" checked={form.workflow.includes(w)} onChange={() => setForm({ ...form, workflow: STEPS.filter((x) => (x === w ? !form.workflow.includes(w) : form.workflow.includes(x))) })} />
              {STEP_LABEL[w]}
            </label>
          ))}
          <p className="text-xs text-slate-500">Os registos já submetidos mantêm os passos que tinham.</p>
        </div>
        {owner && <button className={`${btnMain} w-full`} disabled={busy || !form.workflow.length} onClick={() => void run(() => saveSettings(id, form), 'Definições gravadas.')}>Gravar definições</button>}
      </fieldset>

      <section className="space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-3">
        <h3 className="text-sm font-semibold">Funções de cada pessoa</h3>
        {!cargos && noOne.length > 0 && <Note tone="warn">Sem ninguém atribuído: {noOne.map((w) => STEP_LABEL[w]).join(', ')}. Os registos ficam parados nesse passo.</Note>}
        {s.people.map((p) => (
          <fieldset key={p.userId} disabled={!owner || busy} className="rounded-lg bg-slate-800/50 p-2">
            <legend className="sr-only">{p.name}</legend>
            <p className="mb-1 text-sm font-medium">{p.name} <span className="text-xs font-normal text-slate-400">({p.cargo ? CARGO_LABEL[p.cargo] : ROLE_LABEL[p.role]})</span></p>
            {p.cargo && p.cargo !== 'utilizador' && p.role !== 'leitor' ? <p className="text-xs text-slate-400">Pode validar os registos, pelo cargo que tem.</p> : <div className="grid sm:grid-cols-2">
              {FUNCS.map((f) => <label key={f} className="flex items-center gap-2 py-1.5 text-sm"><input type="checkbox" checked={p.funcs.includes(f)} onChange={() => toggle(p.userId, p.funcs, f)} />{FUNC_LABEL[f]}</label>)}
            </div>}
          </fieldset>
        ))}
        <p className="text-xs text-slate-500">{cargos && 'Os administradores validam em todos os projetos, mesmo sem aparecerem aqui. '}Para juntar pessoas à empreitada, use o menu de projetos, no cabeçalho do mapa.</p>
      </section>
    </div>
  );
}
