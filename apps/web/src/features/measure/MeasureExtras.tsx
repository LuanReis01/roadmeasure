import { useEffect, useRef, useState } from 'react';
import type { MeasureHistoryEntry } from './db';
import { createBackupFile, photosSize, restoreBackupFile } from '../backup/backupFile';
import { useParts } from '../../components/parts';
import { useElementStore } from '../elements/elementStore';
import { usePkStore } from '../pk/pkStore';
import { useSyncStore } from '../sync/syncStore';
import { measurementHistory } from './measureRepo';
import { useMeasureStore } from './measureStore';

const ACTION_LABEL: Record<MeasureHistoryEntry['action'], string> = {
  criada: 'Criada',
  editada: 'Alterada',
  apagada: 'Apagada',
  reposta: 'Reposta',
  migrada: 'Migrada (v1 → v2)',
  restaurada: 'Restaurada de cópia',
  recebida: 'Recebida da base central',
  conflito: 'Conflito resolvido',
};

const FIELD_LABEL: Record<string, string> = {
  name: 'nome',
  coords: 'geometria',
  breaks: 'quebras',
  width: 'largura',
  multiplier: 'multiplicador',
  notes: 'observações',
  deletedAt: 'apagada',
  gpsAccuracy: 'precisão GPS',
  origin: 'origem',
  route: 'posição ou cálculo',
};

/** Histórico de alterações de uma medição. */
export function HistoryList({ id, rev }: { id: string; rev: number }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<MeasureHistoryEntry[]>([]);
  useEffect(() => {
    if (open) void measurementHistory(id).then(setRows);
  }, [open, id, rev]);
  return (
    <div className="border-t border-slate-700 pt-2">
      <button className="text-slate-400 hover:text-slate-200" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Histórico {open ? '▴' : '▾'}
      </button>
      {open && (
        <ul className="mt-1 space-y-0.5 text-[11px] text-slate-400">
          {rows.map((h) => (
            <li key={h.id}>
              <span className="text-slate-300">{ACTION_LABEL[h.action]}</span> · {new Date(h.at).toLocaleString('pt-PT')} · {h.user} · rev {h.rev}
              {Object.keys(h.changes).length > 0 && ` · ${Object.keys(h.changes).map((k) => FIELD_LABEL[k] ?? k).join(', ')}`}
              {h.reason ? ` · ${h.reason}` : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Medições apagadas (eliminação lógica), com reposição. */
export function DeletedList() {
  const { deleted, restore } = useMeasureStore();
  const [open, setOpen] = useState(false);
  const activeProject = useSyncStore((s) => s.activeProject);
  const { shown, more } = useParts(deleted, activeProject);
  if (!deleted.length) return null;
  return (
    <div className="rounded border border-slate-700 p-2 text-xs">
      <button className="flex w-full items-center text-left text-slate-300" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Apagadas ({deleted.length})<span className="ml-auto text-slate-500">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <ul className="mt-2 space-y-1">
          {shown.map((m) => (
            <li key={m.id} className="flex items-center gap-2">
              <span className="truncate text-slate-400">{m.name}</span>
              <button className="ml-auto shrink-0 text-sky-300 hover:underline" onClick={() => void restore(m.id)}>
                Repor
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && more}
    </div>
  );
}

const plural = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
const listText = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}` : (parts[0] ?? ''));
const mb = (bytes: number) => (bytes < 1048576 ? 'menos de 1 MB' : `${Math.round(bytes / 1048576)} MB`);

/** Cópia de segurança de tudo o que está neste aparelho, e reposição. */
export function BackupTools() {
  const { user, counts } = useSyncStore();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [photos, setPhotos] = useState<{ count: number; bytes: number } | null>(null);
  const [withPhotos, setWithPhotos] = useState(true);
  const input = useRef<HTMLInputElement>(null);
  const run = async (what: string, fn: () => Promise<string>) => {
    if (busy) return;
    setBusy(what);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const download = () =>
    run('A preparar a cópia…', async () => {
      const { blob, fileName, data: d, refs, datasets } = await createBackupFile({ photos: withPhotos });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const what = [
        ...plural(d.projects!.length, 'projeto', 'projetos'),
        ...plural(d.measurements.length, 'medição', 'medições'),
        ...plural(d.tracks.length, 'percurso', 'percursos'),
        ...plural(d.prodDocs!.length, 'folha ou diário', 'folhas e diários'),
        ...plural(d.elements!.length, 'elemento do inventário', 'elementos do inventário'),
        ...plural(new Set(d.photoFiles!.map((f) => f.photoId)).size, 'fotografia', 'fotografias'),
        ...plural(refs, 'referência PK', 'referências PK'),
        ...plural(datasets, 'conjunto de PK', 'conjuntos de PK'),
      ];
      return `Cópia criada (${mb(blob.size)}): ${listText(what)}. Guarde o ficheiro fora deste aparelho.`;
    });
  const restore = (f: File) =>
    run('A repor…', async () => {
      const r = await restoreBackupFile(f);
      await useSyncStore.getState().loadProjects();
      await useMeasureStore.getState().load();
      await useElementStore.getState().load();
      if (r.refsAdded || r.datasetsAdded) await usePkStore.getState().refresh();
      await useSyncStore.getState().refreshCounts();
      const what = [
        ...plural(r.projectsAdded, 'projeto', 'projetos'),
        ...plural(r.added, 'medição', 'medições'),
        ...plural(r.tracksAdded, 'percurso', 'percursos'),
        ...plural(r.docsAdded, 'folha ou diário', 'folhas e diários'),
        ...plural(r.elementsAdded, 'elemento do inventário', 'elementos do inventário'),
        ...plural(r.photosAdded, 'fotografia', 'fotografias'),
        ...plural(r.refsAdded, 'referência PK', 'referências PK'),
        ...plural(r.datasetsAdded, 'conjunto de PK', 'conjuntos de PK'),
      ];
      return [
        what.length ? `Reposto: ${listText(what)}.` : 'Já cá estava tudo: não foi preciso repor nada.',
        r.updated ? `${r.updated} medição(ões) atualizada(s) para a versão mais recente da cópia.` : '',
        r.projectsAdded ? 'As medições aparecem ao escolher cada projeto, em cima.' : '',
        r.photosWithoutImage ? `${r.photosWithoutImage} fotografia(s) não reposta(s): a cópia foi feita sem as imagens.` : '',
      ]
        .filter(Boolean)
        .join(' ');
    });
  const btn = 'rounded border border-slate-600 px-2 py-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-50';

  return (
    <details className="rounded border border-slate-700 p-2 text-xs" onToggle={(e) => e.currentTarget.open && void photosSize().then(setPhotos)}>
      <summary className="cursor-pointer font-semibold text-slate-200">Cópia de segurança</summary>
      <div className="mt-1.5 space-y-1.5">
        <p className="text-[11px] text-slate-400">
          {user ? 'O que já foi enviado está também na base central. ' : 'Sem sessão iniciada, os dados estão só neste aparelho: faça cópias regulares. '}
          {counts.pending > 0 && `Há ${counts.pending} alteração(ões) que ainda só existem aqui. `}
          A cópia leva todos os projetos desta conta neste aparelho: medições, percursos, Pinturas, inventário, fotografias e PK. Repor não apaga nada.
        </p>
        {photos !== null && photos.count > 0 && (
          <label className="flex items-center gap-2 py-1">
            <input type="checkbox" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} />
            Incluir as {photos.count} fotografias ({mb(photos.bytes)})
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <button className={btn} disabled={!!busy} onClick={() => void download()}>
            Descarregar cópia
          </button>
          <button className={btn} disabled={!!busy} onClick={() => input.current?.click()}>
            Repor cópia…
          </button>
          <input
            ref={input}
            type="file"
            accept=".zip,.json,application/zip,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void restore(f);
              e.target.value = '';
            }}
          />
        </div>
        {(busy || msg) && (
          <p className="text-slate-300" role="status">
            {busy ?? msg}
          </p>
        )}
      </div>
    </details>
  );
}
