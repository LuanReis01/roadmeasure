/** Peças comuns dos ecrãs de produção (botões grandes, campos que gravam ao sair, imagens). */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { measureDb } from '../measure/db';
import { photoBytes } from '../photos/photoRepo';
import { POSITION_LABEL, STATUS_LABEL, positionFor, type CatalogItem, type DocStatus, type LinePosition } from './model';
import { markArt } from './markArt';
import { placeholderPng } from './placeholderPng';
import { useLive } from './useLive';

export { useLive };

export const btn = 'rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:min-h-11';
export const btnMain = 'rounded-lg bg-sky-600 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:min-h-11';
export const btnDanger = 'rounded-lg border border-red-800 px-3 py-2 text-sm text-red-300 hover:bg-red-950 disabled:opacity-40 pointer-coarse:min-h-11';
// 16 px em ecrãs táteis: com menos, o iPhone amplia a página ao tocar no campo
export const input = 'w-full min-w-0 rounded-lg border border-slate-600 bg-slate-800 px-2.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 disabled:border-slate-800 disabled:bg-slate-900 disabled:text-slate-300 pointer-coarse:text-base';


const STATUS_STYLE: Record<DocStatus, [string, string]> = {
  rascunho: ['✎', 'bg-slate-700 text-slate-100'],
  submetido: ['➤', 'bg-sky-900 text-sky-100'],
  'em-validacao': ['◔', 'bg-sky-900 text-sky-100'],
  devolvido: ['↩', 'bg-amber-900 text-amber-100'],
  validado: ['◕', 'bg-teal-900 text-teal-100'],
  aprovado: ['✔', 'bg-emerald-900 text-emerald-100'],
  rejeitado: ['✖', 'bg-red-950 text-red-200'],
  cancelado: ['⊘', 'bg-slate-800 text-slate-400'],
};
export function StatusBadge({ s }: { s: DocStatus }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[s][1]}`}>
      <span aria-hidden>{STATUS_STYLE[s][0]}</span>
      {STATUS_LABEL[s]}
    </span>
  );
}

/** Campo de texto que só grava quando se sai dele (ou com Enter). */
/**
 * Eixo ou guias. Cada linha só tem uma resposta (as guias nas guias, as outras no eixo), que aparece já marcada.
 * Um registo antigo noutra posição mostra as duas, para se poder manter ou corrigir.
 */
export function PositionPicker({ item, value, onChange }: { item?: Pick<CatalogItem, 'unit' | 'name'>; value: LinePosition | undefined; onChange: (p: LinePosition) => void }) {
  const fixed = item && positionFor(item);
  const only = fixed && (!value || value === fixed) ? fixed : undefined;
  const on = value ?? fixed;
  return (
    <div role="radiogroup" aria-label="Posição da linha" className="grid grid-cols-2 gap-1.5">
      {(only ? [only] : (['eixo', 'guias'] as const)).map((p) => (
        <button key={p} type="button" role="radio" aria-checked={on === p} onClick={() => onChange(p)} className={`min-h-11 rounded-lg border px-3 py-1.5 text-sm font-medium ${only ? 'col-span-2' : ''} ${on === p ? 'border-sky-500 bg-sky-900 text-sky-50' : 'border-slate-600 text-slate-200'}`}>
          {POSITION_LABEL[p]}{p === 'guias' && <span className="font-normal"> (× 2)</span>}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, value, onSave, disabled, type = 'text', area, list, placeholder, className = '', inputMode }: {
  label: string; value: string; onSave: (v: string) => void; disabled?: boolean; type?: 'text' | 'date' | 'time'; area?: boolean; list?: readonly string[]; placeholder?: string; className?: string; inputMode?: 'decimal' | 'numeric';
}) {
  const [v, setV] = useState(value);
  const id = useId();
  useEffect(() => setV(value), [value]);
  const commit = () => {
    if (v.trim() !== value) onSave(v.trim());
  };
  const common = { id, value: v, disabled, placeholder, className: input, onBlur: commit };
  return (
    <div className={`block min-w-0 ${className}`}>
      <label htmlFor={id} className="mb-1 block text-xs text-slate-400">{label}</label>
      {area ? (
        <textarea {...common} rows={2} onChange={(e) => setV(e.target.value)} />
      ) : (
        <input {...common} type={type} inputMode={inputMode} list={list ? `${id}-l` : undefined} onChange={(e) => {
          setV(e.target.value);
          // data e hora escolhem-se num seletor: grava logo que estejam completas
          if (type !== 'text' && e.target.value) onSave(e.target.value);
        }} onKeyDown={(e) => e.key === 'Enter' && commit()} />
      )}
      {list && <datalist id={`${id}-l`}>{list.map((x) => <option key={x} value={x} />)}</datalist>}
    </div>
  );
}

/** Secção que abre e fecha; `info` resume o que lá está sem abrir. */
export function Section({ title, info, open, children }: { title: string; info?: ReactNode; open?: boolean; children: ReactNode }) {
  const [o, setO] = useState(!!open);
  return (
    <section className="rounded-xl border border-slate-700 bg-slate-900">
      <button className="flex w-full items-center gap-2 px-3 py-3 text-left" aria-expanded={o} onClick={() => setO(!o)}>
        <span className={`text-slate-400 transition-transform ${o ? 'rotate-90' : ''}`} aria-hidden>▸</span>
        <span className="font-semibold text-slate-100">{title}</span>
        <span className="ml-auto min-w-0 truncate text-right text-xs text-slate-400">{info}</span>
      </button>
      {o && <div className="space-y-3 border-t border-slate-800 p-3">{children}</div>}
    </section>
  );
}

const urls = new Map<string, string>();
const urlOf = (key: string, bytes: Uint8Array, mime: string) => {
  let u = urls.get(key);
  if (!u) urls.set(key, (u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }))));
  return u;
};
/** Imagem da marcação: a carregada no catálogo; senão, o desenho que vem com a aplicação; senão, "pendente". */
export function MarkImage({ hash, of, variant, alt, className = 'h-12 w-16' }: { hash: string | null; of: string; variant?: string; alt: string; className?: string }) {
  const art = hash ? null : markArt(of, variant);
  const img = useLive(() => (hash ? measureDb.paintImages.get(hash) : Promise.resolve(undefined)), [hash]);
  // <img> não executa programas que um SVG pudesse trazer
  const src = img ? urlOf(img.hash, img.data, img.mime) : art ? urlOf(art.key, new TextEncoder().encode(art.svg), 'image/svg+xml') : urlOf('pendente', placeholderPng(), 'image/png');
  return <img src={src} alt={img || art ? alt : `Imagem pendente: ${alt}`} title={art ? `Desenho à escala — ${art.source}` : img ? `${img.origin === 'oficial' ? 'Desenho oficial' : 'Desenho da empresa'} — ${img.source}` : 'Imagem pendente: ainda não há desenho técnico validado'} className={`${className} shrink-0 rounded ${art ? 'bg-[#33383d]' : 'bg-white'} object-contain`} />;
}

export function PhotoThumb({ id, alt, className }: { id: string; alt: string; className: string }) {
  const f = useLive(async () => (await photoBytes(id, 'reduzida')) ?? (await photoBytes(id, 'original')), [id]);
  const url = useMemo(() => (f ? URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: f.mime })) : null), [f]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return url ? <img src={url} alt={alt} className={`${className} object-cover`} /> : <div className={`${className} flex items-center justify-center bg-slate-800 p-1 text-center text-[10px] text-slate-400`}>não está neste aparelho</div>;
}

/** Pergunta com motivo/observações, no próprio ecrã. */
export function AskBox({ title, label, required, confirm, danger, busy, onCancel, onOk }: {
  title: string; label: string; required?: boolean; confirm: string; danger?: boolean; busy?: boolean; onCancel: () => void; onOk: (text: string) => void;
}) {
  const [t, setT] = useState('');
  const id = useId();
  return (
    <div className="space-y-2 rounded-xl border border-slate-600 bg-slate-800/60 p-3" role="group" aria-label={title}>
      <p className="text-sm font-semibold">{title}</p>
      <label htmlFor={id} className="block text-xs text-slate-400">{label}{required ? ' (obrigatório)' : ' (opcional)'}</label>
      <textarea id={id} rows={2} maxLength={2000} className={input} value={t} onChange={(e) => setT(e.target.value)} />
      <div className="flex gap-2">
        <button className={`${btn} flex-1`} onClick={onCancel}>Voltar</button>
        <button className={`${danger ? btnDanger : btnMain} flex-1`} disabled={busy || (required && t.trim().length < 3)} onClick={() => onOk(t.trim())}>{confirm}</button>
      </div>
    </div>
  );
}

export const Note = ({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error'; children: ReactNode }) => (
  <p role={tone === 'error' ? 'alert' : undefined} className={`rounded-lg p-2.5 text-xs leading-relaxed ${tone === 'error' ? 'bg-red-950 text-red-200' : tone === 'warn' ? 'bg-amber-950 text-amber-200' : 'bg-slate-800 text-slate-300'}`}>{children}</p>
);
