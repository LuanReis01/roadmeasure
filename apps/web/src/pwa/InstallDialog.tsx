/**
 * "Instalar a aplicação": sempre disponível no menu lateral. Se o navegador oferecer a instalação
 * (Android/Chrome, Edge, Chrome no computador), o botão abre-a; senão — ou se a pessoa a recusou
 * antes — mostra os passos para o aparelho e o navegador em uso.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePwaStore } from './pwaStore';
import { installPlatform, type InstallPlatform } from './access';

const STEPS: Record<InstallPlatform, { title: string; steps: ReactNode[] }> = {
  'ios-safari': {
    title: 'iPhone / iPad (Safari)',
    steps: [
      <>Use o <b>Partilhar do Safari</b>, não o da aplicação: o "Partilhar…" do RoadMeasure só envia o link e não tem a opção de instalar.</>,
      <>Na barra de baixo, toque no ícone <b>≡</b> à esquerda do endereço (ou nos <b>três pontos ⋯</b>, conforme a disposição) e depois em <b>Partilhar</b>. Em versões anteriores do iOS, o botão <b>Partilhar</b> (□↑) está diretamente na barra de baixo (no iPad, em cima à direita).</>,
      <>Na lista que abre, deslize para baixo (ou toque em <b>Ver mais</b>) e toque em <b>Adicionar ao ecrã principal</b>.</>,
      <>Deixe ligado <b>Abrir como app web</b>, se aparecer, e toque em <b>Adicionar</b>. O ícone do RoadMeasure aparece no ecrã principal.</>,
    ],
  },
  'ios-outro': {
    title: 'iPhone / iPad (Chrome, Edge ou outro)',
    steps: [
      <>Toque no botão <b>Partilhar</b> (□↑) na barra do endereço. Se não o vir, abra o menu <b>⋯</b> e toque em <b>Partilhar</b>.</>,
      <>Toque em <b>Adicionar ao ecrã principal</b> (pode estar em <b>Ver mais</b>). Se não aparecer, abra este endereço no <b>Safari</b> e siga os passos do Safari.</>,
    ],
  },
  android: {
    title: 'Android (Chrome)',
    steps: [
      <>Toque no menu <b>⋮</b> (canto superior direito).</>,
      <>Toque em <b>Instalar aplicação</b> (ou <b>Adicionar ao ecrã principal</b> → <b>Instalar</b>).</>,
      <>Confirme. O ícone do RoadMeasure aparece no ecrã principal e na lista de aplicações.</>,
    ],
  },
  'android-samsung': {
    title: 'Android (Samsung Internet)',
    steps: [
      <>Toque no menu <b>≡</b> (em baixo, à direita).</>,
      <>Toque em <b>Adicionar página a</b> → <b>Ecrã principal</b> (ou no ícone de instalar ⤓ na barra do endereço, se aparecer).</>,
    ],
  },
  'android-firefox': {
    title: 'Android (Firefox)',
    steps: [
      <>Toque no menu <b>⋮</b>.</>,
      <>Toque em <b>Instalar</b> (ou <b>Adicionar ao ecrã principal</b>).</>,
    ],
  },
  computador: {
    title: 'Computador (Chrome ou Edge)',
    steps: [
      <>Na barra do endereço, clique no ícone de instalar (um ecrã com uma seta, ⊕ ou ⤓), à direita.</>,
      <>Ou abra o menu <b>⋮</b> (Chrome) ou <b>…</b> (Edge) e procure a opção <b>Instalar</b> (no Chrome fica em <b>Transmitir, guardar e partilhar</b>; no Edge, em <b>Aplicações</b>).</>,
      <>No Firefox e no Safari do computador não há instalação: use o endereço nos favoritos.</>,
    ],
  },
};

const btn = 'rounded-lg px-3 py-2 text-sm font-semibold pointer-coarse:py-2.5';

export default function InstallDialog({ onClose }: { onClose: () => void }) {
  const installable = usePwaStore((s) => s.installable);
  const installed = usePwaStore((s) => s.installed);
  const install = usePwaStore((s) => s.install);
  const platform = useMemo(() => installPlatform(), []);
  const [msg, setMsg] = useState<string | null>(null);
  const info = STEPS[platform];
  // aberta pelo ícone (já instalada) ou ainda no navegador
  const asApp = useMemo(
    () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const doInstall = async () => {
    await install();
    if (!usePwaStore.getState().installed) setMsg('Instalação cancelada. Pode instalar mais tarde pelos passos abaixo.');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Instalar a aplicação"
        className="max-h-full w-full max-w-sm overflow-y-auto rounded-xl border border-slate-600 bg-slate-900 p-4 text-sm text-slate-200 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-center">
          <h2 className="font-semibold text-slate-100">Instalar a aplicação</h2>
          <button onClick={onClose} className="ml-auto rounded px-2 text-lg leading-none text-slate-400 hover:bg-slate-700" aria-label="Fechar">
            ✕
          </button>
        </div>

        {asApp ? (
          <p className="rounded-lg border border-green-700 bg-green-950/50 p-3 text-green-200">✓ O RoadMeasure já está instalado: está aberto como aplicação.</p>
        ) : installed ? (
          <p role="status" className="rounded-lg border border-green-700 bg-green-950/50 p-3 text-green-200">
            ✓ Instalado. Feche o navegador e abra o RoadMeasure pelo ícone no ecrã principal (ou na lista de aplicações).
          </p>
        ) : (
          <>
            <p className="mb-3 text-xs text-slate-400">
              Instalada, a aplicação abre pelo ícone no ecrã principal, em ecrã inteiro e sem procurar o link. Os dados e as medições são os mesmos.
            </p>
            {installable && (
              <button className={`${btn} mb-3 w-full bg-sky-600 text-white hover:bg-sky-500`} onClick={() => void doInstall()}>
                ⤓ Instalar agora
              </button>
            )}
            {msg && (
              <p role="status" className="mb-3 text-xs text-green-300">
                {msg}
              </p>
            )}
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-400">
              {installable ? 'Ou, à mão' : 'Como instalar'} — {info.title}
            </h3>
            <ol className="list-decimal space-y-1.5 pl-5 text-slate-200">
              {info.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
            <details className="mt-3 text-xs text-slate-400">
              <summary className="cursor-pointer">Outro aparelho ou navegador</summary>
              <ul className="mt-2 space-y-2">
                {(Object.keys(STEPS) as InstallPlatform[])
                  .filter((p) => p !== platform)
                  .map((p) => (
                    <li key={p}>
                      <b className="text-slate-300">{STEPS[p].title}:</b>{' '}
                      {STEPS[p].steps.map((s, i) => (
                        <span key={i}>
                          {i > 0 && ' '}
                          {s}
                        </span>
                      ))}
                    </li>
                  ))}
              </ul>
            </details>
          </>
        )}
      </div>
    </div>
  );
}
