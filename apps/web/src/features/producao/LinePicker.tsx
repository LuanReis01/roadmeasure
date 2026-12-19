/** Ecrã inteiro para escolher um tipo de linha (guias ou eixo), com a opção de não haver. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ensureCatalog, listCatalog } from './catalogRepo';
import LineChooser from './LineChooser';
import { fixedPosition, fmtFactor, hasPosition, type CatalogItem, type LinePosition } from './model';
import { btn, useLive } from './ui';

export default function LinePicker({ title, position, value, none, onClose, children }: {
  title: string;
  position: LinePosition;
  value: CatalogItem | null;
  /** texto da opção "não há"; sem ele, é obrigatório escolher um tipo */
  none?: string;
  onClose: () => void;
  /** botões, com a escolha feita (undefined = ainda por escolher) */
  children: (picked: CatalogItem | null | undefined) => ReactNode;
}) {
  const [picked, setPicked] = useState<CatalogItem | null | undefined>(value ?? undefined);
  const all = useLive(listCatalog, []);
  const list = useMemo(() => (all ?? []).filter((c) => c.active && hasPosition(c) && (fixedPosition(c) ?? position) === position), [all, position]);
  useEffect(() => void ensureCatalog(), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  // fora do painel da gravação: a transformação CSS dele prendia o ecrã inteiro lá dentro
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[60] flex flex-col bg-slate-950 [color-scheme:dark] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-slate-100">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        <h1 className="min-w-0 flex-1 truncate font-semibold">{title}</h1>
        <button className={btn} onClick={onClose} aria-label="Fechar sem mudar">✕</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-3xl space-y-3 p-3">
          {none && <button aria-pressed={picked === null} className={`min-h-11 w-full rounded-lg border px-3 py-2 text-left text-sm ${picked === null ? 'border-sky-500 bg-sky-900 text-sky-50' : 'border-slate-600 text-slate-200'}`} onClick={() => setPicked(null)}>{none}</button>}
          {all && <LineChooser key={picked === null ? 'sem' : 'com'} list={list} value={picked ?? null} onPick={(c) => setPicked(c ?? undefined)} />}
        </div>
      </div>
      <footer className="shrink-0 border-t border-sky-700 bg-slate-900 px-3 py-3">
        <div className="mx-auto max-w-3xl space-y-2">
          <p className="text-sm font-semibold">{picked === undefined ? 'Escolha o tipo, a largura e o traço/espaço' : picked ? `${picked.name} · fator ${fmtFactor(picked.factor)}` : none}</p>
          {children(picked)}
        </div>
      </footer>
    </div>,
    document.body,
  );
}
