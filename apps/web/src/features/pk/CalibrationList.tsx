import { useEffect, useState } from 'react';
import { formatPk } from '@roadmeasure/geo';
import { useMapStore } from '../../store/mapStore';
import { KIND_LABEL, OUTCOME_LABEL, SCOPE_LABEL, listCalibrations } from './calibrations';
import { setReferenceStatus } from './refsDb';
import { userName } from './identity';
import { usePkStore } from './pkStore';

type Row = Awaited<ReturnType<typeof listCalibrations>>[number];
const btn = 'rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-700 pointer-coarse:py-2';

/** Histórico das calibrações de PK, com reversão. Os registos nunca são apagados. */
export default function CalibrationList({ road }: { road: string }) {
  const version = usePkStore((s) => s.version);
  const engine = usePkStore((s) => s.engine);
  const calibrate = usePkStore((s) => s.calibrate);
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState(10);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    // o registo é gravado logo a seguir ao recálculo: lê-se também depois dele
    const load = () => void listCalibrations().then(setRows);
    load();
    const t = setTimeout(load, 600);
    return () => clearTimeout(t);
  }, [version]);

  const list = rows.filter((r) => !road || r.road === road);
  if (!list.length) return null;

  async function change(r: Row, undo: boolean) {
    if (!userName()) return setMsg('Indique primeiro o seu nome, no topo deste separador.');
    const reason = undo ? prompt(`Motivo para reverter ${r.road} PK ${formatPk(r.pkConfirmed)}:`) : 'Reposta';
    if (!reason?.trim()) return;
    try {
      await calibrate(undo ? 'reversao' : 'reposicao', async () => {
        await setReferenceStatus(r.refId, undo ? 'rejeitada' : 'por-validar', reason);
        return r.refId;
      }, reason);
      setMsg(undo ? 'Calibração revertida. Os PK voltaram ao cálculo anterior.' : 'Confirmação reposta.');
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  return (
    <div>
      <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Calibrações de PK{road ? ` da ${road}` : ''}</h3>
      {msg && <p className="mb-1 text-cyan-200">{msg}</p>}
      <ol className="space-y-1">
        {list.slice(0, shown).map((r) => {
          const ref = engine?.refById.get(r.refId);
          const latest = rows.find((x) => x.refId === r.refId)?.id === r.id; // só a última alteração de cada PK se reverte
          return (
            <li key={r.id} className="rounded border border-slate-700">
              <button className="w-full px-2 py-1.5 text-left" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                <span className="block text-slate-100">
                  <b>
                    {r.road} PK {formatPk(r.pkConfirmed)}
                  </b>{' '}
                  · {KIND_LABEL[r.kind][0].toLowerCase() + KIND_LABEL[r.kind].slice(1)}
                </span>
                <span className={`block ${r.result === 'pendente-validacao' ? 'text-amber-300' : 'text-slate-400'}`}>
                  v{r.version} · {new Date(r.at).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' })} · {r.user} · {OUTCOME_LABEL[r.result]}
                </span>
              </button>
              {open === r.id && (
                <div className="space-y-2 border-t border-slate-700 px-2 py-1.5">
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                    {(
                      [
                        ['PK anterior', r.pkBefore === null ? 'não havia' : `${formatPk(r.pkBefore)}${r.source ? ` (${r.source})` : ''}`],
                        ['Diferença', r.diff === null ? '' : `${Math.round(r.diff)} m`],
                        ['PK depois', r.pkAfter === null ? 'sem PK' : formatPk(r.pkAfter)],
                        ['Troço', r.segment ? `${formatPk(r.segment.pkFrom)} a ${formatPk(r.segment.pkTo)} (${Math.round(r.segment.length)} m)` : ''],
                        ['Âmbito', r.scope ? SCOPE_LABEL[r.scope] : ''],
                        ['Método', r.method],
                        ['Limitado por', r.refsUsed.join(', ')],
                        ['Sentido', r.direction ?? 'não indicado'],
                        ['Confiança', r.confidence ?? ''],
                        ['Posição', `${r.lat.toFixed(6)}, ${r.lon.toFixed(6)}${r.accuracy !== null ? ` (± ${Math.round(r.accuracy)} m)` : ''}`],
                        ['Motivo', r.reason],
                        ['Nota', r.message],
                        ['Base central', r.syncedAt ? 'sincronizada' : r.syncError ? `recusada: ${r.syncError}` : 'por enviar'],
                      ] as [string, string][]
                    )
                      .filter(([, v]) => v)
                      .map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="text-slate-400">{k}</dt>
                          <dd className="min-w-0 break-words text-slate-100">{v}</dd>
                        </div>
                      ))}
                  </dl>
                  <div className="flex flex-wrap gap-1.5">
                    <button className={btn} onClick={() => useMapStore.getState().map?.flyTo({ center: [r.lon, r.lat], zoom: 16 })}>
                      Ver no mapa
                    </button>
                    {latest && ref && ref.status !== 'rejeitada' && (
                      <button className={btn} onClick={() => void change(r, true)}>
                        Reverter
                      </button>
                    )}
                    {latest && ref?.status === 'rejeitada' && (
                      <button className={btn} onClick={() => void change(r, false)}>
                        Repor
                      </button>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {list.length > shown && (
        <button className="mt-1 text-cyan-300 underline" onClick={() => setShown((n) => n + 20)}>
          Ver mais ({list.length - shown})
        </button>
      )}
    </div>
  );
}
