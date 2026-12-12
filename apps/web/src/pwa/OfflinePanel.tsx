import { useEffect } from 'react';
import { TILE_MAX_ENTRIES, usePwaStore } from './pwaStore';

const mb = (b: number) => (b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(1)} GB`);

/** Painel "Uso sem rede" (separador Camadas). */
export default function OfflinePanel() {
  const s = usePwaStore();
  const refresh = usePwaStore((st) => st.refreshStorage);
  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 15_000); // contagem do mapa guardado enquanto o painel está aberto
    return () => clearInterval(id);
  }, [refresh]);

  const appState = !s.supported
    ? 'Este navegador não permite abrir a aplicação sem rede.'
    : s.offlineReady
      ? 'Pronta: abre sem rede.'
      : import.meta.env.PROD
        ? 'A preparar…'
        : 'Indisponível em desenvolvimento (só na versão publicada).';

  return (
    <div>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Uso sem rede</h3>
      <dl className="space-y-1.5 px-2 text-xs">
        <div>
          <dt className="text-slate-400">Aplicação</dt>
          <dd className="text-slate-200">{appState}</dd>
        </div>
        <div>
          <dt className="text-slate-400">Medições, percursos e referências PK</dt>
          <dd className="text-slate-200">
            Guardados no dispositivo; enviados quando houver rede.{' '}
            {s.persisted === true ? (
              <span className="text-emerald-400">Protegidos contra limpeza automática.</span>
            ) : s.persisted === false ? (
              <>
                <span className="text-amber-300">O navegador pode apagá-los se faltar espaço.</span>{' '}
                <button onClick={() => void s.requestPersist()} className="text-sky-400 underline hover:text-sky-300">
                  Pedir proteção
                </button>
              </>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Mapa e imagem</dt>
          <dd className="text-slate-200">
            Ficam disponíveis sem rede as zonas já vistas com rede (sem descarregamento em massa).
            {s.tiles && (
              <span className="block text-slate-400">
                Guardados: {s.tiles.mapa} mosaicos de mapa, {s.tiles.imagem} de imagem (máx. {TILE_MAX_ENTRIES} de cada; os mais antigos saem primeiro).
              </span>
            )}
          </dd>
        </div>
        {s.usage && s.usage.quota > 0 && (
          <div>
            <dt className="text-slate-400">Espaço usado pela aplicação</dt>
            <dd className="text-slate-200">
              {mb(s.usage.used)} de {mb(s.usage.quota)} disponíveis
            </dd>
          </div>
        )}
      </dl>
      <div className="mt-2 flex flex-wrap gap-2 px-2">
        {s.installable && (
          <button onClick={() => void s.install()} className="rounded bg-sky-600 px-2.5 py-1 text-xs text-white hover:bg-sky-500">
            Instalar aplicação
          </button>
        )}
        {s.tiles && s.tiles.mapa + s.tiles.imagem > 0 && (
          <button
            onClick={() => confirm('Apagar o mapa e a imagem guardados? As medições e referências não são afetadas.') && void s.clearTiles()}
            className="rounded border border-slate-600 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            Apagar mapa guardado
          </button>
        )}
      </div>
      {!s.installed && !s.installable && s.supported && (
        <p className="mt-2 px-2 text-[11px] text-slate-500">
          Para instalar no telemóvel: Android/Chrome — menu ⋮ → “Instalar aplicação”; iPhone/Safari — Partilhar → “Adicionar ao ecrã principal”.
        </p>
      )}
    </div>
  );
}
