import { useEffect, useMemo, useState } from 'react';
import { formatPk, normalizeRoadRef, parsePkValue, type ObservedRef } from '@roadmeasure/geo';
import { OUTCOME_LABEL, SCOPE_LABEL, pkAt, simulate, type CalibEffect, type CalibrationRecord } from './calibrations';
import { recapture, useConfirm, type ConfirmPoint } from './confirmStore';
import { STATE_LABEL } from './pkEngine';
import { usePkStore } from './pkStore';
import { useRefUi } from './refUiStore';
import { createReference, setReferenceStatus } from './refsDb';
import { setUserName, userName } from './identity';
import type { PkObservedIn } from './refsModel';

const input = 'mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-3 py-2 text-slate-100';
const km = (m: number) => (m >= 1000 ? `${(m / 1000).toLocaleString('pt-PT', { maximumFractionDigits: 1 })} km` : `${Math.round(m)} m`);
const signed = (m: number) => `${m >= 0 ? '+' : '−'}${Math.round(Math.abs(m))} m`;

/** O que muda com a confirmação, em palavras simples. */
function EffectText({ e }: { e: Pick<CalibEffect, 'diff' | 'segment' | 'scope' | 'message' | 'source'> & { result: CalibrationRecord['result'] } }) {
  return (
    <>
      {e.diff !== null && <p>{Math.round(Math.abs(e.diff)) === 0 ? 'Igual ao PK que a aplicação mostrava.' : `Diferença para o PK que a aplicação mostrava: ${signed(e.diff)}.`}</p>}
      {e.result === 'aplicada' && e.segment && (
        <p>
          Corrige os PK de {formatPk(e.segment.pkFrom)} a {formatPk(e.segment.pkTo)} ({km(e.segment.length)}{e.scope ? `, ${SCOPE_LABEL[e.scope]}` : ''}). O resto da estrada não muda.
        </p>
      )}
      {e.message && <p className={e.result === 'pendente-validacao' ? 'text-amber-300' : ''}>{e.message}</p>}
    </>
  );
}

/** Confirmar no local o PK lido num marco: 1) ver a estrada, 2) escrever o PK, 3) confirmar. */
export default function ConfirmPkDialog() {
  const point = useConfirm((s) => s.point);
  return point ? <Dialog point={point} /> : null;
}

function Dialog({ point }: { point: ConfirmPoint }) {
  const close = useConfirm((s) => s.close);
  const engine = usePkStore((s) => s.engine);
  const calibrate = usePkStore((s) => s.calibrate);
  const [road, setRoad] = useState(point.road);
  const [pkText, setPkText] = useState('');
  const [readIn, setReadIn] = useState<PkObservedIn>('marco');
  const [user, setUser] = useState(userName());
  const [askName] = useState(!userName());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CalibrationRecord | null>(null);
  const [undone, setUndone] = useState(false);

  useEffect(() => setRoad(point.road), [point]);

  const name = normalizeRoadRef(road) ?? road.trim().toUpperCase();
  const pk = pkText.trim() ? parsePkValue(pkText, 'km') : null;
  const here = useMemo(() => (engine && name && !done ? pkAt(engine, name, point.lonLat) : null), [engine, name, point, done]);
  const effect = useMemo(() => {
    if (!engine || !name || pk === null || done) return null;
    const ref: ObservedRef = { id: '__novo__', road: name, pk, lonLat: point.lonLat, accuracy: point.accuracy, direction: point.direction, heading: point.heading, status: 'por-validar', createdAt: new Date().toISOString() };
    return simulate(engine, ref);
  }, [engine, name, pk, point, done]);

  const warnings = [
    point.accuracy > 25 && `A precisão do GPS é fraca (± ${Math.round(point.accuracy)} m). Espere por um sinal melhor, se puder.`,
    (point.speed ?? 0) > 8.3 && 'Está em andamento: o PK fica associado ao sítio onde abriu esta janela. Confirme parado, em local seguro.',
    effect?.diff != null && Math.abs(effect.diff) > 500 && `São ${km(Math.abs(effect.diff))} de diferença. Confirme a estrada e o PK.`,
  ].filter(Boolean) as string[];
  const missing = !name ? 'Indique a estrada.' : pk === null ? (pkText.trim() ? 'PK inválido. Exemplo: 10+450' : 'Escreva o PK do marco.') : !user.trim() ? 'Indique o seu nome.' : '';

  async function save() {
    if (missing || pk === null) return;
    setBusy(true);
    setError(null);
    try {
      setUserName(user.trim());
      const rec = await calibrate('confirmacao', () =>
        createReference({
          road: name, pk, lon: point.lonLat[0], lat: point.lonLat[1], accuracy: point.accuracy, direction: point.direction, heading: point.heading,
          coordSource: 'gps', observedIn: readIn, user: user.trim(), notes: '', observedAt: point.at,
        }),
      );
      if (rec) setDone(rec);
      else setError('O PK ficou guardado, mas os PK não foram recalculados. Volte a abrir a aplicação.');
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  async function undo() {
    if (!done) return;
    setBusy(true);
    try {
      await calibrate('reversao', async () => {
        await setReferenceStatus(done.refId, 'rejeitada', 'Desfeito logo após confirmar');
        return done.refId;
      }, 'Desfeito logo após confirmar');
      setUndone(true);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className="absolute inset-x-2 bottom-2 z-40 mx-auto flex max-h-[calc(100%-1rem)] max-w-md flex-col rounded-lg border border-cyan-600 bg-slate-900 text-sm text-slate-100 shadow-2xl" role="dialog" aria-label="Confirmar PK no local">
      <div className="flex items-center border-b border-slate-700 px-3 py-2">
        <h2 className="font-semibold">Confirmar PK no local</h2>
        <button className="ml-auto px-2 text-xl leading-none text-slate-400 hover:text-white" aria-label="Fechar" onClick={close}>
          ×
        </button>
      </div>

      {done ? (
        <div className="space-y-2 px-3 py-3">
          <p className={undone ? 'text-slate-200' : 'text-green-300'}>
            <b>
              {done.road} PK {formatPk(done.pkConfirmed)}
            </b>{' '}
            {undone ? 'desfeito. Os PK voltaram ao que eram.' : done.result === 'aplicada' ? 'confirmado.' : `${OUTCOME_LABEL[done.result]}.`}
          </p>
          {!undone && <EffectText e={done} />}
          {error && <p className="text-red-300">{error}</p>}
          <div className="flex gap-2 pt-1">
            <button className="rounded bg-cyan-700 px-4 py-2 font-semibold text-white hover:bg-cyan-600" onClick={close}>
              Fechar
            </button>
            {!undone && (
              <button className="rounded border border-slate-600 px-4 py-2 hover:bg-slate-800 disabled:opacity-50" disabled={busy} onClick={() => void undo()}>
                Desfazer
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="min-h-0 space-y-3 overflow-y-auto px-3 py-3">
            <div className="grid grid-cols-[1fr_1.4fr] gap-2">
              <label className="block text-slate-300">
                Estrada
                <input value={road} onChange={(e) => setRoad(e.target.value)} placeholder="A25" autoCapitalize="characters" className={input} />
              </label>
              <label className="block text-slate-300">
                PK que está no marco
                <input value={pkText} onChange={(e) => setPkText(e.target.value)} placeholder="10+450" className={`${input} font-mono text-base`} autoFocus />
              </label>
            </div>
            {point.options.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-400">Estradas aqui:</span>
                {point.options.map((o) => (
                  <button key={o} className={`rounded border px-3 py-1.5 ${o === name ? 'border-cyan-500 bg-cyan-800' : 'border-slate-600 hover:bg-slate-800'}`} onClick={() => setRoad(o)}>
                    {o}
                  </button>
                ))}
              </div>
            )}
            {here?.pk && (
              <p className="text-slate-300">
                A aplicação mostra <b className="font-mono">{formatPk(here.pk.pk)}</b> ({STATE_LABEL[here.state!].replace('PK ', '').toLowerCase()}).{' '}
                <button className="py-1 text-cyan-300 underline" onClick={() => setPkText(formatPk(here.pk!.pk))}>
                  O marco diz o mesmo
                </button>
              </p>
            )}
            {name && engine && !here?.pk && <p className="text-slate-400">Ainda não há PK da {name} neste local.</p>}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-slate-400">Lido em</span>
              {(
                [
                  ['marco', 'Marco na estrada'],
                  ['IPKm', 'App IPKm'],
                ] as const
              ).map(([v, t]) => (
                <label key={v} className="flex items-center gap-1.5 py-1">
                  <input type="radio" name="read-in" className="accent-cyan-500" checked={readIn === v} onChange={() => setReadIn(v)} />
                  {t}
                </label>
              ))}
            </div>
            {askName && (
              <label className="block text-slate-300">
                O seu nome
                <input value={user} onChange={(e) => setUser(e.target.value)} className={input} />
              </label>
            )}

            <div className="flex flex-wrap items-center gap-2 text-slate-400">
              <span>
                Posição das {new Date(point.at).toLocaleTimeString('pt-PT')}, ± {Math.round(point.accuracy)} m
                {point.direction ? `, PK ${point.direction}` : ''}
              </span>
              <button className="rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-800" onClick={() => !recapture() && setError('Não há posição GPS recente.')}>
                Atualizar posição
              </button>
            </div>

            {warnings.map((w) => (
              <p key={w} className="text-amber-300">
                {w}
              </p>
            ))}
            {effect && (
              <div className="rounded border border-slate-700 p-2 text-slate-200">
                <EffectText e={effect} />
              </div>
            )}
            {error && <p className="text-red-300">{error}</p>}
          </div>
          <div className="flex items-center gap-2 border-t border-slate-700 px-3 py-2">
            <button
              className="py-2 text-cyan-300 underline"
              onClick={() => {
                useRefUi.getState().openRegister({ road: name });
                useRefUi.getState().setPoint(point.lonLat, 'gps', point.accuracy, point.heading);
                close();
              }}
            >
              Mais opções
            </button>
            <button className="ml-auto rounded bg-cyan-600 px-4 py-2 font-semibold text-white hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-400" disabled={!!missing || busy} onClick={() => void save()}>
              {busy ? 'A guardar…' : missing || 'Confirmar PK'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
