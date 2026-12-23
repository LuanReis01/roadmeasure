import { useEffect, useState, type FormEvent } from 'react';
import { LOCAL_PROJECT_ID, type LocalProject, type SurveyState } from '../measure/db';
import { canManageDeletion, readOnlyReason, ROLE_LABEL, SURVEY_STATE_LABEL, SURVEY_TYPES, surveySummary } from '../measure/projects';
import { CARGO_LABEL, NO_CREATE, canShare, myCargo, type CompanyPerson } from '../empresa/cargo';
import CompanyPanel from '../empresa/CompanyPanel';
import type { Member, Role } from './remote';
import { TOUCH, TOUCH_CLOSE } from '../../components/touch';
import { useSyncStore } from './syncStore';
import { useMeasureStore } from '../measure/measureStore';
import { useTrackStore } from '../track/trackStore';

const btn = 'rounded px-2 py-1 text-xs pointer-coarse:min-h-11';
const input = 'w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm';
/** Menu do cabeçalho: no telemóvel ocupa a largura do ecrã (não sai pela esquerda); no computador fica ancorado ao botão. */
export const HEADER_MENU =
  'fixed inset-x-2 top-[calc(3.5rem+env(safe-area-inset-top))] z-50 max-h-[calc(100dvh-4.5rem-env(safe-area-inset-top)-var(--rm-safe-bottom))] overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 p-3 text-sm text-slate-200 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-9 sm:w-80';

function roleText(p: LocalProject) {
  if (p.revoked) return 'Sem acesso';
  const cargo = myCargo();
  if (cargo && p.remoteId && p.role !== 'leitor') return p.id === LOCAL_PROJECT_ID && p.role === 'dono' ? 'Só seu' : `${CARGO_LABEL[cargo]}${p.own ? ' · criado por si' : ''}`;
  if (p.role) return ROLE_LABEL[p.role];
  return p.remoteId ? '' : 'Só neste dispositivo';
}

/** Projeto ativo (cabeçalho): escolher, criar e partilhar projetos. */
export default function ProjectMenu() {
  const { projects, activeProject } = useSyncStore();
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState<string | null>(null);
  const [survey, setSurvey] = useState<string | null>(null);
  const [company, setCompany] = useState(false);
  const active = projects.find((p) => p.id === activeProject);
  const ro = readOnlyReason(active);

  return (
    <div className="relative min-w-0 shrink">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`${TOUCH} max-w-[6.5rem] gap-1.5 rounded px-1.5 py-1 text-xs text-slate-300 hover:bg-slate-700 sm:max-w-[11rem] sm:px-2`}
        aria-expanded={open}
        title="Projeto ativo: as medições e os percursos novos entram neste projeto"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="shrink-0">
          <path d="M3 7h6l2 2h10v10H3z" />
        </svg>
        {/* R3: em ecrãs muito estreitos só o ícone (o nome fica no título e no menu), para a pesquisa ter espaço */}
        <span className="truncate max-[400px]:sr-only">{active?.name ?? 'Projeto local'}</span>
        {ro && <span className="hidden rounded bg-slate-700 px-1 text-[10px] text-slate-300 sm:inline">só leitura</span>}
      </button>
      {open && (
        <div className={HEADER_MENU}>
          {company ? (
            <CompanyPanel onBack={() => setCompany(false)} />
          ) : sharing ? (
            <MembersPanel projectId={sharing} onBack={() => setSharing(null)} />
          ) : survey ? (
            <SurveyPanel projectId={survey} onBack={() => setSurvey(null)} />
          ) : (
            <ProjectList onShare={setSharing} onSurvey={setSurvey} onCompany={() => setCompany(true)} onClose={() => setOpen(false)} />
          )}
        </div>
      )}
    </div>
  );
}

function ProjectList({ onShare, onSurvey, onCompany, onClose }: { onShare: (id: string) => void; onSurvey: (id: string) => void; onCompany: () => void; onClose: () => void }) {
  const { projects, activeProject, setActive, newProject, removeProject, restoreProject, renameProject, user, configured, cargo } = useSyncStore();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const live = projects.filter((p) => !p.deletedAt);
  const deleted = projects.filter((p) => p.deletedAt);
  // as medições e os percursos ficam no projeto onde começaram: trocar só depois de os acabar
  const drawing = useMeasureStore((s) => !!s.draft || s.twoPoint?.phase === 'setup');
  const tracking = useTrackStore((s) => !!s.session || s.reviewing);
  const lock = drawing
    ? 'Há uma medição por acabar neste projeto. Guarde-a ou cancele-a antes de mudar de projeto.'
    : tracking
      ? 'Há um percurso GPS em curso neste projeto. Termine-o antes de mudar de projeto.'
      : null;

  async function act(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(ok);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function askDelete(p: LocalProject) {
    const shared = !!p.remoteId;
    const text =
      `Eliminar o projeto "${p.name}"?\n\n` +
      `Deixa de aparecer na lista${shared ? ' — também para os colegas com acesso' : ''}.\n` +
      'As medições, os percursos e o histórico NÃO são apagados: ficam guardados e o projeto pode ser reposto em "Projetos eliminados".';
    if (confirm(text)) void act(() => removeProject(p.id), `Projeto "${p.name}" eliminado. Pode repô-lo em "Projetos eliminados".`);
  }

  function askRename(p: LocalProject) {
    const n = prompt(`Novo nome para o projeto "${p.name}":${p.remoteId ? '\n(os colegas com acesso veem o novo nome na próxima sincronização)' : ''}`, p.name);
    if (n === null || n.trim() === p.name) return;
    void act(() => renameProject(p.id, n), `Projeto passou a chamar-se "${n.trim()}".`);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await newProject(name);
      setName('');
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between">
        <h3 className="font-semibold">Projetos</h3>
        <button onClick={onClose} className={`${TOUCH_CLOSE} text-slate-400 hover:text-slate-200`} aria-label="Fechar">
          ✕
        </button>
      </div>
      {lock && <p role="status" className="rounded border border-amber-600/60 bg-amber-950/30 px-2 py-1.5 text-xs text-amber-100">{lock}</p>}
      <ul className="max-h-80 space-y-1 overflow-y-auto">
        {live.map((p) => (
          <li key={p.id} className={`flex flex-wrap items-center gap-1.5 rounded p-1.5 ${p.id === activeProject ? 'bg-slate-800 ring-1 ring-sky-600' : 'hover:bg-slate-800'}`}>
            <button className="min-w-0 grow basis-40 text-left disabled:opacity-50" disabled={!!lock && p.id !== activeProject} onClick={() => void setActive(p.id)}>
              <span className="block truncate text-sm">{p.name}</span>
              <span className={`text-[11px] ${p.revoked ? 'text-red-300' : 'text-slate-400'}`}>{roleText(p)}</span>
              {surveySummary(p) && <span className="block truncate text-[11px] text-slate-500">{surveySummary(p)}</span>}
            </button>
            <div className="flex flex-wrap gap-1.5">
              <button className={`${btn} border border-slate-600 hover:bg-slate-700`} title="Dados do levantamento (tipo, estrada, datas, equipa, estado)" onClick={() => onSurvey(p.id)}>
                Dados
              </button>
              {configured && user && canShare(p) && (
                <button className={`${btn} border border-slate-600 hover:bg-slate-700`} onClick={() => onShare(p.id)}>
                  Partilhar
                </button>
              )}
              {canManageDeletion(p) && (
                <button
                  disabled={busy}
                  className={`${btn} border border-slate-600 hover:bg-slate-700 disabled:opacity-50`}
                  title="Mudar o nome do projeto"
                  onClick={() => askRename(p)}
                >
                  Nome
                </button>
              )}
              {canManageDeletion(p) && (
                <button
                  disabled={busy}
                  className={`${btn} border border-red-900 text-red-300 hover:bg-red-950 disabled:opacity-50`}
                  title="Eliminar o projeto (os dados ficam guardados e pode ser reposto)"
                  onClick={() => askDelete(p)}
                >
                  Eliminar
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {notice && <p className="text-xs text-emerald-300">{notice}</p>}
      {deleted.length > 0 && (
        <details className="rounded border border-slate-700 p-1.5">
          <summary className="cursor-pointer text-xs text-slate-400">Projetos eliminados ({deleted.length})</summary>
          <ul className="mt-1.5 space-y-1">
            {deleted.map((p) => (
              <li key={p.id} className="flex items-center gap-1.5 rounded p-1 text-xs">
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-slate-300">{p.name}</span>
                  <span className="text-[11px] text-slate-500">eliminado em {new Date(p.deletedAt!).toLocaleDateString('pt-PT')}</span>
                </div>
                {canManageDeletion(p) ? (
                  <button disabled={busy} className={`${btn} border border-slate-600 hover:bg-slate-700 disabled:opacity-50`} onClick={() => void act(() => restoreProject(p.id), `Projeto "${p.name}" reposto.`)}>
                    Repor
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-500">{cargo ? 'só um administrador repõe' : 'só o dono repõe'}</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {cargo === 'administrador' && user && (
        <button className="w-full rounded border border-sky-700 px-2 py-2 text-left text-sm text-sky-200 hover:bg-slate-800 pointer-coarse:min-h-11" onClick={onCompany}>
          Pessoas e cargos ›
        </button>
      )}
      {cargo === 'utilizador' ? <p className="border-t border-slate-700 pt-2 text-xs text-slate-400">{NO_CREATE}</p> : <form onSubmit={create} className="space-y-1.5 border-t border-slate-700 pt-2">
        <label className="text-xs text-slate-400" htmlFor="novo-projeto">
          Novo projeto
        </label>
        <div className="flex gap-1.5">
          <input id="novo-projeto" className={input} placeholder="Nome (ex.: EN1 — marcas 2027)" value={name} onChange={(e) => setName(e.target.value)} />
          <button disabled={!!lock} className={`${btn} bg-sky-600 font-semibold text-white hover:bg-sky-500 disabled:opacity-50`}>Criar</button>
        </div>
      </form>}
      {error && <p className="text-xs text-red-300">{error}</p>}
      <p className="text-[11px] leading-snug text-slate-500">
        As medições e os percursos novos entram no projeto ativo. {configured && cargo !== 'utilizador' ? 'Um projeto criado aqui é enviado para a base central na próxima sincronização, consigo como dono.' : ''}
      </p>
    </div>
  );
}

function MembersPanel({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const s = useSyncStore();
  const project = s.projects.find((p) => p.id === projectId);
  const [members, setMembers] = useState<Member[] | null>(null);
  // com cargos escolhe-se a pessoa da lista de contas; sem eles, escreve-se o e-mail
  const [people, setPeople] = useState<CompanyPerson[] | null>(null);
  const loadPeople = s.people;
  useEffect(() => {
    if (s.cargo) void loadPeople().then(setPeople, () => setPeople(null));
  }, [s.cargo, loadPeople]);
  // os administradores já têm acesso a todos os projetos
  const free = people?.filter((p) => p.cargo !== 'administrador' && !members?.some((m) => m.userId === p.userId));
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Exclude<Role, 'dono'>>('editor');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = () =>
    s.members(projectId).then(setMembers, (e: Error) => {
      setMembers([]);
      setMsg({ ok: false, text: e.message });
    });
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, project?.remoteId]);

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      await reload();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button onClick={onBack} className="text-slate-400 hover:text-slate-200" aria-label="Voltar">
          ←
        </button>
        <h3 className="min-w-0 flex-1 truncate font-semibold">Partilhar “{project?.name}”</h3>
      </div>
      {!project?.remoteId && <p className="text-xs text-slate-400">Este projeto ainda só existe neste dispositivo: é criado na base central ao adicionar o primeiro membro.</p>}
      {members && members.length > 0 && (
        <ul className="space-y-1">
          {members.map((m) => (
            <li key={m.userId} className="rounded bg-slate-800 p-1.5 text-xs">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{m.name}</div>
                  <div className="truncate text-slate-400">{m.cargo && `${CARGO_LABEL[m.cargo]} · `}{m.email}</div>
                </div>
                {m.role === 'dono' ? (
                  <span className="text-slate-300">{m.cargo ? 'Criou o projeto' : 'Dono'}</span>
                ) : (
                  <>
                    <select
                      aria-label={`Papel de ${m.name}`}
                      disabled={busy}
                      value={m.role}
                      onChange={(e) => void run(() => s.setMemberRole(projectId, m.userId, e.target.value as Exclude<Role, 'dono'>), `Papel de ${m.name} alterado.`)}
                      className="rounded border border-slate-600 bg-slate-900 px-1 py-0.5"
                    >
                      <option value="editor">{m.cargo ? 'Mede e altera' : 'Editor'}</option>
                      <option value="leitor">Só leitura</option>
                    </select>
                    <button
                      disabled={busy}
                      className="text-red-300 hover:text-red-200"
                      title="Remover do projeto (os dados que criou ficam)"
                      onClick={() => {
                        if (confirm(`Remover ${m.name} do projeto? As medições que já criou ficam no projeto; deixa de ter acesso.`)) void run(() => s.removeMember(projectId, m.userId), `${m.name} removido do projeto.`);
                      }}
                    >
                      Remover
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        className="space-y-1.5 border-t border-slate-700 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await s.addMember(projectId, email, role);
            setEmail('');
          }, 'Membro adicionado. Recebe o projeto na próxima sincronização.');
        }}
      >
        <label className="text-xs text-slate-400" htmlFor="membro-email">
          Adicionar colega{free ? '' : ' (conta já criada pelo administrador)'}
        </label>
        {free ? (
          <select id="membro-email" required className={`${input} pointer-coarse:min-h-11`} value={email} onChange={(e) => setEmail(e.target.value)}>
            <option value="">{free.length ? 'Escolher a pessoa' : 'Já estão todos neste projeto'}</option>
            {free.map((p) => <option key={p.userId} value={p.email}>{p.name} — {CARGO_LABEL[p.cargo]}</option>)}
          </select>
        ) : (
          <input id="membro-email" type="email" required placeholder="email@exemplo.pt" className={input} value={email} onChange={(e) => setEmail(e.target.value)} />
        )}
        <div className="flex gap-1.5">
          <select aria-label="Papel" value={role} onChange={(e) => setRole(e.target.value as Exclude<Role, 'dono'>)} className="flex-1 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-xs">
            <option value="editor">{s.cargo ? 'Mede e altera' : 'Editor — mede e altera'}</option>
            <option value="leitor">Só leitura — consulta</option>
          </select>
          <button disabled={busy} className={`${btn} bg-sky-600 font-semibold text-white hover:bg-sky-500 disabled:opacity-50`}>
            Adicionar
          </button>
        </div>
      </form>
      {msg && <p className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg.text}</p>}
      <p className="text-[11px] leading-snug text-slate-500">{s.cargo ? 'Os administradores têm acesso a todos os projetos, sem ser preciso juntá-los. O que cada pessoa pode fazer depende do cargo.' : 'Só o dono gere os membros.'} Remover um membro não apaga nada do que ele criou; cada alteração fica no histórico do projeto.</p>
    </div>
  );
}

/** E8: dados do levantamento (o projeto é o levantamento). Só o dono altera um projeto partilhado. */
function SurveyPanel({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const { projects, updateSurvey } = useSyncStore();
  const p = projects.find((x) => x.id === projectId);
  const s = p?.survey ?? {};
  const [f, setF] = useState({
    description: p?.description ?? '',
    tipo: s.tipo ?? '',
    estrada: s.estrada ?? '',
    zona: s.zona ?? '',
    inicio: s.inicio ?? '',
    fim: s.fim ?? '',
    responsavel: s.responsavel ?? '',
    equipa: (s.equipa ?? []).join('\n'),
    estado: (s.estado ?? '') as SurveyState | '',
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!p) return null;
  const ro = readOnlyReason(p) ?? (p.remoteId && p.role !== 'dono' ? 'Só o dono do projeto ou um administrador pode alterar os dados deste levantamento.' : null);
  const upd = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await updateSurvey(projectId, {
        description: f.description,
        survey: { tipo: f.tipo, estrada: f.estrada, zona: f.zona, inicio: f.inicio, fim: f.fim, responsavel: f.responsavel, equipa: f.equipa.split('\n'), ...(f.estado ? { estado: f.estado } : {}) },
      });
      setMsg({ ok: true, text: p!.remoteId ? 'Guardado na base central (os colegas recebem na próxima sincronização).' : 'Guardado.' });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const label = 'mt-1.5 block text-xs text-slate-400';
  return (
    <form onSubmit={save} className="space-y-1">
      <div className="flex items-start justify-between">
        <h3 className="font-semibold">Levantamento · {p.name}</h3>
        <button type="button" onClick={onBack} className="text-slate-400 hover:text-slate-200" aria-label="Voltar">
          ←
        </button>
      </div>
      {ro && <p className="text-xs text-amber-300">{ro}</p>}
      <fieldset disabled={!!ro || busy} className="space-y-0.5 disabled:opacity-70">
        <label className={label} htmlFor="lv-estado">Estado</label>
        <select id="lv-estado" className={input} value={f.estado} onChange={upd('estado')}>
          <option value="">—</option>
          {(Object.keys(SURVEY_STATE_LABEL) as SurveyState[]).map((k) => (
            <option key={k} value={k}>
              {SURVEY_STATE_LABEL[k]}
            </option>
          ))}
        </select>
        <label className={label} htmlFor="lv-tipo">Tipo</label>
        <input id="lv-tipo" className={input} list="lv-tipos" value={f.tipo} onChange={upd('tipo')} placeholder="ex.: Inventário de sinalização" />
        <datalist id="lv-tipos">
          {SURVEY_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <label className={label} htmlFor="lv-estrada">Estrada</label>
        <input id="lv-estrada" className={input} value={f.estrada} onChange={upd('estrada')} placeholder="ex.: EN1" />
        <label className={label} htmlFor="lv-zona">Zona</label>
        <input id="lv-zona" className={input} value={f.zona} onChange={upd('zona')} placeholder="ex.: Coimbra — Mealhada, PK 190 a 205" />
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className={label} htmlFor="lv-inicio">Início</label>
            <input id="lv-inicio" type="date" className={input} value={f.inicio} onChange={upd('inicio')} />
          </div>
          <div>
            <label className={label} htmlFor="lv-fim">Fim</label>
            <input id="lv-fim" type="date" className={input} value={f.fim} onChange={upd('fim')} />
          </div>
        </div>
        <label className={label} htmlFor="lv-resp">Responsável</label>
        <input id="lv-resp" className={input} value={f.responsavel} onChange={upd('responsavel')} />
        <label className={label} htmlFor="lv-equipa">Equipa (um nome por linha)</label>
        <textarea id="lv-equipa" rows={3} className={input} value={f.equipa} onChange={upd('equipa')} />
        <label className={label} htmlFor="lv-desc">Descrição</label>
        <textarea id="lv-desc" rows={3} className={input} value={f.description} onChange={upd('description')} />
      </fieldset>
      {msg && <p className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg.text}</p>}
      {!ro && (
        <button disabled={busy} className={`${btn} mt-1 w-full bg-sky-600 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-50`}>
          {busy ? 'A guardar…' : 'Guardar'}
        </button>
      )}
    </form>
  );
}
