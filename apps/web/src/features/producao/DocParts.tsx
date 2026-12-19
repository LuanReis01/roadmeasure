/** Partes de um registo: envio, passos de validação, folhas associadas e histórico. */
import { useState } from 'react';
import { measureDb } from '../measure/db';
import { useSyncStore } from '../sync/syncStore';
import { loadHistory } from './actions';
import type { Save } from './DocEditor';
import { docNumber, docTitle, freeSheets } from './docRepo';
import LinesTable from './LinesTable';
import { ACTION_LABEL, FUNC_LABEL, STATUS_LABEL, STEP_LABEL, fmt, fmtDay, isVoid, totals, uniqueLines, type ProdFunc } from './model';
import type { ProdDoc, ServerHistory } from './types';
import { Note, Section, StatusBadge, btn, btnMain, input, useLive } from './ui';

export const when = (iso: string) => new Date(iso).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' });

/** Diz sempre se o que se vê já está na base central. */
export function SyncLine({ doc }: { doc: ProdDoc }) {
  const { busy, user, configured } = useSyncStore();
  const pending = !!(doc.opId || doc.pendingSubmit);
  const text = doc.conflict
    ? 'Em conflito: escolha a versão.'
    : doc.pendingSubmit
      ? 'Submissão por enviar. Só conta como submetido quando a base central confirmar.'
      : pending
        ? 'Guardado neste aparelho · por enviar.'
        : 'Guardado e sincronizado com a base central.';
  const warn = pending || !!doc.conflict;
  return (
    <p className={`text-xs ${warn ? 'text-amber-300' : 'text-emerald-300'}`} role="status">
      <span aria-hidden>{warn ? '● ' : '✔ '}</span>
      {busy && pending ? 'A enviar…' : text}
      {pending && configured && !user && ' Entre na base central para enviar.'}
    </p>
  );
}

export function Steps({ doc }: { doc: ProdDoc }) {
  const at = doc.status === 'aprovado' ? doc.workflow!.length : (doc.step ?? -1);
  return (
    <ol className="space-y-1 text-sm">
      {doc.workflow!.map((s, k) => {
        const done = at > k;
        const now = at === k;
        return (
          <li key={s} className={`flex items-center gap-2 ${done ? 'text-emerald-300' : now ? 'font-semibold text-slate-100' : 'text-slate-500'}`}>
            <span aria-hidden>{done ? '✔' : now ? '➤' : '○'}</span>
            {STEP_LABEL[s]}
            {now && <span className="text-xs font-normal text-slate-400">(à espera)</span>}
          </li>
        );
      })}
    </ol>
  );
}

export function LinkedFolhas({ doc, all, editable, save, onOpen, dup }: { doc: ProdDoc; all: ProdDoc[]; editable: boolean; save: Save; onOpen: (id: string) => void; dup: number }) {
  const linked = all.filter((d) => doc.data.folhas.includes(d.id));
  const free = all.filter((d) => d.kind === 'folha' && !isVoid(d.status) && !doc.data.folhas.includes(d.id)).sort((a, b) => b.data.date.localeCompare(a.data.date));
  const ofDay = freeSheets(all, doc.data.date);
  const lines = uniqueLines(linked.flatMap((f) => f.data.lines));
  const elsewhere = (id: string) => all.filter((d) => d.kind === 'diario' && d.id !== doc.id && d.data.folhas.includes(id)).length;
  return (
    <Section title="Produção do dia" info={`${lines.length} medição(ões) · ${fmt(totals(lines).total)} m²`} open>
      {editable && ofDay.length > 0 && (
        <div className="space-y-2 rounded-lg border border-sky-700 bg-sky-950 p-2.5 text-sm">
          <p>
            Há {ofDay.reduce((n, f) => n + f.data.lines.length, 0)} medição(ões) de {fmtDay(doc.data.date)} por associar ({fmt(totals(ofDay.flatMap((f) => f.data.lines)).total)} m²).
          </p>
          <button className={`${btnMain} w-full`} onClick={() => void save((d) => ({ ...d, folhas: [...new Set([...d.folhas, ...ofDay.map((f) => f.id)])] }))}>Associar as medições deste dia</button>
        </div>
      )}
      {lines.length > 0 ? <LinesTable lines={lines} /> : <p className="text-sm text-slate-400">Sem medições associadas.</p>}
      {linked.map((f) => (
        <div key={f.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-800/60 p-2">
          <button className="min-w-0 flex-1 basis-40 text-left" onClick={() => onOpen(f.id)}>
            <span className="block text-sm font-medium underline decoration-slate-600">{docTitle(f)}</span>
            <span className="block text-xs text-slate-400">
              {fmtDay(f.data.date)} · {fmt(totals(f.data.lines).total)} m²
              {elsewhere(f.id) > 0 && ` · também em ${elsewhere(f.id)} outro(s) diário(s)`}
            </span>
          </button>
          <StatusBadge s={f.status} />
          {editable && <button className={btn} aria-label={`Desassociar ${docTitle(f)}`} onClick={() => void save((d) => ({ ...d, folhas: d.folhas.filter((x) => x !== f.id) }))}>✕</button>}
        </div>
      ))}
      {dup > 0 && (
        <Note tone="warn">
          {dup} medição(ões) da produção direta são iguais a medições das folhas associadas (mesmo elemento, quantidade e zona). Se for o mesmo trabalho, retire-as da produção direta para não contar duas vezes.
        </Note>
      )}
      {editable &&
        (free.length ? (
          <select className={input} value="" aria-label="Associar medições de outra folha" onChange={(e) => {
            // guardado já: a lista volta ao início antes de a gravação acabar
            const id = e.target.value;
            if (id) void save((d) => ({ ...d, folhas: [...new Set([...d.folhas, id])] }));
          }}>
            <option value="">+ Associar medições de outra folha…</option>
            {free.map((f) => (
              <option key={f.id} value={f.id}>
                {[docNumber(f), fmtDay(f.data.date), `${fmt(totals(f.data.lines).total)} m²`, f.data.local].filter(Boolean).join(' — ')}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-xs text-slate-400">Não há outras folhas nesta empreitada para associar.</p>
        ))}
      <p className="text-xs text-slate-500">Associar não copia: cada medição conta uma só vez nos totais.</p>
    </Section>
  );
}

export function DocHistory({ doc }: { doc: ProdDoc }) {
  const log = useLive(() => measureDb.prodLog.where('docId').equals(doc.id).reverse().sortBy('at'), [doc.id]);
  const [h, setH] = useState<ServerHistory | null>(null);
  const [err, setErr] = useState('');
  return (
    <div className="space-y-3 text-sm">
      <ul className="space-y-2">
        {[...doc.events].reverse().map((e) => (
          <li key={e.id} className="border-l-2 border-slate-600 pl-2">
            <b>{ACTION_LABEL[e.action] ?? e.action}</b>
            {e.from && <span className="text-slate-400"> ({STATUS_LABEL[e.from]} → {STATUS_LABEL[e.to]})</span>}
            <span className="block text-xs text-slate-400">
              {[when(e.at), e.user, FUNC_LABEL[e.func as ProdFunc], e.version > 1 ? `revisão ${e.version - 1}` : ''].filter(Boolean).join(' · ')}
            </span>
            {(e.reason || e.notes) && <span className="block text-xs">{[e.reason, e.notes].filter(Boolean).join(' — ')}</span>}
          </li>
        ))}
      </ul>
      {!!log?.length && (
        <details>
          <summary className="cursor-pointer text-xs text-slate-300">Alterações feitas neste aparelho ({log.length})</summary>
          <ul className="mt-2 space-y-2 text-xs text-slate-400">
            {log.map((r) => (
              <li key={r.id}>
                {when(r.at)} · {r.user}
                <ul className="list-disc pl-4">{r.changes.map((c, k) => <li key={k}>{c}</li>)}</ul>
                {r.discarded && <p>Versão posta de lado: {r.discarded.lines.length} medições, {fmt(totals(r.discarded.lines).total)} m².</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {doc.syncRev !== null && !h && (
        <button className={btn} onClick={() => void (async () => setH(await loadHistory(doc.id)))().catch((e: Error) => setErr(e.message))}>
          Ver as versões da base central
        </button>
      )}
      {err && !h && <Note tone="error">{err}</Note>}
      {h && (
        <ul className="space-y-1 text-xs text-slate-300">
          {h.approvals.map((a) => (
            <li key={`a${a.version}`} className="text-emerald-300">
              ✔ Versão aprovada{a.version > 1 ? ` (revisão ${a.version - 1})` : ''} em {when(a.at)} por {a.user}: {fmt(totals([...a.snapshot.data.lines, ...a.snapshot.linked.flatMap((l) => l.data.lines)]).total)} m²
            </li>
          ))}
          {h.revisions.map((r) => (
            <li key={r.rev}>
              Gravação {r.rev} · {when(r.at)} · {r.user} · {r.data.lines.length} medições, {fmt(totals(r.data.lines).total)} m²{r.reason && ` · ${r.reason}`}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
