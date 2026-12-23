/** Ecrãs inteiros para associar: as marcações de um artigo, ou o artigo de uma marcação. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useParts } from '../../components/parts';
import { CATEGORIES, categoryOf, type Category } from '../producao/model';
import { Note, btn, btnMain, input } from '../producao/ui';
import { fits } from './auto';
import type { LpuItem } from './lpuModel';
import { candidates, type Mark } from './suggest';
import { norm, unitKind } from './units';

/** Ecrãs abertos uns por cima dos outros: Escape fecha só o de cima. */
const open: symbol[] = [];

export function FullScreen({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const leave = useRef(onClose);
  leave.current = onClose;
  useEffect(() => {
    const me = Symbol();
    open.push(me);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || open.at(-1) !== me) return;
      e.stopImmediatePropagation(); // não fecha também o ecrã de baixo
      leave.current();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      open.splice(open.indexOf(me), 1);
      window.removeEventListener('keydown', key, true);
    };
  }, []);
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[60] flex flex-col bg-slate-950 [color-scheme:dark] pb-[var(--rm-safe-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-slate-100">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        <h1 className="min-w-0 flex-1 truncate font-semibold">{title}</h1>
        <button className={btn} onClick={onClose} aria-label="Fechar">✕</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain"><div className="mx-auto max-w-3xl space-y-3 p-3">{children}</div></div>
      {footer && <footer className="shrink-0 border-t border-sky-700 bg-slate-900 px-3 py-3"><div className="mx-auto flex max-w-3xl gap-2">{footer}</div></footer>}
    </div>,
    document.body,
  );
}

const matches = (q: string) => {
  const words = norm(q).split(' ').filter(Boolean);
  return (s: string) => words.every((w) => norm(s).includes(w));
};
export const itemName = (i: LpuItem) => [i.code, i.text].filter(Boolean).join(' · ') || 'Artigo sem designação';

/** Que marcações preenchem este artigo. */
export function MarkPicker({ item, marks, value, others, onClose, onSave }: {
  item: LpuItem;
  marks: Mark[];
  value: string[];
  /** marcação → números dos outros artigos em que já conta */
  others: Map<string, string>;
  onClose: () => void;
  onSave: (keys: string[]) => void;
}) {
  const [on, setOn] = useState(() => new Set(value));
  const [q, setQ] = useState('');
  const kind = unitKind(item.unit);
  const list = useMemo(() => marks.filter((m) => fits(kind, m.item) || on.has(m.key)).filter((m) => matches(q)(`${m.name} ${m.item.group}`)), [marks, kind, q]); // eslint-disable-line react-hooks/exhaustive-deps
  // as que já lá estavam vêm primeiro, para se conferirem sem procurar
  const before = useMemo(() => new Set(value), [value]);
  const groups: [string, Mark[]][] = [
    ['Já escolhidas', list.filter((m) => before.has(m.key))] as [string, Mark[]],
    ...(Object.keys(CATEGORIES) as Category[]).map((c): [string, Mark[]] => [CATEGORIES[c], list.filter((m) => categoryOf(m.item) === c && !before.has(m.key))]),
  ].filter(([, l]) => l.length);
  const toggle = (keys: string[], to: boolean) => setOn((s) => {
    const n = new Set(s);
    for (const k of keys) if (to) n.add(k);
    else n.delete(k);
    return n;
  });
  return (
    <FullScreen title="Marcações deste artigo" onClose={onClose} footer={<>
      <button className={`${btn} flex-1`} onClick={onClose}>Cancelar</button>
      <button className={`${btnMain} flex-[2]`} onClick={() => onSave([...on])}>Usar {on.size} marcação(ões)</button>
    </>}>
      <p className="text-sm font-medium">{itemName(item)} <span className="text-slate-400">({item.unit})</span></p>
      <input type="search" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar: contínua, 0,12, setas…" aria-label="Procurar marcações" />
      {!groups.length && <Note>Nenhuma marcação se mede nesta unidade com essas palavras.</Note>}
      {groups.map(([c, l]) => {
        const all = l.every((m) => on.has(m.key));
        return (
          <section key={c} className="rounded-xl border border-slate-700 bg-slate-900">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 py-1 pl-3 pr-1">
              <h2 className="text-sm font-semibold">{c}</h2>
              <button className="rounded px-3 py-2 text-xs text-sky-300 pointer-coarse:min-h-11" onClick={() => toggle(l.map((m) => m.key), !all)}>{all ? 'Nenhuma' : 'Todas'}</button>
            </div>
            {l.map((m) => (
              <label key={m.key} className="flex min-h-11 items-center gap-3 px-3 py-1.5 text-sm">
                <input type="checkbox" className="h-5 w-5 shrink-0" checked={on.has(m.key)} onChange={(e) => toggle([m.key], e.target.checked)} />
                <span className="min-w-0 flex-1">{m.name}{others.get(m.key) && <span className="block text-xs text-amber-300">já conta em {others.get(m.key)}</span>}</span>
              </label>
            ))}
          </section>
        );
      })}
    </FullScreen>
  );
}

/** Em que artigo entra esta marcação. */
export function ArticlePicker({ mark, items, onClose, onPick, onIgnore }: { mark: Mark; items: LpuItem[]; onClose: () => void; onPick: (itemId: string) => void; onIgnore?: () => void }) {
  const [q, setQ] = useState('');
  const all = useMemo(() => candidates(mark, items), [mark, items]);
  const list = all.filter(({ item }) => matches(q)(itemName(item)));
  const { shown, more } = useParts(list, q);
  return (
    <FullScreen title="Escolher o artigo" onClose={onClose} footer={onIgnore && <button className={`${btn} flex-1`} onClick={onIgnore}>Não entra neste auto</button>}>
      <p className="text-sm">As medições de <b>{mark.name}</b> entram em:</p>
      {all.length > 8 && <input type="search" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar artigo" aria-label="Procurar artigos" />}
      {!all.length && <Note tone="warn">Nenhum artigo da lista se mede numa unidade que sirva para esta marcação.</Note>}
      <ul className="space-y-2">
        {shown.map(({ item, score }) => (
          <li key={item.id}>
            <button className={`w-full rounded-xl border bg-slate-900 p-3 text-left text-sm hover:border-sky-500 ${score > 0 ? 'border-sky-700' : 'border-slate-700'}`} onClick={() => onPick(item.id)}>
              <span className="line-clamp-3">{itemName(item)}</span>
              <span className="mt-1 block text-xs text-slate-400">{item.unit}{score > 0 && <span className="text-sky-300"> · parece ser este</span>}</span>
            </button>
          </li>
        ))}
      </ul>
      {more}
    </FullScreen>
  );
}
