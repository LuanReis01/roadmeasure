import { TOUCH, TOUCH_CLOSE } from '../../components/touch';
import { useEffect, useState } from 'react';
import { ROLE_LABEL } from '../measure/projects';
import { HEADER_MENU } from '../sync/ProjectMenu';
import { useSyncStore } from '../sync/syncStore';
import { startNotifications, useNotifyStore, type AppNotification } from './notifyStore';
import type { PushState } from './push';

const when = (iso: string) => new Date(iso).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' });

function text(n: AppNotification) {
  if (n.kind === 'registo-para-validar') {
    if (!n.projectId) return 'Registo de uma empreitada a que já não tem acesso';
    return (
      <>
        <b>{n.docLabel ?? 'Um registo'}</b> está à espera da sua validação · <b>{n.projectName}</b>
      </>
    );
  }
  if (!n.projectId) return 'Partilha de um projeto a que já não tem acesso';
  return (
    <>
      <b>{n.actorName ?? 'O administrador'}</b> partilhou consigo o projeto <b>{n.projectName}</b>
    </>
  );
}

/** Sino do cabeçalho: contador, histórico e notificações neste aparelho. Só com sessão iniciada. */
export default function NotificationBell() {
  const user = useSyncStore((s) => s.user);
  const items = useNotifyStore((s) => s.items);
  const [open, setOpen] = useState(false);
  useEffect(() => startNotifications(), []);
  if (!user) return null;
  const unread = items.filter((n) => !n.readAt).length;
  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`${TOUCH} relative rounded p-1.5 text-slate-300 hover:bg-slate-700`}
        aria-expanded={open}
        aria-label={unread ? `Notificações: ${unread} por ler` : 'Notificações'}
        title="Notificações"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9M10 20a2 2 0 0 0 4 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white">{unread > 9 ? '9+' : unread}</span>
        )}
      </button>
      {open && (
        <div className={HEADER_MENU} role="dialog" aria-label="Notificações">
          <Center onClose={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

function Center({ onClose }: { onClose: () => void }) {
  const s = useNotifyStore();
  const unread = s.items.filter((n) => !n.readAt);
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold">Notificações</h3>
        <button onClick={onClose} className={`${TOUCH_CLOSE} px-1 text-slate-400 hover:text-slate-200`} aria-label="Fechar">
          ✕
        </button>
      </div>
      {s.available === false ? (
        <p className="text-xs text-slate-400">As notificações ainda não estão ativas na base central (falta a migração 0012).</p>
      ) : (
        <>
          {s.items.length === 0 && <p className="text-xs text-slate-400">Sem notificações. Quando alguém partilhar um projeto consigo ou um registo ficar à sua espera, o aviso aparece aqui.</p>}
          {unread.length > 1 && (
            <button onClick={() => void s.markRead(unread.map((n) => n.id))} className="py-1 text-xs text-sky-300 hover:underline">
              Marcar todas como lidas
            </button>
          )}
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {s.items.map((n) => (
              <li key={n.id}>
                <button
                  onClick={() => void s.openProject(n).then((ok) => ok && onClose())}
                  className={`flex w-full items-start gap-2 rounded p-2 text-left hover:bg-slate-800 ${n.readAt ? 'text-slate-400' : 'bg-slate-800 text-slate-100'}`}
                >
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-sky-400'}`} />
                  <span className="min-w-0">
                    {!n.readAt && <span className="sr-only">Por ler: </span>}
                    <span className="block break-words text-sm">{text(n)}</span>
                    <span className="block text-[11px] text-slate-500">
                      {when(n.createdAt)}
                      {n.role ? ` · ${ROLE_LABEL[n.role]}` : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <PushSection state={s.push} />
        </>
      )}
      {s.message && (
        <p className="rounded bg-slate-800 p-2 text-xs text-slate-200" role="status">
          {s.message}
        </p>
      )}
    </div>
  );
}

const PUSH_TEXT: Record<Exclude<PushState, 'desligado' | 'ligado'>, string> = {
  instalar: 'No iPhone e no iPad, para receber avisos com a aplicação fechada, instale-a primeiro no ecrã principal (Partilhar → Adicionar ao ecrã principal) e abra-a pelo ícone.',
  'sem-suporte': 'Este navegador não recebe avisos com a aplicação fechada. Os avisos aparecem aqui quando a abrir.',
  'sem-servico': 'Neste endereço, os avisos aparecem só com a aplicação aberta.',
  bloqueado: 'As notificações estão bloqueadas para o RoadMeasure. Para as receber, permita-as nas definições do navegador ou do telemóvel.',
};

function PushSection({ state }: { state: PushState | null }) {
  const setPush = useNotifyStore((s) => s.setPush);
  const testPush = useNotifyStore((s) => s.testPush);
  const [busy, setBusy] = useState(false);
  if (!state) return null;
  const act = (on: boolean) => {
    setBusy(true);
    void setPush(on).finally(() => setBusy(false));
  };
  return (
    <div className="border-t border-slate-700 pt-2 text-xs text-slate-400">
      {state === 'desligado' ? (
        <>
          <p className="mb-2">Quer ser avisado neste aparelho mesmo com a aplicação fechada?</p>
          <button disabled={busy} onClick={() => act(true)} className="rounded bg-sky-600 px-3 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50">
            {busy ? 'A ativar…' : 'Ativar notificações neste aparelho'}
          </button>
        </>
      ) : state === 'ligado' ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-emerald-400">Ativas neste aparelho.</span>
          <button onClick={() => void testPush()} className="rounded border border-slate-600 px-2 py-1.5 text-slate-200 hover:bg-slate-800">
            Enviar um ensaio
          </button>
          <button disabled={busy} onClick={() => act(false)} className="rounded border border-slate-600 px-2 py-1.5 text-slate-200 hover:bg-slate-800 disabled:opacity-50">
            Desativar
          </button>
        </div>
      ) : (
        <p>{PUSH_TEXT[state]}</p>
      )}
    </div>
  );
}

/** Aviso novo com a aplicação aberta, por cima do mapa. Não bloqueia nada; fecha-se ou abre o projeto. */
export function NotificationToast() {
  const toast = useNotifyStore((s) => s.toast);
  const message = useNotifyStore((s) => s.message);
  const openProject = useNotifyStore((s) => s.openProject);
  const dismiss = useNotifyStore((s) => s.dismiss);
  if (!toast && !message) return null;
  return (
    <div className="absolute left-2 right-[5.25rem] top-2 z-40 mx-auto flex max-w-md items-center gap-2 rounded-lg border border-sky-700 bg-slate-900 p-3 text-sm text-slate-100 shadow-xl" role="status">
      <span className="min-w-0 flex-1 break-words">{message ?? text(toast!)}</span>
      {toast && !message && (
        <button onClick={() => void openProject(toast)} className="shrink-0 rounded bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500">
          Abrir
        </button>
      )}
      <button onClick={dismiss} className="shrink-0 px-1.5 py-1 text-slate-400 hover:text-slate-200" aria-label="Fechar o aviso">
        ✕
      </button>
    </div>
  );
}
