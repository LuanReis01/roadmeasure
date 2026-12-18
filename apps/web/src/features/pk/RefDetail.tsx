import { useEffect, useState } from 'react';
import { formatDms, formatPk, normalizeRoadRef, parseCoordinateQuery, parsePkValue, type KmDirection } from '@roadmeasure/geo';
import { useMapStore } from '../../store/mapStore';
import { usePkStore } from './pkStore';
import { referenceHistory, resolveConflict, setReferenceStatus, updateReference } from './refsDb';
import { COORD_SOURCE_LABEL, FIELD_LABEL, OBSERVED_IN_LABEL, STATUS_LABEL, type PkReference, type RefHistoryEntry } from './refsModel';
import { userName } from './identity';
import type { CalibKind } from './calibrations';

const input = 'mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100';
const STATUS_CLASS = { 'por-validar': 'bg-amber-500 text-slate-900', validada: 'bg-cyan-600 text-white', rejeitada: 'bg-slate-600 text-slate-200' } as const;

export function StatusBadge({ status }: { status: PkReference['status'] }) {
  return <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${STATUS_CLASS[status]}`}>{STATUS_LABEL[status]}</span>;
}

/** Estado na base central (só aparece depois da primeira sincronização ou quando há um problema). */
function SyncLine({ ref_ }: { ref_: PkReference }) {
  if (ref_.syncError && ref_.syncError.rev === ref_.rev) return <p className="text-red-300">Base central: recusada — {ref_.syncError.message}</p>;
  if (ref_.syncRev == null) return null;
  return <p className="text-slate-500">Base central: {(ref_.syncLocalRev ?? null) === ref_.rev ? `sincronizada (revisão ${ref_.syncRev})` : 'alterações por enviar'}</p>;
}

const fmtVal = (k: string, v: unknown) => (v === null || v === undefined || v === '' ? '—' : k === 'pk' ? formatPk(Number(v)) : String(v));

/** Ficha de uma referência observada: dados, problemas, histórico, correção e validação. */
export default function RefDetail({ refId, compact = false }: { refId: string; compact?: boolean }) {
  const engine = usePkStore((s) => s.engine);
  const refresh = usePkStore((s) => s.refresh);
  const calibrate = usePkStore((s) => s.calibrate);
  const ref = engine?.refById.get(refId);
  const issues = engine?.issuesByRef.get(refId) ?? [];
  const [history, setHistory] = useState<RefHistoryEntry[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    setHistory(null);
    setEditing(false);
    setMsg(null);
  }, [refId]);
  useEffect(() => {
    if (showHistory) void referenceHistory(refId).then(setHistory);
  }, [showHistory, refId, ref?.rev]);

  if (!ref) return <p className="text-xs text-slate-400">Referência não encontrada.</p>;
  const recal = engine!.recalOf(ref.id);
  const used = engine!.refCalib.used.has(ref.id) || !!recal?.applied;

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      await refresh();
      setMsg(ok);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const setStatus = (status: PkReference['status'], kind: CalibKind, reason: string, ok: string) =>
    act(
      () =>
        calibrate(
          kind,
          async () => {
            await setReferenceStatus(ref.id, status, reason);
            return ref.id;
          },
          reason,
        ),
      ok,
    );
  const needUser = () => {
    if (!userName()) {
      setMsg('Indique primeiro o seu nome no separador PK (utilizador responsável).');
      return false;
    }
    return true;
  };

  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-base font-bold text-white">
          ◆ {ref.road} — PK {formatPk(ref.pk)}
        </span>
        {ref.classification === 'oficial' ? (
          <span className="rounded bg-emerald-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-100">PK oficial</span>
        ) : (
          <span className="rounded bg-cyan-900 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-cyan-100">PK observado</span>
        )}
        <StatusBadge status={ref.status} />
      </div>
      {ref.classification === 'oficial' && (
        <p className="text-emerald-200">
          Fonte: {ref.sourceEntity} — {ref.sourceReference} (classificada por um validador na base central)
        </p>
      )}
      <p className="text-slate-400">{used ? 'Usada no cálculo dos PK intermédios.' : ref.status === 'rejeitada' ? 'Rejeitada — não entra no cálculo (mantida no histórico).' : 'Não usada no cálculo (ver problemas ou falta de outra referência na mesma estrada).'}</p>
      {recal?.applied && (
        <p className="text-slate-300">
          Corrige "{recal.source}" em {Math.round(recal.applied.delta)} m neste local.
        </p>
      )}
      {recal?.message && <p className="text-amber-300">{recal.message}</p>}
      <SyncLine ref_={ref} />

      {ref.conflict && (
        <div className="rounded border border-amber-600 bg-amber-950/40 p-2">
          <p className="font-semibold text-amber-200">{ref.conflictServerRev != null ? 'Alterada na base central por outra pessoa' : 'Conflito de sincronização'}</p>
          <p className="text-amber-100">
            Recebida de {ref.conflict.user}: {ref.conflict.road} PK {formatPk(ref.conflict.pk)} · {ref.conflict.lat.toFixed(6)}, {ref.conflict.lon.toFixed(6)} · {STATUS_LABEL[ref.conflict.status]}
          </p>
          <div className="mt-1 flex gap-2">
            <button className="rounded bg-slate-700 px-2 py-1 text-white hover:bg-slate-600" onClick={() => needUser() && void act(() => resolveConflict(ref.id, 'local'), 'Mantida a versão local.')}>
              Manter a minha
            </button>
            <button className="rounded bg-amber-700 px-2 py-1 text-white hover:bg-amber-600" onClick={() => needUser() && void act(() => resolveConflict(ref.id, 'recebida'), 'Adotada a versão recebida.')}>
              Usar a recebida
            </button>
          </div>
        </div>
      )}

      {issues.length > 0 && (
        <ul className="space-y-1 rounded border border-slate-700 p-2">
          {issues.map((i, k) => (
            <li key={k} className={i.severity === 'erro' ? 'text-red-300' : 'text-amber-300'}>
              {i.severity === 'erro' ? '✖' : '⚠'} {i.message}
              {i.otherId && engine!.refById.get(i.otherId) && (
                <span className="text-slate-400"> (com {engine!.refById.get(i.otherId)!.road} PK {formatPk(engine!.refById.get(i.otherId)!.pk)})</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <EditForm
          ref_={ref}
          onCancel={() => setEditing(false)}
          onSave={(patch, reason) =>
            act(async () => {
              await calibrate('correcao', () => updateReference(ref.id, patch, reason), reason);
              setEditing(false);
            }, 'Correção guardada (histórico atualizado).')
          }
        />
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          <dt className="text-slate-400">Coordenadas</dt>
          <dd className="font-mono text-slate-100">
            {ref.lat.toFixed(7)}, {ref.lon.toFixed(7)}
          </dd>
          {!compact && (
            <>
              <dt className="text-slate-400">DMS</dt>
              <dd className="font-mono text-slate-100">{formatDms([ref.lon, ref.lat])}</dd>
            </>
          )}
          <dt className="text-slate-400">Posição</dt>
          <dd className="text-slate-100">
            {COORD_SOURCE_LABEL[ref.coordSource]}
            {ref.accuracy !== null ? ` · ± ${ref.accuracy} m` : ''}
            {engine!.refCalib.projections.get(ref.id) ? ` · ${engine!.refCalib.projections.get(ref.id)!.offset.toFixed(1)} m do eixo` : ''}
          </dd>
          <dt className="text-slate-400">Sentido</dt>
          <dd className="text-slate-100">{ref.direction ?? 'Não indicado'}</dd>
          <dt className="text-slate-400">PK lido em</dt>
          <dd className="text-slate-100">{OBSERVED_IN_LABEL[ref.observedIn]}</dd>
          <dt className="text-slate-400">Registo</dt>
          <dd className="text-slate-100">
            {new Date(ref.observedAt).toLocaleString('pt-PT')} · {ref.user}
          </dd>
          {ref.notes && (
            <>
              <dt className="text-slate-400">Observações</dt>
              <dd className="text-slate-100">{ref.notes}</dd>
            </>
          )}
          <dt className="text-slate-400">Revisão</dt>
          <dd className="text-slate-100">
            {ref.rev} · alterada {new Date(ref.updatedAt).toLocaleString('pt-PT')}
          </dd>
        </dl>
      )}

      {!editing && (
        <div className="flex flex-wrap gap-1.5">
          <button
            className="rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-700"
            onClick={() => useMapStore.getState().map?.flyTo({ center: [ref.lon, ref.lat], zoom: Math.max(useMapStore.getState().map!.getZoom(), 17) })}
          >
            Ver no mapa
          </button>
          <button className="rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-700" onClick={() => needUser() && setEditing(true)}>
            Corrigir
          </button>
          {ref.status !== 'validada' && ref.status !== 'rejeitada' && (
            <button className="rounded bg-cyan-700 px-2 py-1 text-white hover:bg-cyan-600" onClick={() => needUser() && void setStatus('validada', 'validacao', '', 'Referência validada.')}>
              Validar
            </button>
          )}
          {ref.status !== 'rejeitada' ? (
            <button
              className="rounded px-2 py-1 text-red-300 hover:bg-red-950"
              onClick={() => {
                if (!needUser()) return;
                const reason = prompt('Motivo da rejeição (a referência fica guardada, mas deixa de ser usada):');
                if (reason !== null) void setStatus('rejeitada', 'reversao', reason, 'Referência rejeitada.');
              }}
            >
              Rejeitar
            </button>
          ) : (
            <button className="rounded px-2 py-1 text-slate-200 hover:bg-slate-700" onClick={() => needUser() && void setStatus('por-validar', 'reposicao', 'Reposta', 'Referência reposta (por validar).')}>
              Repor
            </button>
          )}
          <button className="rounded px-2 py-1 text-slate-300 hover:bg-slate-700" onClick={() => setShowHistory((v) => !v)}>
            Histórico {showHistory ? '▴' : '▾'}
          </button>
        </div>
      )}
      {msg && <p className="text-cyan-200">{msg}</p>}

      {showHistory && (
        <ol className="max-h-56 space-y-1.5 overflow-y-auto border-l border-slate-700 pl-2">
          {(history ?? []).map((h) => (
            <li key={h.id}>
              <span className="text-slate-300">
                {new Date(h.at).toLocaleString('pt-PT')} · <b>{h.action}</b> · {h.user}
              </span>
              {Object.entries(h.changes).map(([k, v]) => (
                <div key={k} className="text-slate-400">
                  {FIELD_LABEL[k as keyof PkReference] ?? k}: {fmtVal(k, v.from)} → {fmtVal(k, v.to)}
                </div>
              ))}
              {h.reason && <div className="italic text-slate-400">“{h.reason}”</div>}
            </li>
          ))}
          {history?.length === 0 && <li className="text-slate-500">Sem histórico.</li>}
        </ol>
      )}
    </div>
  );
}

function EditForm({ ref_, onSave, onCancel }: { ref_: PkReference; onSave(p: Partial<PkReference>, reason: string): Promise<void>; onCancel(): void }) {
  const [road, setRoad] = useState(ref_.road);
  const [pk, setPk] = useState(formatPk(ref_.pk));
  const [coords, setCoords] = useState(`${ref_.lat.toFixed(7)}, ${ref_.lon.toFixed(7)}`);
  const [acc, setAcc] = useState(ref_.accuracy === null ? '' : String(ref_.accuracy));
  const [direction, setDirection] = useState<KmDirection | ''>(ref_.direction ?? '');
  const [notes, setNotes] = useState(ref_.notes);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    const pkV = parsePkValue(pk, 'km');
    const c = parseCoordinateQuery(coords);
    const accV = acc.trim() ? Number(acc.replace(',', '.')) : null;
    if (pkV === null) return setErr('PK inválido.');
    if (!c) return setErr('Coordenadas inválidas.');
    if (!reason.trim()) return setErr('Indique o motivo da correção.');
    // o campo mostra 7 casas decimais (~1 cm): só conta como deslocada se mudou para além disso
    const moved = Math.abs(c.lonLat[0] - ref_.lon) > 2e-7 || Math.abs(c.lonLat[1] - ref_.lat) > 2e-7;
    const keepPos = !moved ? { lon: ref_.lon, lat: ref_.lat } : { lon: c.lonLat[0], lat: c.lonLat[1] };
    setErr(null);
    await onSave(
      {
        road: normalizeRoadRef(road) ?? road.trim().toUpperCase(),
        pk: pkV,
        ...keepPos,
        accuracy: accV,
        direction: direction || null,
        notes: notes.trim(),
        ...(moved ? { coordSource: 'manual' as const } : {}),
      },
      reason,
    );
  };

  return (
    <div className="space-y-1.5 rounded border border-cyan-800 p-2">
      <div className="grid grid-cols-2 gap-2">
        <label className="text-slate-400">
          Estrada
          <input value={road} onChange={(e) => setRoad(e.target.value)} className={input} />
        </label>
        <label className="text-slate-400">
          PK
          <input value={pk} onChange={(e) => setPk(e.target.value)} className={`${input} font-mono`} />
        </label>
      </div>
      <label className="block text-slate-400">
        Coordenadas (WGS84, DMS ou PT-TM06)
        <input value={coords} onChange={(e) => setCoords(e.target.value)} className={`${input} font-mono`} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-slate-400">
          Precisão (m)
          <input value={acc} onChange={(e) => setAcc(e.target.value)} className={input} />
        </label>
        <label className="text-slate-400">
          Sentido
          <select value={direction} onChange={(e) => setDirection(e.target.value as KmDirection | '')} className={input}>
            <option value="">Não indicado</option>
            <option value="crescente">Crescente</option>
            <option value="decrescente">Decrescente</option>
          </select>
        </label>
      </div>
      <label className="block text-slate-400">
        Observações
        <input value={notes} onChange={(e) => setNotes(e.target.value)} className={input} />
      </label>
      <label className="block text-slate-400">
        Motivo da correção *
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="ex.: PK mal transcrito" className={input} />
      </label>
      {err && <p className="text-red-300">{err}</p>}
      <div className="flex gap-2">
        <button className="rounded bg-cyan-700 px-2 py-1 text-white hover:bg-cyan-600" onClick={() => void submit()}>
          Guardar correção
        </button>
        <button className="rounded px-2 py-1 text-slate-300 hover:bg-slate-700" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
