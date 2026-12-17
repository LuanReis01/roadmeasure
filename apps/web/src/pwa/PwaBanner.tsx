import { useState } from 'react';
import { useTrackStore } from '../features/track/trackStore';
import { usePwaStore } from './pwaStore';
import { installSnoozed, isIosSafari, movedTo, snoozeInstall } from './access';

/**
 * Faixa sob o cabeçalho: sem rede / versão nova (o utilizador decide quando atualizar) / sugestão de
 * instalar (uma vez; "Agora não" esconde-a 30 dias) / aviso de endereço novo.
 */
export default function PwaBanner() {
  const online = usePwaStore((s) => s.online);
  const updateReady = usePwaStore((s) => s.updateReady);
  const applyUpdate = usePwaStore((s) => s.applyUpdate);
  const installable = usePwaStore((s) => s.installable);
  const installed = usePwaStore((s) => s.installed);
  const install = usePwaStore((s) => s.install);
  const recording = useTrackStore((s) => s.session !== null);
  const [snoozed, setSnoozed] = useState(() => installSnoozed());
  const [movedHidden, setMovedHidden] = useState(false);

  const ios = !installed && isIosSafari();
  const offerInstall = !installed && !snoozed && !recording && (installable || ios);
  const moved = movedHidden ? null : movedTo();

  if (online && !updateReady && !offerInstall && !moved) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-700 bg-slate-800 px-3 py-1 text-xs" role="status">
      {moved && (
        <span className="flex flex-wrap items-center gap-x-2 text-amber-200">
          A aplicação tem um endereço novo:
          <a href={moved} className="font-semibold text-sky-300 underline">
            {moved.replace(/^https?:\/\//, '')}
          </a>
          <span className="text-slate-400">Antes de mudar, sincronize: os dados ficam neste endereço (o "Projeto local" não passa para o novo).</span>
          <button onClick={() => setMovedHidden(true)} className="rounded px-1.5 text-slate-400 hover:bg-slate-700" aria-label="Esconder o aviso">
            ✕
          </button>
        </span>
      )}
      {offerInstall && (
        <span className="flex flex-wrap items-center gap-2 text-slate-200">
          {ios ? (
            <span>
              Instale o RoadMeasure no ecrã principal: no Safari, toque em <b>≡</b> ou <b>⋯</b> junto ao endereço → <b>Partilhar</b> (ou diretamente em □↑) → <b>Adicionar ao ecrã principal</b>.
            </span>
          ) : (
            <>
              <span>Instale o RoadMeasure: abre como uma app, pelo ícone, sem procurar o link.</span>
              <button onClick={() => void install()} className="rounded bg-sky-600 px-2 py-0.5 text-white hover:bg-sky-500">
                Instalar
              </button>
            </>
          )}
          <button
            onClick={() => {
              snoozeInstall();
              setSnoozed(true);
            }}
            className="rounded px-1.5 text-slate-400 hover:bg-slate-700"
          >
            Agora não
          </button>
        </span>
      )}
      {!online && (
        <span className="text-amber-300">
          Sem rede — pode continuar a medir e a registar; tudo fica guardado no dispositivo e é enviado quando a rede voltar. O mapa mostra só as zonas já vistas.
        </span>
      )}
      {updateReady && (
        <span className="flex items-center gap-2 text-slate-200">
          Há uma versão nova da aplicação (as medições e referências guardadas não se perdem).
          {recording ? (
            <span className="text-slate-400">Atualize depois de terminar o percurso.</span>
          ) : (
            <button onClick={applyUpdate} className="rounded bg-sky-600 px-2 py-0.5 text-white hover:bg-sky-500">
              Atualizar agora
            </button>
          )}
        </span>
      )}
    </div>
  );
}
