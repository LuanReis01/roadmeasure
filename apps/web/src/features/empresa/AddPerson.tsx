/** "Adicionar pessoa": o administrador cria a conta e recebe uma palavra-passe provisória para entregar. */
import { useState, type FormEvent } from 'react';
import { shareUrl } from '../../pwa/access';
import { LOCAL_PROJECT_ID } from '../measure/db';
import { useSyncStore } from '../sync/syncStore';
import { inviteText, type CreatedPerson } from './account';
import { canShare, CARGOS, CARGO_LABEL, type Cargo } from './cargo';

const field = 'w-full rounded border border-slate-600 bg-slate-900 px-2 py-1.5 text-sm pointer-coarse:min-h-11';
const button = 'rounded px-3 py-2 text-sm font-semibold disabled:opacity-50 pointer-coarse:min-h-11';

export default function AddPerson({ onDone }: { onDone: () => void }) {
  const { createPerson, addMember, projects, activeProject } = useSyncStore();
  const options = projects.filter((p) => p.id !== LOCAL_PROJECT_ID && p.remoteId && canShare(p));
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [cargo, setCargo] = useState<Cargo>('utilizador');
  const [project, setProject] = useState(options.some((p) => p.id === activeProject) ? activeProject : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ person: CreatedPerson; notes: string[] } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (cargo === 'administrador' && !confirm(`Criar ${name.trim()} como administrador? Vê e gere todos os projetos, com preços, e pode mudar os cargos.`)) return;
    setBusy(true);
    setError(null);
    try {
      const person = await createPerson({ name, email, cargo });
      const notes: string[] = [];
      if (person.again) notes.push('A conta já existia, mas nunca tinha sido usada. A palavra-passe anterior deixou de servir.');
      if (!person.cargo) notes.push('O cargo não ficou definido: escolha-o na lista de pessoas.');
      if (project && cargo !== 'administrador') {
        const n = options.find((p) => p.id === project)?.name;
        // a conta já existe: uma falha aqui não pode esconder a palavra-passe
        await addMember(project, person.email, 'editor').then(
          () => notes.push(`Já tem acesso ao projeto “${n}”.`),
          (x: Error) => notes.push(`Não ficou no projeto “${n}” (${x.message}). Junte-a em Partilhar.`),
        );
      }
      setMade({ person, notes });
    } catch (x) {
      setError((x as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (made) return <Created {...made} onDone={onDone} />;
  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-sky-800 p-2.5">
      <h4 className="text-sm font-semibold">Adicionar pessoa</h4>
      <label className="block text-xs text-slate-400">Nome
        <input required minLength={2} maxLength={80} autoComplete="off" className={`${field} mt-0.5 text-slate-100`} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="block text-xs text-slate-400">E-mail
        <input required type="email" autoComplete="off" className={`${field} mt-0.5 text-slate-100`} value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="block text-xs text-slate-400">Cargo
        <select className={`${field} mt-0.5 text-slate-100`} value={cargo} onChange={(e) => setCargo(e.target.value as Cargo)}>
          {[...CARGOS].reverse().map((c) => <option key={c} value={c}>{CARGO_LABEL[c]}</option>)}
        </select>
      </label>
      {cargo !== 'administrador' && options.length > 0 && (
        <label className="block text-xs text-slate-400">Juntar já ao projeto
          <select className={`${field} mt-0.5 text-slate-100`} value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">Nenhum, por agora</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button disabled={busy} className={`${button} flex-1 bg-sky-600 text-white hover:bg-sky-500`}>{busy ? 'A criar…' : 'Criar conta'}</button>
        <button type="button" disabled={busy} onClick={onDone} className={`${button} border border-slate-600 font-normal hover:bg-slate-800`}>Cancelar</button>
      </div>
    </form>
  );
}

function Created({ person, notes, onDone }: { person: CreatedPerson; notes: string[]; onDone: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const text = inviteText(person, shareUrl());
  const copy = (why = '') => navigator.clipboard.writeText(text).then(() => setMsg(`${why}Copiado: cole na mensagem para ${person.name}.`), () => setMsg(`${why}Não foi possível copiar: escreva a palavra-passe à mão.`));
  const send = async () => {
    if (typeof navigator.share !== 'function') return copy();
    try {
      await navigator.share({ title: 'RoadMeasure', text });
      setMsg(null);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') await copy('A partilha não abriu. ');
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-emerald-700 p-2.5" role="status">
      <h4 className="text-sm font-semibold">Conta de {person.name} pronta</h4>
      <dl className="space-y-1.5 text-xs">
        <div><dt className="text-slate-400">E-mail</dt><dd className="select-all break-all text-sm">{person.email}</dd></div>
        <div><dt className="text-slate-400">Palavra-passe provisória</dt><dd className="select-all font-mono text-lg">{person.password}</dd></div>
      </dl>
      {notes.map((n) => <p key={n} className="text-xs text-slate-300">{n}</p>)}
      <p className="text-xs text-amber-200">Só aparece agora. Entregue-a só a esta pessoa, que escolhe a sua ao entrar.</p>
      <div className="flex gap-2">
        <button onClick={() => void send()} className={`${button} flex-1 bg-sky-600 text-white hover:bg-sky-500`}>Enviar</button>
        <button onClick={() => void copy()} className={`${button} flex-1 border border-slate-600 font-normal hover:bg-slate-800`}>Copiar</button>
      </div>
      {msg && <p className="text-xs text-slate-300">{msg}</p>}
      <button onClick={() => (msg || confirm('Já guardou ou entregou a palavra-passe provisória? Não volta a aparecer.')) && onDone()} className={`${button} w-full border border-slate-600 font-normal hover:bg-slate-800`}>Concluir</button>
    </div>
  );
}
