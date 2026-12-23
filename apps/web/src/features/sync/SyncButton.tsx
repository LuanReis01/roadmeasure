import { TOUCH, TOUCH_CLOSE } from '../../components/touch';
import { useEffect, useState, type FormEvent } from 'react';
import { docsCounts } from '../documentos/docsSync';
import { CARGO_LABEL } from '../empresa/cargo';
import PasswordForm from '../empresa/PasswordForm';
import { prodCounts } from '../producao/prodSync';
import { useProdUi } from '../producao/prodUi';
import { HEADER_MENU } from './ProjectMenu';
import { startSync, useSyncStore, type SyncStatus } from './syncStore';

const LABEL: Record<SyncStatus, string> = {
  local: 'Só local',
  'sem-sessao': 'Entrar',
  'a-sincronizar': 'A sincronizar…',
  sincronizado: 'Sincronizado',
  pendente: 'Por enviar',
  erro: 'Sem ligação',
};
const DOT: Record<SyncStatus, string> = {
  local: 'bg-slate-500',
  'sem-sessao': 'bg-slate-400',
  'a-sincronizar': 'bg-sky-400 animate-pulse',
  sincronizado: 'bg-emerald-500',
  pendente: 'bg-amber-400',
  erro: 'bg-red-500',
};

const time = (iso: string) => new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });

/** Botão de estado da sincronização (cabeçalho) + painel com conta, contagens e conflitos. */
export default function SyncButton() {
  const s = useSyncStore();
  // com a palavra-passe provisória, abre sozinho para se escolher a definitiva
  const [open, setOpen] = useState(!!s.user?.provisional);
  useEffect(() => startSync(), []);
  const attention = s.counts.conflicts + s.counts.refused + s.counts.refConflicts;

  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`${TOUCH} gap-1.5 whitespace-nowrap rounded px-1.5 py-1 text-xs hover:bg-slate-700 sm:px-2 ${
          s.status === 'sem-sessao' ? 'border border-sky-600 font-semibold text-sky-200' : 'text-slate-300'
        }`}
        aria-expanded={open}
        title="Base central e sincronização"
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[s.status]}`} />
        {/* "Entrar" sempre visível (também no telemóvel); os outros estados só em ecrãs largos */}
        <span className={s.status === 'sem-sessao' || s.status === 'erro' ? '' : 'hidden sm:inline'}>{LABEL[s.status]}</span>
        {attention > 0 && <span className="rounded bg-red-600 px-1 text-[10px] font-bold text-white">{attention}</span>}
      </button>
      {open && (
        <div className={HEADER_MENU}>
          <SyncPanel onClose={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

function SyncPanel({ onClose }: { onClose: () => void }) {
  const s = useSyncStore();
  if (!s.configured)
    return (
      <div className="space-y-2">
        <h3 className="font-semibold">Base central</h3>
        <p className="text-xs text-slate-400">
          Não configurada: os dados ficam só neste dispositivo (use a cópia de segurança em Medições). Para ligar, definir VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY (ver docs/SUPABASE_INSTALACAO.md).
        </p>
        <Counts />
      </div>
    );
  if (!s.user) return <LoginForm />;
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">Base central</h3>
          <p className="text-xs text-slate-400">{s.user.email}{s.cargo && ` · ${CARGO_LABEL[s.cargo]}`}</p>
        </div>
        <button onClick={onClose} className={`${TOUCH_CLOSE} text-slate-400 hover:text-slate-200`} aria-label="Fechar">
          ✕
        </button>
      </div>
      <PasswordForm />
      <Counts />
      {s.lastError && <p className="rounded bg-red-950 p-2 text-xs text-red-200">{s.lastError}</p>}
      {s.partial.length > 0 && (
        <div className="space-y-0.5 rounded bg-amber-950 p-2 text-xs text-amber-200" role="alert">
          <p>Ficou uma parte por sincronizar (o resto está feito). Volta a tentar sozinho.</p>
          {s.partial.map((f, i) => (
            <p key={i}>
              <b>{f.part}</b>: {f.message}
            </p>
          ))}
        </div>
      )}
      {s.last && !s.lastError && (
        <p className="text-xs text-slate-400">
          Última sincronização às {time(s.last.at)}: {s.last.applied + s.last.refs.applied} enviadas, {s.last.received + s.last.refs.received} recebidas
          {s.last.conflicts + s.last.refs.conflicts ? `, ${s.last.conflicts + s.last.refs.conflicts} em conflito` : ''}
          {s.last.projectsAdded ? `, ${s.last.projectsAdded} projeto(s) partilhado(s) consigo` : ''}
          {s.last.rawDownloaded ? `, ${s.last.rawDownloaded} percurso(s) de colegas` : ''}
          {s.last.datasets.received ? `, ${s.last.datasets.received} conjunto(s) de PK partilhado(s)` : ''}
          {s.last.photosReceived ? `, ${s.last.photosReceived} fotografia(s) de colegas` : ''}.
        </p>
      )}
      {s.last && s.last.rawFailed > 0 && (
        <p className="rounded bg-amber-950 p-2 text-xs text-amber-200">
          {s.last.rawFailed} ficheiro(s) de posições GPS não transferido(s) ({s.last.rawError}). Os percursos ficam completos neste dispositivo; volta a tentar na próxima sincronização.
        </p>
      )}
      {s.last && s.last.datasets.failed > 0 && (
        <p className="rounded bg-amber-950 p-2 text-xs text-amber-200">
          {s.last.datasets.failed} conjunto(s) de PK partilhado(s) não recebido(s) ({s.last.datasets.error}). Volta a tentar na próxima sincronização.
        </p>
      )}
      {s.last && s.last.photosFailed > 0 && (
        <p className="rounded bg-amber-950 p-2 text-xs text-amber-200">
          {s.last.photosFailed} fotografia(s) não enviada(s) ({s.last.photoError}). Os originais ficam neste dispositivo; volta a tentar na próxima sincronização.
        </p>
      )}
      {s.last && (s.last.photosReceiveLeft > 0 || s.last.photosReceiveFailed > 0) && (
        <p className="rounded bg-slate-800 p-2 text-xs text-slate-300">
          {s.last.photosReceiveLeft > 0 ? `Faltam receber ${s.last.photosReceiveLeft} fotografia(s) de colegas (no máximo 60 por sincronização, para poupar dados); chegam nas próximas. ` : ''}
          {s.last.photosReceiveFailed > 0 ? `${s.last.photosReceiveFailed} fotografia(s) de colegas não recebida(s); volta a tentar na próxima sincronização.` : ''}
        </p>
      )}
      {s.last && s.last.filesLater > 0 && (
        <p className="rounded bg-slate-800 p-2 text-xs text-slate-300">
          Para poupar dados e espaço, as fotografias e os percursos GPS de {s.last.filesLater} projeto(s) que ainda não abriu neste aparelho só chegam quando os abrir. As medições e as folhas já cá estão.
        </p>
      )}
      <ConflictList />
      {s.counts.refConflicts > 0 && (
        <p className="rounded border border-amber-800 p-2 text-xs text-amber-200">
          {s.counts.refConflicts} referência(s) PK alterada(s) na base central e neste dispositivo. Abra-as no separador PK (filtro “Conflitos”) e escolha a versão a manter.
        </p>
      )}
      <OldRefs />
      <RefusedList />
      <ProductionIssues />
      <DocumentIssues />
      <div className="flex gap-2">
        <button disabled={s.busy} onClick={() => void s.syncNow()} className="flex-1 rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50">
          {s.busy ? 'A sincronizar…' : 'Sincronizar agora'}
        </button>
        <button
          onClick={() => {
            if (s.counts.pending + s.counts.conflicts > 0 && !confirm('Há alterações por enviar. Ficam guardadas neste dispositivo e serão enviadas quando voltar a entrar. Sair?')) return;
            void s.signOut();
          }}
          className="rounded border border-slate-600 px-3 py-1.5 text-xs hover:bg-slate-800"
        >
          Sair
        </button>
      </div>
      <p className="text-[11px] leading-snug text-slate-500">
        Tudo fica sempre guardado neste dispositivo; só deixa de estar “por enviar” depois de o servidor confirmar. Sincroniza medições, referências PK e percursos GPS (com todas as posições
        recebidas, num ficheiro comprimido privado do projeto).
      </p>
    </div>
  );
}

function Counts() {
  const c = useSyncStore((s) => s.counts);
  return (
    <div className="grid grid-cols-3 gap-1 text-center text-xs">
      <div className="rounded bg-slate-800 p-1.5">
        <div className="text-base font-semibold">{c.pending}</div>por enviar
      </div>
      <div className={`rounded p-1.5 ${c.conflicts ? 'bg-amber-900' : 'bg-slate-800'}`}>
        <div className="text-base font-semibold">{c.conflicts}</div>conflitos
      </div>
      <div className={`rounded p-1.5 ${c.refused ? 'bg-red-950' : 'bg-slate-800'}`}>
        <div className="text-base font-semibold">{c.refused}</div>recusadas
      </div>
    </div>
  );
}

/** Folhas e diários com duas versões ou recusados: resolvem-se no próprio registo. */
function ProductionIssues() {
  const counts = useSyncStore((s) => s.counts);
  const [n, setN] = useState(0);
  useEffect(() => void prodCounts().then((c) => setN(c.conflicts + c.refused)), [counts]);
  if (!n) return null;
  return (
    <button className="w-full rounded border border-amber-800 p-2 text-left text-xs text-amber-200" onClick={() => useProdUi.getState().show('registos')}>
      {n} folha(s) de medição ou registo(s) diário(s) a precisar de atenção. Abrir ›
    </button>
  );
}

/** Lista de preços com duas versões ou recusada: resolve-se em Documentos. */
function DocumentIssues() {
  const counts = useSyncStore((s) => s.counts);
  const [n, setN] = useState(0);
  useEffect(() => void docsCounts().then((c) => setN(c.conflicts + c.refused)), [counts]);
  if (!n) return null;
  return (
    <button className="w-full rounded border border-amber-800 p-2 text-left text-xs text-amber-200" onClick={() => useProdUi.getState().show('documentos')}>
      {n} documento(s) do projeto a precisar de atenção. Abrir ›
    </button>
  );
}

function ConflictList() {
  const { conflictList, keepMine, useServer } = useSyncStore();
  if (!conflictList.length) return null;
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-300">Conflitos</h4>
      {conflictList.map((c) => {
        const srv = c.conflict!.server as { name?: string; updatedAt?: string; createdBy?: string };
        return (
          <div key={c.seq} className="rounded border border-amber-800 p-2 text-xs">
            <p className="font-medium">
              {c.entity === 'track' ? 'Percurso ' : c.entity === 'element' ? 'Elemento ' : ''}
              {c.measurement?.name ?? c.track?.name ?? (c.element ? `${c.element.type}${c.element.road ? ` · ${c.element.road}` : ''}` : c.entityId)}
            </p>
            <p className="text-slate-400">
              Foi alterado noutro dispositivo ({srv.name && srv.name !== (c.measurement?.name ?? c.track?.name) ? `nome no servidor: “${srv.name}”, ` : ''}
              {srv.updatedAt ? `às ${time(srv.updatedAt)}` : `revisão ${c.conflict!.serverRev}`}) depois da última sincronização. Escolha a versão a manter — a outra fica registada no histórico.
            </p>
            <div className="mt-1.5 flex gap-1.5">
              <button onClick={() => void keepMine(c.seq!)} className="flex-1 rounded bg-slate-700 px-2 py-1 hover:bg-slate-600">
                Manter a deste dispositivo
              </button>
              <button onClick={() => void useServer(c.seq!)} className="flex-1 rounded bg-slate-700 px-2 py-1 hover:bg-slate-600">
                Usar a do servidor
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Referências PK registadas neste dispositivo antes da primeira entrada: só saem com autorização. */
function OldRefs() {
  const { counts, sendOldRefs, busy } = useSyncStore();
  if (!counts.refsWaiting) return null;
  return (
    <div className="space-y-1.5 rounded border border-slate-600 p-2 text-xs">
      <p>
        {counts.refsWaiting} referência(s) PK registada(s) neste dispositivo antes de entrar nesta conta. A base de referências é partilhada pela equipa: envie-as só se forem observações
        reais (não testes).
      </p>
      <button
        disabled={busy}
        onClick={() => {
          if (confirm(`Enviar ${counts.refsWaiting} referência(s) antiga(s) para a base partilhada pela equipa?`)) void sendOldRefs();
        }}
        className="rounded bg-slate-700 px-2 py-1 hover:bg-slate-600 disabled:opacity-50"
      >
        Enviar referências antigas
      </button>
    </div>
  );
}

function RefusedList() {
  const { refusedList: list, retryRef } = useSyncStore();
  if (!list.length) return null;
  return (
    <div className="space-y-1">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-red-300">Recusadas pelo servidor</h4>
      {list.map((r) => (
        <p key={r.key} className="text-xs text-slate-300">
          <span className="text-slate-500">{r.kind}</span> <span className="font-medium">{r.name}</span>: {r.message}
          {r.refId && (
            <button className="ml-1 text-sky-300 underline" onClick={() => void retryRef(r.refId!)}>
              tentar de novo
            </button>
          )}
        </p>
      ))}
      <p className="text-[11px] text-slate-500">Ficam guardadas neste dispositivo. Medições e percursos voltam a ser enviados em cada sincronização; referências PK depois de uma correção.</p>
    </div>
  );
}

function LoginForm() {
  const signIn = useSyncStore((s) => s.signIn);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-2">
      <h3 className="font-semibold">Entrar na base central</h3>
      <p className="text-xs text-slate-400">As contas são criadas pelo administrador do projeto. Sem sessão, tudo continua a funcionar neste dispositivo. Cada conta vê só os seus dados: os da conta anterior ficam guardados e voltam quando ela entrar.</p>
      <input type="email" required autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm" />
      <input
        type="password"
        required
        autoComplete="current-password"
        placeholder="Palavra-passe"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm"
      />
      {error && <p className="text-xs text-red-300">{error}</p>}
      <button disabled={busy} className="w-full rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50">
        {busy ? 'A entrar…' : 'Entrar'}
      </button>
      <Counts />
    </form>
  );
}
