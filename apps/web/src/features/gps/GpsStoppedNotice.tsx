/**
 * Aviso e ação explícita quando a localização deixou de chegar por causa do serviço, da permissão
 * ou do fornecedor (C-1). Usado no painel do GPS e no painel do percurso.
 */
import { useEffect, useState } from 'react';
import { useGpsStore, type GpsStatus } from './gpsStore';

/** Texto do motivo por estado (null se o estado não precisa de aviso). */
export function gpsStoppedText(status: GpsStatus, nextRetryAt: number | null, now: number): string | null {
  switch (status) {
    case 'service-off': {
      const s = nextRetryAt ? Math.max(0, Math.ceil((nextRetryAt - now) / 1000)) : null;
      return `A localização do aparelho parece estar desligada. Ative-a: a aplicação volta a ligar-se sozinha${s !== null ? ` (nova tentativa dentro de ${s} s)` : ''}, sem pedir autorização outra vez.`;
    }
    case 'blocked':
      return 'O navegador recusou a localização e não foi possível saber se a permissão foi negada ou se a localização do aparelho está desligada. Verifique as duas e toque em «Tentar de novo».';
    case 'denied':
      return 'A permissão de localização foi negada para este site. A aplicação não volta a pedi-la sozinha: autorize-a nas definições do navegador (ícone à esquerda do endereço → Permissões → Localização). Ao autorizar, o GPS retoma.';
    case 'unavailable':
      return 'O serviço de localização não está disponível (o fornecedor do aparelho devolveu um erro). A aplicação continua à escuta e volta a ligar-se sozinha.';
    default:
      return null;
  }
}

export function GpsStoppedNotice({ className = '' }: { className?: string }) {
  const status = useGpsStore((s) => s.status);
  const nextRetryAt = useGpsStore((s) => s.nextRetryAt);
  const retryNow = useGpsStore((s) => s.retryNow);
  // só para voltar a desenhar a contagem a cada segundo; a hora é lida no momento
  const [, setTick] = useState(0);
  useEffect(() => {
    if (status !== 'service-off') return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [status]);
  const text = gpsStoppedText(status, nextRetryAt, Date.now());
  if (!text) return null;
  const canRetry = status === 'service-off' || status === 'blocked' || status === 'denied';
  return (
    <div className={`space-y-1 rounded border border-amber-600/60 bg-amber-950/40 px-2 py-1 text-amber-200 ${className}`} role="status">
      <p>{text}</p>
      {canRetry && (
        <button onClick={retryNow} className="rounded border border-amber-500 px-2 py-0.5 text-xs font-semibold text-amber-100 hover:bg-amber-900/60">
          {status === 'service-off' ? 'Tentar agora' : 'Tentar de novo'}
        </button>
      )}
    </div>
  );
}
