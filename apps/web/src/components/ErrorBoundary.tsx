/**
 * Ecrã de erro: se uma parte da aplicação falhar ao desenhar-se, mostra-se uma mensagem com "Recarregar"
 * em vez de uma página em branco. À volta de um painel, só esse painel é substituído e o resto continua
 * a funcionar (o mapa e um percurso GPS em curso incluídos). Nada é enviado para fora do aparelho.
 */
import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { APP_VERSION } from '../features/report/ReportPanel';

const main = 'rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-500 pointer-coarse:min-h-11';
const other = 'rounded-lg border border-slate-600 px-4 py-2.5 text-sm text-slate-200 hover:bg-slate-800 pointer-coarse:min-h-11';

/** Partes que só se descarregam quando se abrem: sem rede, ou depois de sair uma versão nova, podem faltar. */
export const isMissingPart = (e: Error) => /dynamically imported module|Importing a module script failed|error loading dynamically|Unable to preload/i.test(e.message);

export function errorDetails(e: Error, where: string, at = new Date()): string {
  return [`RoadMeasure ${APP_VERSION} · ${at.toLocaleString('pt-PT')}`, `${e.name}: ${e.message}`, (e.stack ?? '').split('\n').slice(0, 8).join('\n'), where.trim().split('\n').slice(0, 8).join('\n')].filter(Boolean).join('\n');
}

export function ErrorScreen({ error, where = '', full, onRetry, onClose }: { error: Error; where?: string; full?: boolean; onRetry?: () => void; onClose?: () => void }) {
  const [copied, setCopied] = useState(false);
  const missing = isMissingPart(error);
  const text = errorDetails(error, where);
  return (
    <div role="alert" className={full ? 'fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-slate-950 p-4 text-slate-100' : 'text-slate-100'}>
      <div className="w-full max-w-md space-y-3 rounded-xl border border-amber-600/70 bg-slate-900 p-4 text-sm">
        <h2 className="text-base font-semibold text-amber-200">{missing ? 'Falta uma parte da aplicação' : 'Algo correu mal neste ecrã'}</h2>
        <p>{missing ? 'Não foi possível abrir este ecrã. Pode ter saído uma versão nova, ou não haver rede. Recarregue a aplicação.' : 'A aplicação não conseguiu mostrar este ecrã. Recarregue para continuar.'}</p>
        <p className="text-slate-300">O que já estava guardado continua neste aparelho. Uma medição por acabar pode ter de ser repetida.</p>
        <div className="flex flex-wrap gap-2">
          <button className={main} onClick={() => location.reload()}>
            Recarregar
          </button>
          {onRetry && !missing && (
            <button className={other} onClick={onRetry}>
              Tentar de novo
            </button>
          )}
          {onClose && (
            <button className={other} onClick={onClose}>
              Voltar ao mapa
            </button>
          )}
        </div>
        <details className="text-xs text-slate-400">
          <summary className="cursor-pointer py-2">Detalhes do erro</summary>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-950 p-2">{text}</pre>
          <button className={`${other} mt-2`} onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined)}>
            {copied ? 'Copiado' : 'Copiar detalhes'}
          </button>
        </details>
      </div>
    </div>
  );
}

interface Props {
  children: ReactNode;
  /** ecrã inteiro (a aplicação toda ou um ecrã por cima do mapa) */
  full?: boolean;
  /** fecha só este ecrã e volta ao mapa */
  onClose?: () => void;
}
interface State {
  error: Error | null;
  where: string;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, where: '' };
  static getDerivedStateFromError(e: unknown): Partial<State> {
    return { error: e instanceof Error ? e : new Error(String(e)) };
  }
  componentDidCatch(e: unknown, info: ErrorInfo) {
    console.error('ecrã de erro', e);
    this.setState({ where: info.componentStack ?? '' });
  }
  render() {
    const { error, where } = this.state;
    const { children, full, onClose } = this.props;
    if (!error) return children;
    const reset = () => this.setState({ error: null, where: '' });
    return <ErrorScreen error={error} where={where} full={full} onRetry={reset} onClose={onClose && (() => (onClose(), reset()))} />;
  }
}
