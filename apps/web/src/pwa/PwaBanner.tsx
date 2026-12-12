import { useTrackStore } from '../features/track/trackStore';
import { usePwaStore } from './pwaStore';

/** Faixa sob o cabeçalho: sem rede / versão nova (o utilizador decide quando atualizar). */
export default function PwaBanner() {
  const online = usePwaStore((s) => s.online);
  const updateReady = usePwaStore((s) => s.updateReady);
  const applyUpdate = usePwaStore((s) => s.applyUpdate);
  const recording = useTrackStore((s) => s.session !== null);

  if (online && !updateReady) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-700 bg-slate-800 px-3 py-1 text-xs" role="status">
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
