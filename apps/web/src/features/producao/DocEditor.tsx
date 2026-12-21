/** Uma folha de medições ou um diário: preencher, rever, submeter, validar e exportar. */
import { useMemo, useRef, useState } from 'react';
import { measureDb } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { useGpsStore } from '../gps/gpsStore';
import { addPhoto } from '../photos/photoRepo';
import { findPlace, usePhotoStore } from '../photos/photoStore';
import { reduceImage } from '../photos/reduceImage';
import { userName } from '../pk/identity';
import { useSyncStore } from '../sync/syncStore';
import { decide, type Decision } from './actions';
import { listCatalog } from './catalogRepo';
import DiarySections from './DiarySections';
import { DocHistory, LinkedFolhas, Steps, SyncLine, when } from './DocParts';
import { canDecide, canFix, decidesAsOwner, cancelSubmit, deleteDoc, docLines, docNumber, docTitle, keepMine, lockReason, refreshLine, removeLine, requestSubmit, restoreDoc, saveData, setPosition, updateLine, useServerVersion as takeServerVersion } from './docRepo';
import LinesTable, { type LineActions } from './LinesTable';
import MeasurePicker from './MeasurePicker';
import { ACTION_LABEL, PAINT_KIND_LABEL, STATUS_LABEL, STEP_LABEL, fmt, fmtDay, lineName, paintKind, possibleDuplicates, submitProblems, totals, type DocData, type PaintKind } from './model';
import { AskBox, Field, Note, PhotoThumb, Section, StatusBadge, btn, btnDanger, btnMain, useLive } from './ui';

export type Save = (fn: (d: DocData) => DocData) => Promise<boolean>;

const ASK = {
  submeter: ['Submeter para validação', 'Submeter'],
  corrigir: ['Corrigir este registo', 'Começar a corrigir'],
  validar: ['Validar este registo', 'Validar'],
  devolver: ['Devolver para correção', 'Devolver'],
  rejeitar: ['Rejeitar definitivamente', 'Rejeitar'],
  cancelar: ['Cancelar o registo', 'Cancelar registo'],
  revisao: ['Abrir uma revisão', 'Abrir revisão'],
} as const;

export default function DocEditor({ id, onBack, onOpen }: { id: string; onBack: () => void; onOpen: (id: string) => void }) {
  const doc = useLive(() => measureDb.prodDocs.get(id), [id]);
  const ctx = useLive(async () => {
    const d = await measureDb.prodDocs.get(id);
    if (!d) return null;
    const [project, settings, all] = await Promise.all([measureDb.projects.get(d.projectId), measureDb.prodSettings.get(d.projectId), measureDb.prodDocs.where('projectId').equals(d.projectId).toArray()]);
    return { project, settings, all: all.filter((x) => !x.deletedAt) };
  }, [id]);
  const catalog = useLive(async () => new Map((await listCatalog()).map((c) => [c.id, c])), []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<keyof typeof ASK | null>(null);
  const [fix, setFix] = useState<string | null>(null);
  const cam = useRef<HTMLInputElement>(null);
  const photoLine = useRef<string | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const all = ctx?.all;
  const lines = useMemo(() => (doc ? docLines(doc, all ?? []) : null), [doc, all]);
  if (!doc || !ctx || !lines) return <p className="p-4 text-sm text-slate-400">A abrir…</p>;

  const ro = readOnlyReason(ctx.project);
  const mine = ctx.settings?.mine ?? [];
  const fixing = fix !== null && canFix(doc, mine);
  const editable = !(ro ?? lockReason(doc, fixing));
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setError('');
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      top.current?.scrollIntoView({ block: 'start' });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const reason = fixing ? fix! : undefined;
  const save: Save = (fn) => run(() => saveData(id, fn, reason));
  const set = (k: 'number' | 'date' | 'cliente' | 'local' | 'centroCusto' | 'chefe' | 'responsavel' | 'notes') => (v: string) => void save((d) => ({ ...d, [k]: v }));
  const t = totals(lines.every);
  const own = totals(lines.own);
  const problems = submitProblems(doc.kind, doc.data);
  const dup = possibleDuplicates(lines.own, lines.linked.flatMap((x) => x.lines)).length;
  const isDiary = doc.kind === 'diario';
  const kindNow = paintKind(doc.data, lines.every);
  const kindOfLines = paintKind({}, lines.every);
  const step = doc.workflow && doc.step !== null ? doc.workflow[doc.step] : null;
  const mayDecide = canDecide(doc, ctx.settings);
  const asOwner = decidesAsOwner(doc, ctx.settings);
  const office = mine.some((f) => f === 'responsavel_obra' || f === 'direcao_producao');
  const waiting = ['submetido', 'em-validacao', 'validado'].includes(doc.status);
  const wasSubmitted = doc.events.some((e) => e.action === 'submeter');
  const lastOf = (a: string) => [...doc.events].reverse().find((e) => e.action === a);

  const lineActions: LineActions | undefined = editable
    ? {
        update: (l, p) => void run(() => updateLine(id, l, p, reason)),
        remove: (l) => confirm('Retirar esta medição? Fica registado no histórico.') && void run(() => removeLine(id, l, reason)),
        position: (l, p) => void run(() => setPosition(id, l, p, reason)),
        refresh: (l, c) => void run(() => refreshLine(id, l, c, reason)),
        photo: (l) => {
          photoLine.current = l;
          cam.current?.click();
        },
      }
    : undefined;

  const onPhotos = async (files: File[]) => {
    const lineId = photoLine.current;
    for (const f of files) {
      await run(async () => {
        const p = await addPhoto({ projectId: doc.projectId, bytes: new Uint8Array(await f.arrayBuffer()), mime: f.type || 'image/jpeg', fileName: f.name, source: 'camara', fix: useGpsStore.getState().fix, findPlace, reduce: reduceImage });
        await saveData(id, (d) => ({ ...d, photos: [...d.photos, { id: p.id, sha256: p.sha256, lineId, caption: '', by: userName() || '—', at: p.takenAt }] }), reason);
      });
    }
    void usePhotoStore.getState().load();
  };
  const perLine = new Map<string, number>();
  for (const p of doc.data.photos) if (p.lineId) perLine.set(p.lineId, (perLine.get(p.lineId) ?? 0) + 1);

  const exportAs = (format: 'pdf' | 'xlsx') =>
    void run(async () => {
      const { exportDoc } = await import('./exportFiles');
      await exportDoc(doc, lines.linked.map((x) => x.doc), ctx.project?.name ?? 'Projeto', format);
    });

  const exportModel = () =>
    void run(async () => {
      const { exportFolha } = await import('./exportFiles');
      await exportFolha([doc, ...lines.linked.map((x) => x.doc)].flatMap((d) => d.data.lines.map((line) => ({ line, doc: d, project: ctx.project?.name ?? 'Projeto' }))));
    });

  const answer = async (text: string) => {
    if (ask === 'corrigir') {
      setFix(text);
      setAsk(null);
    } else if (ask === 'submeter') {
      if (await run(() => requestSubmit(id, text))) {
        setAsk(null);
        void useSyncStore.getState().syncNow();
      }
    } else if (ask && (await run(() => decide(doc, ask as Decision, ask === 'validar' ? { notes: text } : { reason: text }, asOwner ? ctx.settings : undefined)))) setAsk(null);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 pb-24" ref={top}>
      <input
        ref={cam}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void onPhotos([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <div className="flex items-start gap-2">
        <button className={btn} onClick={onBack} aria-label="Voltar à lista">←</button>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold leading-tight">{docTitle(doc)}</h2>
          <p className="text-xs text-slate-400">{fmtDay(doc.data.date)} · {ctx.project?.name}</p>
        </div>
        <StatusBadge s={doc.status} />
      </div>

      <SyncLine doc={doc} />
      {error && <Note tone="error">{error}</Note>}
      {doc.syncError && !error && <Note tone="error">A base central não aceitou: {doc.syncError}</Note>}
      {ro && <Note tone="warn">{ro}</Note>}
      {doc.deletedAt && !ro && (
        <Note tone="warn">
          Registo eliminado. <button className="underline" onClick={() => void run(() => restoreDoc(id))}>Repor</button>
        </Note>
      )}
      {doc.conflict && (
        <div className="space-y-2 rounded-xl border border-amber-700 p-3 text-sm">
          <p>
            <b>Há duas versões.</b> {doc.conflict.updatedBy} alterou este registo na base central ({when(doc.conflict.updatedAt)}) enquanto tinha aqui alterações por enviar. Nada foi sobreposto.
          </p>
          <p className="text-xs text-slate-400">
            Aqui: {doc.data.lines.length} medições, {fmt(own.total)} m² · Base central: {doc.conflict.data.lines.length} medições, {fmt(totals(doc.conflict.data.lines).total)} m², {STATUS_LABEL[doc.conflict.status]}
          </p>
          <div className="flex gap-2">
            <button className={`${btn} flex-1`} disabled={busy} onClick={() => void run(() => keepMine(id)).then(() => useSyncStore.getState().syncNow())}>Ficar com a minha</button>
            <button className={`${btn} flex-1`} disabled={busy} onClick={() => void run(() => takeServerVersion(id))}>Usar a da base central</button>
          </div>
          <p className="text-xs text-slate-400">A outra versão fica guardada no histórico.</p>
        </div>
      )}
      {doc.status === 'devolvido' && <Note tone="warn">Devolvido por {lastOf('devolver')?.user}: “{lastOf('devolver')?.reason}”. Corrija e volte a submeter.</Note>}
      {doc.version > 1 && doc.status === 'rascunho' && <Note>Revisão aberta por {lastOf('revisao')?.user}: “{lastOf('revisao')?.reason}”. A versão fechada antes continua guardada no histórico.</Note>}
      {fixing && (
        <Note tone="warn">
          A corrigir: “{fix}”. Ao gravar, o registo volta ao primeiro passo de validação. <button className="underline" onClick={() => setFix(null)}>Terminar correção</button>
        </Note>
      )}

      {/* totais sempre à vista */}
      <div className="sticky top-0 z-10 grid grid-cols-3 gap-2 rounded-xl border border-slate-700 bg-slate-900/95 p-2 text-center backdrop-blur" aria-label="Área efetiva">
        {([['Spray', t.spray], ['Manual', t.manual], ['Total', t.total]] as const).map(([l, v]) => (
          <div key={l}>
            <div className="text-xs text-slate-400">{l}</div>
            <div className={`font-semibold ${l === 'Total' ? 'text-sky-300' : ''}`}>{fmt(v)} m²</div>
          </div>
        ))}
      </div>
      {t.pending > 0 && <Note tone="warn">{t.pending} medição(ões) com o fator por confirmar não entram nas somas.</Note>}

      <Section title="Identificação" info={[doc.data.chefe, doc.data.local].filter(Boolean).join(' · ')} open={!doc.data.chefe}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Data" type="date" value={doc.data.date} disabled={!editable} onSave={set('date')} />
          <Field label="Chefe de equipa" value={doc.data.chefe} disabled={!editable} onSave={set('chefe')} list={ctx.settings?.people.map((p) => p.name)} />
          <Field className="col-span-2" label="Local" value={doc.data.local} disabled={!editable} onSave={set('local')} placeholder="Ex.: EN125, km 93 a km 95" />
          <Field label="Cliente" value={doc.data.cliente} disabled={!editable} onSave={set('cliente')} />
          <Field label={isDiary ? 'Responsável pelo registo' : 'Responsável'} value={doc.data.responsavel} disabled={!editable} onSave={set('responsavel')} list={ctx.settings?.people.map((p) => p.name)} />
          <Field label="Centro de custo" value={doc.data.centroCusto} disabled={!editable} onSave={set('centroCusto')} />
          <Field label="Número próprio (opcional)" value={doc.data.number} disabled={!editable} onSave={set('number')} placeholder={docNumber({ ...doc, data: { ...doc.data, number: '' } })} />
        </div>
      </Section>

      {isDiary && (
        <div role="radiogroup" aria-label="Tipo de pintura" className="rounded-xl border border-slate-700 bg-slate-900 p-3">
          <p className="mb-2 font-semibold">Tipo de pintura</p>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(PAINT_KIND_LABEL) as PaintKind[]).map((k) => (
              <button key={k} role="radio" aria-checked={kindNow === k} disabled={!editable} onClick={() => void save((d) => ({ ...d, tipoPintura: k }))} className={`rounded-lg border px-2 py-2 text-sm disabled:cursor-not-allowed pointer-coarse:min-h-11 ${kindNow === k ? 'border-sky-500 bg-sky-900 text-sky-50' : 'border-slate-600 text-slate-300'}`}>
                {k === 'ambos' ? 'Ambos' : PAINT_KIND_LABEL[k]}
              </button>
            ))}
          </div>
          {kindOfLines && kindOfLines !== kindNow && <p className="mt-2 text-xs text-amber-300">Pelas medições do dia, a pintura foi: {PAINT_KIND_LABEL[kindOfLines]}.</p>}
        </div>
      )}

      {isDiary && <LinkedFolhas doc={doc} all={ctx.all} editable={editable} save={save} onOpen={onOpen} dup={dup} />}

      {editable && (
        <Section title={isDiary ? 'Produção não medida no mapa' : 'Acrescentar medições'} info={isDiary ? 'escrever quantidades' : 'Spray · Manual'} open={!isDiary && !doc.data.lines.length}>
          <MeasurePicker onAdd={(l) => save((d) => ({ ...d, lines: [...d.lines, l] }))} />
        </Section>
      )}
      {(!isDiary || lines.own.length > 0) && (
        <Section title={isDiary ? 'Produção escrita neste registo' : 'Medições'} info={`${own.lines} · ${fmt(own.total)} m²`} open>
          {lines.own.length > 0 ? <LinesTable lines={lines.own} actions={lineActions} catalog={catalog} photos={perLine} /> : <p className="text-sm text-slate-400">Ainda não há medições.</p>}
        </Section>
      )}

      {isDiary && <DiarySections data={doc.data} editable={editable} save={save} />}

      <Section title="Fotografias" info={doc.data.photos.length || 'nenhuma'}>
        {editable && (
          <button
            className={`${btnMain} w-full`}
            disabled={busy}
            onClick={() => {
              photoLine.current = null;
              cam.current?.click();
            }}
          >
            Tirar ou escolher fotografias
          </button>
        )}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {doc.data.photos.map((p) => {
            const l = doc.data.lines.find((x) => x.id === p.lineId);
            return (
              <figure key={p.id} className="space-y-1">
                <PhotoThumb id={p.id} alt={p.caption || 'Fotografia'} className="aspect-[4/3] w-full rounded-lg" />
                <figcaption className="text-xs text-slate-400">
                  {when(p.at)} · {p.by}
                  {l && ` · ${lineName(l)}`}
                </figcaption>
                <Field label="Referência" value={p.caption} disabled={!editable} onSave={(caption) => void save((d) => ({ ...d, photos: d.photos.map((x) => (x.id === p.id ? { ...x, caption } : x)) }))} />
                {editable && <button className="text-xs text-red-300 underline" onClick={() => void save((d) => ({ ...d, photos: d.photos.filter((x) => x.id !== p.id) }))}>Tirar do registo</button>}
              </figure>
            );
          })}
        </div>
      </Section>

      <Section title="Observações gerais" info={doc.data.notes}>
        <Field area label="Observações" value={doc.data.notes} disabled={!editable} onSave={set('notes')} />
      </Section>

      <section className="space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-3">
        <h3 className="font-semibold">Submeter e validar</h3>
        {doc.workflow && <Steps doc={doc} />}
        {ask ? (
          <AskBox
            title={ASK[ask][0]}
            confirm={ASK[ask][1]}
            label={ask === 'submeter' || ask === 'validar' ? 'Observações' : 'Motivo'}
            required={ask !== 'submeter' && ask !== 'validar'}
            danger={ask === 'rejeitar' || ask === 'cancelar'}
            busy={busy}
            onCancel={() => setAsk(null)}
            onOk={(text) => void answer(text)}
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            {editable && !waiting && <button className={`${btnMain} flex-1`} disabled={busy || problems.length > 0} onClick={() => setAsk('submeter')}>Submeter</button>}
            {doc.pendingSubmit && !ro && <button className={`${btn} flex-1`} disabled={busy} onClick={() => void run(() => cancelSubmit(id))}>Anular a submissão por enviar</button>}
            {mayDecide && (
              <>
                <button className={`${btnMain} flex-1`} disabled={busy} onClick={() => setAsk('validar')}>{doc.step === doc.workflow!.length - 1 ? 'Aprovar' : 'Validar'}</button>
                <button className={`${btn} flex-1`} disabled={busy} onClick={() => setAsk('devolver')}>Devolver</button>
                <button className={btnDanger} disabled={busy} onClick={() => setAsk('rejeitar')}>Rejeitar</button>
              </>
            )}
            {!ro && !fixing && canFix(doc, mine) && <button className={btn} disabled={busy} onClick={() => setAsk('corrigir')}>Corrigir</button>}
            {!ro && office && (doc.status === 'aprovado' || doc.status === 'rejeitado') && <button className={btn} disabled={busy} onClick={() => setAsk('revisao')}>Abrir revisão</button>}
            {!ro && ((waiting && office) || (!waiting && editable && wasSubmitted)) && <button className={btnDanger} disabled={busy} onClick={() => setAsk('cancelar')}>Cancelar registo</button>}
            {editable && !wasSubmitted && (
              <button className={btnDanger} disabled={busy} onClick={() => confirm('Eliminar este registo? Pode repô-lo em "Eliminados".') && void run(() => deleteDoc(id)).then((ok) => ok && onBack())}>Eliminar</button>
            )}
          </div>
        )}
        {editable && !waiting && problems.map((p) => <p key={p} className="text-xs text-amber-300">Para submeter: {p}</p>)}
        {waiting && !mayDecide && step && <p className="text-xs text-slate-400">À espera de: {STEP_LABEL[step]}.</p>}
        {asOwner && step && <p className="text-xs text-slate-400">À espera de: {STEP_LABEL[step]}. Como dono da empreitada, pode decidir: ao fazê-lo fica com todas as funções nesta empreitada (fica registado).</p>}
      </section>

      <Section title="Histórico" info={doc.events.length ? `${ACTION_LABEL[doc.events.at(-1)!.action]} · ${when(doc.events.at(-1)!.at)}` : 'só neste aparelho'}>
        <DocHistory doc={doc} />
      </Section>

      <div className="grid grid-cols-2 gap-2">
        <button className={`${btn} col-span-2`} disabled={busy} onClick={exportModel}>Folha da empresa (Excel)</button>
        <button className={btn} disabled={busy} onClick={() => exportAs('pdf')}>Exportar PDF</button>
        <button className={btn} disabled={busy} onClick={() => exportAs('xlsx')}>Excel detalhado</button>
      </div>
    </div>
  );
}
