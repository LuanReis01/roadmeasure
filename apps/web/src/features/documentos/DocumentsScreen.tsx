/** Documentos do projeto. O primeiro é a lista de preços unitários (LPU), que dá origem ao auto de medições. */
import { useRef, useState } from 'react';
import { measureDb } from '../measure/db';
import { useMeasureStore } from '../measure/measureStore';
import { readOnlyReason } from '../measure/projects';
import { download } from '../producao/exportFiles';
import { fmtDay } from '../producao/model';
import { useProdUi } from '../producao/prodUi';
import type { ProdDoc } from '../producao/types';
import { Note, btn, btnDanger, btnMain, input, useLive } from '../producao/ui';
import { centralRemote, useSyncStore } from '../sync/syncStore';
import { useTrackStore } from '../track/trackStore';
import { canCreateProjects, NO_CREATE } from '../empresa/cargo';
import { isRealProject, priceViewers, seesPrices } from './access';
import { docId, keepMyDoc, setLpuRemoved, useServerDoc as keepServerDoc } from './docsRepo';
import { isDocsUnavailable, originalFile } from './docsSync';
import LpuImport from './LpuImport';
import { articles } from './lpuParse';
import { ACCEPT } from './table';
import type { ProjDoc } from './types';

export default function DocumentsScreen({ project, docs, onProject }: { project: string; docs: ProdDoc[]; onProject: (id: string) => void }) {
  const projects = useSyncStore((s) => s.projects);
  const p = projects.find((x) => x.id === project);
  if (!isRealProject(p)) return <ProjectGate onProject={onProject} />;
  return <ProjectDocuments key={p.id} projectId={p.id} docs={docs} />;
}

/** Os documentos são sempre de um projeto criado: sem ele, cria-se primeiro. */
function ProjectGate({ onProject }: { onProject: (id: string) => void }) {
  const { projects, newProject, setActive } = useSyncStore();
  const busyMap = !!useTrackStore((s) => s.session) || !!useMeasureStore((s) => s.draft);
  const usable = projects.filter((p) => isRealProject(p) && !p.revoked);
  const create = canCreateProjects();
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr('');
    void f().catch((e: Error) => setErr(e.message)).finally(() => setBusy(false));
  };
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-3 pb-24">
      {!create && <Note>{usable.length ? 'Os documentos ficam sempre dentro de um projeto. Escolha em qual.' : `Os documentos ficam sempre dentro de um projeto. ${NO_CREATE}`}</Note>}
      {create && <form className="space-y-3 rounded-2xl border border-sky-700 bg-slate-900 p-4" onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setErr('Escreva o nome do projeto.');
        run(() => newProject(name));
      }}>
        <h2 className="text-lg font-semibold">Crie primeiro um projeto</h2>
        <p className="text-sm text-slate-300">Os documentos, como a lista de preços unitários (LPU), ficam sempre dentro de um projeto. Depois de o criar, escolhe o ficheiro.</p>
        <label className="block text-xs text-slate-400">Nome do projeto<input className={`${input} mt-1`} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: EN1 — marcas 2027" /></label>
        {busyMap && <Note tone="warn">Termine primeiro a medição ou o percurso que tem aberto no mapa.</Note>}
        {err && <Note tone="error">{err}</Note>}
        <button className={`${btnMain} w-full py-3`} disabled={busy || busyMap}>Criar projeto e continuar</button>
      </form>}
      {!create && err && <Note tone="error">{err}</Note>}
      {usable.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm text-slate-400">{create ? 'Ou escolha um projeto que já tem' : 'Os seus projetos'}</h2>
          {usable.map((p) => <button key={p.id} className={`${btn} w-full text-left`} disabled={busy || busyMap} onClick={() => run(async () => {
            await setActive(p.id);
            onProject(p.id); // pode já ser o ativo e estar escolhido "Todas as empreitadas"
          })}>{p.name}</button>)}
        </section>
      )}
    </div>
  );
}

const OpenAuto = () => (
  <div className="space-y-2">
    <button className={`${btnMain} w-full py-3`} onClick={() => useProdUi.getState().go('auto')}>Abrir o auto de medições</button>
    <button className={`${btn} w-full`} onClick={() => useProdUi.getState().go('memoria')}>Memória de cálculo</button>
  </div>
);

/** Quem não vê preços: consulta a lista e o auto, só com quantidades. */
function Consult({ doc, waiting }: { doc: ProjDoc | undefined; waiting: boolean }) {
  return (
    <div className="mx-auto max-w-2xl space-y-3 p-3 pb-24">
      <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-4">
        <h2 className="text-lg font-semibold">Lista de preços unitários (LPU)</h2>
        {doc ? (
          <>
            <p className="text-sm text-slate-300">
              <span className="block break-words">{doc.data.file.name}</span>
              <span className="block text-xs text-slate-400">{articles(doc.data.items).length} artigo(s) · carregada em {fmtDay(doc.data.importedAt)}</span>
            </p>
            <OpenAuto />
            <p className="text-xs text-slate-400">{waiting ? 'Os preços chegam na próxima sincronização.' : `Vê os artigos e as quantidades. Só ${priceViewers()} veem os preços e alteram a lista.`}</p>
          </>
        ) : (
          <p className="text-sm text-slate-300">Este projeto ainda não tem lista de preços. Quem a pode carregar: {priceViewers()}.</p>
        )}
      </section>
    </div>
  );
}

function ProjectDocuments({ projectId, docs }: { projectId: string; docs: ProdDoc[] }) {
  const p = useSyncStore((s) => s.projects.find((x) => x.id === projectId))!;
  const user = useSyncStore((s) => s.user);
  const last = useSyncStore((s) => s.last);
  const data = useLive(async () => ({ set: await measureDb.prodSettings.get(projectId), doc: await measureDb.projDocs.get(docId(projectId)), log: (await measureDb.projDocLog.where('docId').equals(docId(projectId)).sortBy('at')).reverse() }), [projectId]);
  const [file, setFile] = useState<File | null>(null);
  const [removing, setRemoving] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  if (!data) return null;
  const { doc } = data;
  if (!seesPrices(p, data.set) || doc?.prices === false) return <Consult doc={doc && !doc.deletedAt ? doc : undefined} waiting={seesPrices(p, data.set)} />;

  const lpu = doc && !doc.deletedAt ? doc : undefined;
  const ro = readOnlyReason(p);
  const sync = () => void useSyncStore.getState().syncNow();
  const act = (f: () => Promise<unknown>, ok?: string) => void f().then(() => (ok && setMsg({ tone: 'info', text: ok }), sync()), (e: Error) => setMsg({ tone: 'error', text: e.message }));
  const choose = () => picker.current?.click();
  const arts = lpu ? articles(lpu.data.items) : [];
  const linked = arts.filter((i) => lpu!.data.links[i.id]?.length).length;

  return (
    <div className="mx-auto max-w-2xl space-y-3 p-3 pb-24">
      {user && last && isDocsUnavailable() && <Note tone="warn">A base central ainda não guarda documentos (falta aplicar a migração 0022). A lista fica só neste aparelho e será enviada depois.</Note>}
      {ro && <Note tone="warn">{ro}</Note>}
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      {doc?.syncError && !doc.conflict && <Note tone="error">A base central recusou a última alteração: {doc.syncError}</Note>}
      {doc?.conflict && (
        <section className="space-y-2 rounded-2xl border border-amber-700 bg-amber-950/40 p-4">
          <h2 className="font-semibold text-amber-100">Há duas versões da lista de preços</h2>
          <p className="text-sm text-amber-100">{doc.conflict.updatedBy} alterou-a em {fmtDay(doc.conflict.updatedAt)}, enquanto havia alterações suas por enviar. Escolha com qual fica; a outra guarda-se no histórico.</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button className={`${btn} flex-1`} disabled={!!ro} onClick={() => act(() => keepMyDoc(doc.id))}>A deste aparelho ({articles(doc.data.items).length} artigos{doc.deletedAt ? ', retirada' : ''})</button>
            <button className={`${btn} flex-1`} onClick={() => act(() => keepServerDoc(doc.id))}>A de {doc.conflict.updatedBy} ({articles(doc.conflict.data.items).length} artigos{doc.conflict.deletedAt ? ', retirada' : ''})</button>
          </div>
        </section>
      )}
      <input ref={picker} type="file" accept={ACCEPT} className="hidden" aria-label="Ficheiro da lista de preços" onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = ''; // permite voltar a escolher o mesmo ficheiro
        if (f) (setMsg(null), setFile(f));
      }} />
      <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-4">
        <h2 className="text-lg font-semibold">Lista de preços unitários (LPU)</h2>
        {lpu ? (
          <>
            <p className="text-sm text-slate-300">
              <span className="block break-words">{lpu.data.file.name}</span>
              <span className="block text-xs text-slate-400">{arts.length} artigo(s), {linked} com marcações associadas · carregada em {fmtDay(lpu.data.importedAt)}{lpu.data.importedBy !== '—' && ` por ${lpu.data.importedBy}`}{lpu.opId && user ? ' · por enviar' : ''}</span>
            </p>
            <OpenAuto />
            <div className="grid grid-cols-2 gap-2">
              <button className={btn} onClick={() => act(async () => {
                const f = await originalFile(lpu, centralRemote?.documents);
                download(f.bytes, f.name, f.mime || 'application/octet-stream');
              })}>Descarregar original</button>
              <button className={btn} disabled={!!ro || !!doc?.conflict} onClick={choose}>Substituir a lista</button>
            </div>
            {removing ? (
              <div className="space-y-2 rounded-xl border border-red-900 p-3" role="group" aria-label="Retirar a lista">
                <p className="text-sm">Retirar a lista deste projeto? O auto deixa de aparecer. As medições não mudam e pode repor a lista quando quiser.</p>
                <div className="flex gap-2">
                  <button className={`${btn} flex-1`} onClick={() => setRemoving(false)}>Voltar</button>
                  <button className={`${btnDanger} flex-1`} onClick={() => (setRemoving(false), act(() => setLpuRemoved(projectId, true)))}>Retirar</button>
                </div>
              </div>
            ) : (
              <button className="px-1 py-2 text-xs text-slate-400 underline pointer-coarse:min-h-11" disabled={!!ro || !!doc?.conflict} onClick={() => setRemoving(true)}>Retirar a lista do projeto</button>
            )}
          </>
        ) : (
          <>
            <p className="text-sm text-slate-300">Carregue a lista do contrato em <b>Excel, CSV ou PDF</b>. A aplicação transforma-a no auto de medições do projeto <b>{p.name}</b>, e as medições passam a preenchê-lo sozinhas.</p>
            <button className={`${btnMain} w-full py-3`} disabled={!!ro || !!doc?.conflict} onClick={choose}>Escolher o ficheiro da LPU</button>
            <p className="text-xs text-slate-400">Só {priceViewers()} veem os preços; os outros membros veem as quantidades. Um PDF digitalizado (fotografia da página) não dá para ler.</p>
            {doc?.deletedAt && !doc.conflict && <button className={`${btn} w-full`} disabled={!!ro} onClick={() => act(() => setLpuRemoved(projectId, false), 'Lista reposta.')}>Repor a lista retirada ({doc.data.file.name})</button>}
          </>
        )}
      </section>
      {data.log.length > 0 && (
        <details className="rounded-xl border border-slate-800">
          <summary className="cursor-pointer px-3 py-3 text-sm text-slate-400">Histórico neste aparelho</summary>
          <ul className="space-y-1.5 px-3 pb-3 text-xs text-slate-300">
            {data.log.slice(0, 100).map((l) => <li key={l.id}><span className="text-slate-500">{fmtDay(l.at)} · {l.user}</span> {l.text}</li>)}
          </ul>
        </details>
      )}
      {file && (
        <LpuImport key={`${file.name}|${file.lastModified}`} projectId={projectId} projectName={p.name} file={file} current={lpu?.data} docs={docs} onClose={() => setFile(null)} onDone={() => {
          setFile(null);
          sync();
          useProdUi.getState().go('auto');
        }} />
      )}
    </div>
  );
}
