import { useEffect, useRef, useState } from 'react';
import type { MeasureHistoryEntry } from './db';
import { exportBackup, importBackup, measurementHistory, pendingOps } from './measureRepo';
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
  if (!deleted.length) return null;
  return (
    <div className="rounded border border-slate-700 p-2 text-xs">
      <button className="flex w-full items-center text-left text-slate-300" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Apagadas ({deleted.length})<span className="ml-auto text-slate-500">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <ul className="mt-2 space-y-1">
          {deleted.map((m) => (
            <li key={m.id} className="flex items-center gap-2">
              <span className="truncate text-slate-400">{m.name}</span>
              <button className="ml-auto shrink-0 text-sky-300 hover:underline" onClick={() => void restore(m.id)}>
                Repor
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Cópia de segurança local (JSON) e reposição, e estado da fila de envio. */
export function BackupTools() {
  const load = useMeasureStore((s) => s.load);
  const list = useMeasureStore((s) => s.list);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void pendingOps().then((o) => setPending(o.length));
  }, [list]);

  const download = async () => {
    const b = await exportBackup();
    const blob = new Blob([JSON.stringify(b)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roadmeasure-medicoes-${b.exportedAt.slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg(`Cópia criada: ${b.measurements.length} medições, ${b.tracks.length} percursos, ${b.trackPoints.length} pontos GPS.`);
  };
  const restore = async (f: File) => {
    try {
      const r = await importBackup(JSON.parse(await f.text()));
      await load();
      setMsg(`Reposição: ${r.added} novas, ${r.updated} atualizadas, ${r.kept} mantidas (a versão local era igual ou mais recente), ${r.tracksAdded} percursos.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-1.5 rounded border border-slate-700 p-2 text-xs">
      <p className="font-semibold text-slate-200">Cópia de segurança</p>
      <p className="text-[11px] text-slate-400">
        As medições estão guardadas só neste navegador. Faça cópias regulares.
        {pending !== null && pending > 0 && ` ${pending} alteração(ões) por enviar quando existir servidor.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <button className="rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-700" onClick={() => void download()}>
          Descarregar cópia (JSON)
        </button>
        <button className="rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-700" onClick={() => input.current?.click()}>
          Repor cópia…
        </button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void restore(f);
            e.target.value = '';
          }}
        />
      </div>
      {msg && <p className="text-slate-300">{msg}</p>}
    </div>
  );
}
