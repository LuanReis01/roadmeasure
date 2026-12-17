/**
 * "Partilhar a aplicação": QR e link para outra pessoa abrir (e instalar) o RoadMeasure sem ter de
 * escrever o endereço. Tudo é gerado no aparelho (sem serviços externos).
 */
import { useEffect, useMemo, useState } from 'react';
import { qrSvg, shareUrl } from './access';

const btn = 'rounded-lg px-3 py-2 text-xs font-medium pointer-coarse:py-2.5 pointer-coarse:text-sm';

/** QR em PNG (para enviar por mensagem ou imprimir): desenha o SVG numa imagem de 1024 px. */
async function downloadPng(svg: string, name: string) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/width="\d+" height="\d+"/, 'width="1024" height="1024"'))}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, 1024, 1024);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  if (!blob) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function ShareDialog({ onClose }: { onClose: () => void }) {
  const url = useMemo(() => shareUrl(), []);
  const svg = useMemo(() => qrSvg(url, 240), [url]);
  const [msg, setMsg] = useState<string | null>(null);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setMsg('Link copiado.');
    } catch {
      setMsg('Não foi possível copiar: selecione o link e copie à mão.');
    }
  };
  /**
   * Partilha do sistema (WhatsApp, e-mail…). Se o aparelho não a abrir (alguns navegadores e o
   * Windows recusam ou falham sem aviso), copia o link e diz o que fazer, em vez de não fazer nada.
   */
  const share = async () => {
    const data: ShareData = { title: 'RoadMeasure', text: 'Abra o RoadMeasure e instale-o no telemóvel:', url };
    const fallback = async (why: string) => {
      try {
        await navigator.clipboard.writeText(url);
        setMsg(`${why} O link foi copiado: cole-o na mensagem.`);
      } catch {
        setMsg(`${why} Selecione o link acima e copie-o à mão.`);
      }
    };
    if (typeof navigator.canShare === 'function' && !navigator.canShare(data)) return fallback('Este aparelho não permite partilhar daqui.');
    setMsg('A abrir a partilha…');
    try {
      await navigator.share(data);
      setMsg(null);
    } catch (e) {
      // fechar a janela de partilha sem escolher não é um erro
      if ((e as Error)?.name === 'AbortError') return setMsg(null);
      await fallback('A partilha do sistema não abriu.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Partilhar a aplicação"
        className="max-h-full w-full max-w-sm overflow-y-auto rounded-xl border border-slate-600 bg-slate-900 p-4 text-sm text-slate-200 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-center">
          <h2 className="font-semibold text-slate-100">Partilhar a aplicação</h2>
          <button onClick={onClose} className="ml-auto rounded px-2 text-lg leading-none text-slate-400 hover:bg-slate-700" aria-label="Fechar">
            ✕
          </button>
        </div>
        <p className="mb-3 text-xs text-slate-400">Aponte a câmara do telemóvel ao código para abrir o RoadMeasure. Depois, instale-o para o ter no ecrã principal.</p>
        <div className="mx-auto w-fit rounded-lg bg-white p-2" role="img" aria-label={`Código QR com o endereço ${url}`} dangerouslySetInnerHTML={{ __html: svg }} />
        <input
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          className="mt-3 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-center font-mono text-xs text-slate-100"
          aria-label="Endereço da aplicação"
        />
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <button className={`${btn} bg-sky-600 text-white hover:bg-sky-500`} onClick={() => void copy()}>
            Copiar link
          </button>
          {canShare && (
            <button className={`${btn} bg-slate-700 text-white hover:bg-slate-600`} onClick={() => void share()}>
              Partilhar…
            </button>
          )}
          <button className={`${btn} bg-slate-700 text-white hover:bg-slate-600`} onClick={() => void downloadPng(svg, 'roadmeasure-qr.png')}>
            Descarregar QR (PNG)
          </button>
        </div>
        {msg && (
          <p role="status" className="mt-2 text-center text-xs text-green-300">
            {msg}
          </p>
        )}
        <p className="mt-3 border-t border-slate-700 pt-2 text-[11px] text-slate-500">
          Instalar: Android/Chrome — menu ⋮ → “Instalar aplicação”; iPhone/Safari — botão Partilhar do próprio Safari (ícone ≡ ou ⋯ junto ao endereço → Partilhar) → “Adicionar ao ecrã principal”. O “Partilhar…” desta janela serve só para enviar o link: não tem a opção de instalar. Para sincronizar, cada pessoa precisa de uma conta criada pelo administrador.
        </p>
      </div>
    </div>
  );
}
