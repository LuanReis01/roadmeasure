/** "Apagar todas" no fim das listas de medições avulsas, com "Desfazer". Um só toque, sem pergunta. */
import { useEffect, useState } from 'react';

export default function ClearAll<T>({ count, hint, busy, label, clear, undo, size, reset }: {
  count: number;
  hint: string;
  /** porque é que agora não se pode (null = pode) */
  busy: string | null;
  label: string;
  clear: () => Promise<T>;
  undo: (done: T) => Promise<void>;
  /** quantas se apagaram */
  size: (done: T) => number;
  /** quando muda (outro projeto), o "Desfazer" deixa de fazer sentido aqui */
  reset: string;
}) {
  const [done, setDone] = useState<{ v: T } | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDone(null);
    setError(null);
  }, [reset]);
  const run = async (fn: () => Promise<void>) => {
    if (working) return;
    setWorking(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  };
  const n = done ? size(done.v) : 0;
  return (
    <>
      {n > 0 && (
        <div role="status" className="mt-2 flex items-center gap-2 rounded border border-amber-600/60 bg-amber-950/30 px-2 py-1.5 text-xs text-amber-100">
          <span className="min-w-0">{n === 1 ? '1 medição apagada' : `${n} medições apagadas`}, também do mapa.</span>
          <button className="ml-auto shrink-0 rounded px-3 py-1.5 font-semibold text-sky-300 hover:underline disabled:opacity-50 pointer-coarse:min-h-11" disabled={working} onClick={() => void run(async () => {
            await undo(done!.v);
            setDone(null);
          })}>
            Desfazer
          </button>
        </div>
      )}
      {count > 0 && (
        <div className="mt-2">
          <button
            className="w-full rounded-lg border border-red-800 px-3 py-2 text-sm font-semibold text-red-300 hover:bg-red-950 disabled:opacity-50 pointer-coarse:min-h-11"
            disabled={!!busy || working}
            onClick={() => void run(async () => setDone({ v: await clear() }))}
          >
            {working ? 'A apagar…' : `${label} (${count.toLocaleString('pt-PT')})`}
          </button>
          <p className="mt-1 text-[11px] leading-snug text-slate-400">{busy ?? hint}</p>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </>
  );
}
