import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import {
  calibrateReferences,
  formatDms,
  formatPk,
  lonLatToPtTm06,
  normalizeRoadRef,
  parseCoordinateQuery,
  parsePkValue,
  type KmDirection,
  type RefIssue,
} from '@roadmeasure/geo';
import { useMapStore } from '../../store/mapStore';
import { useGpsStore } from '../gps/gpsStore';
import { usePkStore } from './pkStore';
import { useRefUi } from './refUiStore';
import { createReference } from './refsDb';
import { setUserName, userName } from './identity';
import { COORD_SOURCE_LABEL, OBSERVED_IN_LABEL, toObserved, validateInput, type PkObservedIn, type PkReference } from './refsModel';

const input = 'mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100';

/**
 * Registo de um PK observado (ex.: lido na app IPKm) associado à posição do utilizador.
 * Fluxo: formulário → resumo com verificações automáticas → guardar.
 */
export default function RegisterRefDialog() {
  const ui = useRefUi();
  const map = useMapStore((s) => s.map);
  const gps = useGpsStore();
  const engine = usePkStore((s) => s.engine);
  const refs = usePkStore((s) => s.refs);
  const calibrate = usePkStore((s) => s.calibrate);

  const [pkText, setPkText] = useState('');
  const [direction, setDirection] = useState<KmDirection | ''>('');
  const [observedIn, setObservedIn] = useState<PkObservedIn>('IPKm');
  const [user, setUser] = useState(userName());
  const [notes, setNotes] = useState('');
  const [accText, setAccText] = useState('');
  const [coordText, setCoordText] = useState('');
  const [step, setStep] = useState<'form' | 'summary'>('form');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<PkReference | null>(null);
  const [observedAt, setObservedAt] = useState(() => new Date().toISOString());
  const marker = useRef<maplibregl.Marker | null>(null);
  const autoGps = useRef(false);

  // ao abrir sem posição: ligar o GPS e usar a 1.ª posição disponível
  useEffect(() => {
    if (!ui.open) return;
    setStep('form');
    setSaved(null);
    setError(null);
    setObservedAt(new Date().toISOString());
    autoGps.current = !ui.point;
    if (!ui.point && gps.status === 'off') gps.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.open, ui.nonce]);

  useEffect(() => {
    if (!ui.open || !autoGps.current || !gps.fix) return;
    if (Date.now() - gps.fix.timestamp > 30000) return;
    useRefUi.getState().setPoint(gps.fix.lonLat, 'gps', gps.fix.accuracy, (gps.fix.speed ?? 0) > 1 ? gps.fix.heading : null);
    autoGps.current = false;
  }, [ui.open, gps.fix]);

  useEffect(() => {
    // precisão desconhecida (coordenadas manuais / escolhidas no mapa) → campo vazio
    setAccText(ui.accuracy === null ? '' : String(Math.round(ui.accuracy * 10) / 10).replace('.', ','));
  }, [ui.accuracy, ui.point]);

  // estrada mais próxima da posição (se ainda não indicada)
  useEffect(() => {
    if (!ui.point || !engine || ui.road) return;
    const hit = engine.rrn.index.nearest(ui.point, 60);
    if (hit?.line.props.ref) useRefUi.getState().setRoad(hit.line.props.ref);
  }, [ui.point, engine, ui.road]);

  // marcador arrastável para ajustar a posição
  useEffect(() => {
    if (!map || !ui.open || !ui.point) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      // a rotação fica num elemento interior: a propriedade CSS `rotate` aplica-se antes do
      // `transform` com que o MapLibre posiciona o marcador e rodaria também a translação
      const el = document.createElement('div');
      el.className = 'cursor-move p-1';
      el.title = 'Arraste para ajustar a posição';
      const diamond = document.createElement('div');
      diamond.className = 'h-4 w-4 rotate-45 border-2 border-white bg-cyan-500 shadow-lg';
      el.appendChild(diamond);
      marker.current = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(ui.point).addTo(map);
      marker.current.on('dragend', () => {
        const ll = marker.current!.getLngLat();
        useRefUi.getState().setPoint([ll.lng, ll.lat], 'mapa', useRefUi.getState().accuracy);
      });
    } else marker.current.setLngLat(ui.point);
  }, [map, ui.open, ui.point]);
  useEffect(() => () => void marker.current?.remove(), []);

  const road = normalizeRoadRef(ui.road) ?? ui.road.trim().toUpperCase();
  const pk = parsePkValue(pkText, 'km');
  const accuracy = accText.trim() ? Number(accText.replace(',', '.')) : null;

  const candidate: PkReference | null = useMemo(() => {
    if (!ui.point || pk === null) return null;
    const now = new Date().toISOString();
    return {
      id: '__novo__',
      road,
      pk,
      lon: ui.point[0],
      lat: ui.point[1],
      accuracy,
      direction: direction || null,
      heading: ui.heading,
      coordSource: ui.coordSource,
      observedIn,
      user: user.trim(),
      notes: notes.trim(),
      status: 'por-validar',
      observedAt,
      createdAt: now,
      updatedAt: now,
      rev: 1,
      deviceId: '',
      conflict: null,
    };
  }, [ui.point, ui.coordSource, ui.heading, pk, road, accuracy, direction, observedIn, user, notes, observedAt]);

  // verificações automáticas: o candidato no contexto das referências existentes
  const checks: { issues: RefIssue[]; offset: number | null; pkHere: string | null } = useMemo(() => {
    if (!candidate || !engine || step !== 'summary') return { issues: [], offset: null, pkHere: null };
    const all = [...refs.filter((r) => r.road === candidate.road), candidate].map(toObserved);
    const res = calibrateReferences(engine.rrn.roadLines, all);
    const id = candidate.id;
    const issues = res.issues.filter((i) => i.refId === id || i.otherId === id);
    const here = engine.identify([candidate.lon, candidate.lat], 60);
    return {
      issues,
      offset: res.projections.get(id)?.offset ?? null,
      pkHere: here.pk && here.pk.road === candidate.road ? formatPk(here.pk.pk) : null,
    };
  }, [candidate, engine, refs, step]);

  const saving = useRef(false); // toque duplo: uma só referência
  if (!ui.open) return null;

  const formErrors = candidate ? validateInput({ ...candidate, user }) : ['Indique o PK e a posição.'];
  if (!ui.point) formErrors.push('Falta a posição: aguarde o GPS, ajuste no mapa ou introduza coordenadas.');

  const applyCoordText = () => {
    const p = parseCoordinateQuery(coordText);
    if (!p) return setError('Coordenadas não reconhecidas (ex.: 40.2167, -8.4368 · 40°13\'0"N 8°26\'12"W · PT-TM06 -25900 61070).');
    setError(null);
    useRefUi.getState().setPoint(p.lonLat, 'manual', accuracy);
    map?.flyTo({ center: p.lonLat, zoom: Math.max(map.getZoom(), 17) });
  };

  const save = async () => {
    if (!candidate || saving.current) return;
    saving.current = true;
    try {
      setUserName(user);
      const { id: _id, createdAt: _c, updatedAt: _u, rev: _r, deviceId: _d, conflict: _x, status: _s, ...rest } = candidate;
      let ref: PkReference | null = null;
      await calibrate('confirmacao', async () => (ref = await createReference(rest)));
      setSaved(ref);
      setPkText('');
      setNotes('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      saving.current = false;
    }
  };

  const errs = checks.issues.filter((i) => i.severity === 'erro');
  const warns = checks.issues.filter((i) => i.severity === 'aviso');

  return (
    <div className="absolute bottom-3 right-3 z-30 flex max-h-[calc(100%-1.5rem)] w-96 max-w-[calc(100%-1.5rem)] flex-col rounded border border-cyan-600 bg-slate-900/97 text-xs shadow-2xl" role="dialog" aria-label="Registar referência PK">
      <div className="flex items-center border-b border-slate-700 px-3 py-2">
        <h2 className="text-sm font-semibold text-cyan-200">Registar referência PK</h2>
        <button className="ml-auto text-lg leading-none text-slate-400 hover:text-white" aria-label="Fechar" onClick={ui.close}>
          ×
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2">
        {saved ? (
          <div className="space-y-2">
            <p className="text-sm text-green-300">
              Referência guardada: <b>{saved.road} PK {formatPk(saved.pk)}</b> (por validar).
            </p>
            <p className="text-slate-400">Fica disponível em todos os projetos. Com pelo menos 2 referências válidas na mesma estrada, os PK intermédios são calculados.</p>
            <div className="flex gap-2">
              <button className="rounded bg-cyan-700 px-2 py-1 text-white hover:bg-cyan-600" onClick={() => useRefUi.getState().openRegister()}>
                Registar outra
              </button>
              <button className="rounded px-2 py-1 text-slate-300 hover:bg-slate-700" onClick={ui.close}>
                Fechar
              </button>
            </div>
          </div>
        ) : step === 'form' ? (
          <>
            <p className="text-slate-400">Consulte o PK na app IPKm (ou num marco) no local onde está e registe-o aqui. O valor é guardado como <b>PK observado</b>.</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-slate-400">
                Estrada *
                <input value={ui.road} onChange={(e) => ui.setRoad(e.target.value)} placeholder="A25" className={input} />
              </label>
              <label className="block text-slate-400">
                PK observado *
                <input value={pkText} onChange={(e) => setPkText(e.target.value)} placeholder="12+450" inputMode="decimal" className={`${input} font-mono`} autoFocus />
              </label>
            </div>

            <fieldset className="rounded border border-slate-700 p-2">
              <legend className="px-1 text-slate-400">Posição *</legend>
              {ui.point ? (
                <div className="font-mono text-slate-100">
                  {ui.point[1].toFixed(7)}, {ui.point[0].toFixed(7)}
                  <span className="ml-2 font-sans text-slate-400">({COORD_SOURCE_LABEL[ui.coordSource]})</span>
                </div>
              ) : (
                <p className="text-amber-300">{gps.status === 'denied' ? 'GPS negado — ajuste no mapa ou introduza coordenadas.' : 'A aguardar posição GPS…'}</p>
              )}
              {ui.picking && <p className="mt-1 text-cyan-300">Clique no mapa no local exato da referência.</p>}
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <button
                  className="rounded bg-blue-700 px-2 py-1 text-white hover:bg-blue-600 disabled:opacity-40"
                  disabled={!gps.fix}
                  onClick={() => gps.fix && ui.setPoint(gps.fix.lonLat, 'gps', gps.fix.accuracy, (gps.fix.speed ?? 0) > 1 ? gps.fix.heading : null)}
                >
                  Usar GPS{gps.fix ? ` (± ${Math.round(gps.fix.accuracy)} m)` : ''}
                </button>
                <button className={`rounded px-2 py-1 ${ui.picking ? 'bg-cyan-600 text-white' : 'bg-slate-700 text-slate-100 hover:bg-slate-600'}`} onClick={() => ui.setPicking(!ui.picking)}>
                  {ui.picking ? 'A escolher no mapa…' : 'Escolher no mapa'}
                </button>
              </div>
              {ui.point && <p className="mt-1 text-slate-500">Pode arrastar o marcador ◆ no mapa para ajustar.</p>}
              <div className="mt-1.5 flex gap-1.5">
                <input value={coordText} onChange={(e) => setCoordText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && applyCoordText()} placeholder="Coordenadas manuais (WGS84, DMS ou PT-TM06)" className={input} />
                <button className="shrink-0 rounded bg-slate-700 px-2 text-slate-100 hover:bg-slate-600" onClick={applyCoordText}>
                  Usar
                </button>
              </div>
            </fieldset>

            <div className="grid grid-cols-2 gap-2">
              <label className="block text-slate-400">
                Sentido da quilometragem
                <select value={direction} onChange={(e) => setDirection(e.target.value as KmDirection | '')} className={input}>
                  <option value="">Não indicado</option>
                  <option value="crescente">Crescente</option>
                  <option value="decrescente">Decrescente</option>
                </select>
              </label>
              <label className="block text-slate-400">
                Precisão GPS (m)
                <input value={accText} onChange={(e) => setAccText(e.target.value)} inputMode="decimal" placeholder="—" className={`${input} font-mono`} />
              </label>
              <label className="block text-slate-400">
                PK lido em
                <select value={observedIn} onChange={(e) => setObservedIn(e.target.value as PkObservedIn)} className={input}>
                  {Object.entries(OBSERVED_IN_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-slate-400">
                Utilizador responsável *
                <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="Nome" className={input} />
              </label>
            </div>
            <label className="block text-slate-400">
              Observações
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={input} />
            </label>
            <p className="text-slate-500">Data e hora: {new Date(observedAt).toLocaleString('pt-PT')} (automática)</p>
          </>
        ) : (
          candidate && (
            <div className="space-y-2">
              <h3 className="font-semibold text-slate-200">Resumo — confirme antes de guardar</h3>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                <dt className="text-slate-400">Estrada</dt>
                <dd className="text-white">{candidate.road}</dd>
                <dt className="text-slate-400">PK observado</dt>
                <dd className="font-mono text-base text-white">{formatPk(candidate.pk)}</dd>
                <dt className="text-slate-400">WGS84</dt>
                <dd className="font-mono text-slate-100">
                  {candidate.lat.toFixed(7)}, {candidate.lon.toFixed(7)}
                </dd>
                <dt className="text-slate-400">DMS</dt>
                <dd className="font-mono text-slate-100">{formatDms([candidate.lon, candidate.lat])}</dd>
                <dt className="text-slate-400">PT-TM06</dt>
                <dd className="font-mono text-slate-100">{lonLatToPtTm06([candidate.lon, candidate.lat]).map((v) => v.toFixed(2)).join('  ')}</dd>
                <dt className="text-slate-400">Origem da posição</dt>
                <dd className="text-slate-100">{COORD_SOURCE_LABEL[candidate.coordSource]}</dd>
                <dt className="text-slate-400">Precisão</dt>
                <dd className="text-slate-100">{candidate.accuracy !== null ? `± ${candidate.accuracy} m` : '—'}</dd>
                <dt className="text-slate-400">Sentido</dt>
                <dd className="text-slate-100">{candidate.direction ?? 'Não indicado'}</dd>
                <dt className="text-slate-400">PK lido em</dt>
                <dd className="text-slate-100">{OBSERVED_IN_LABEL[candidate.observedIn]}</dd>
                <dt className="text-slate-400">Utilizador</dt>
                <dd className="text-slate-100">{candidate.user}</dd>
                <dt className="text-slate-400">Data/hora</dt>
                <dd className="text-slate-100">{new Date(candidate.observedAt).toLocaleString('pt-PT')}</dd>
                {candidate.notes && (
                  <>
                    <dt className="text-slate-400">Observações</dt>
                    <dd className="text-slate-100">{candidate.notes}</dd>
                  </>
                )}
              </dl>
              <div className="rounded border border-slate-700 p-2">
                <h4 className="mb-1 font-semibold text-slate-300">Verificações automáticas</h4>
                {checks.offset !== null && <p className="text-slate-300">Distância ao eixo da {candidate.road}: {checks.offset.toFixed(1)} m</p>}
                {checks.pkHere && <p className="text-slate-300">PK já calculado neste ponto: {checks.pkHere}</p>}
                {checks.issues.length === 0 ? (
                  <p className="text-green-300">Sem problemas detetados.</p>
                ) : (
                  <ul className="mt-1 space-y-1">
                    {[...errs, ...warns].map((i, k) => (
                      <li key={k} className={i.severity === 'erro' ? 'text-red-300' : 'text-amber-300'}>
                        {i.severity === 'erro' ? '✖' : '⚠'} {i.refId === candidate.id ? i.message : `Afeta outra referência: ${i.message}`}
                      </li>
                    ))}
                  </ul>
                )}
                {errs.length > 0 && <p className="mt-1 text-slate-400">Pode guardar na mesma (fica por validar e não entra no cálculo enquanto o problema existir) ou voltar e corrigir.</p>}
              </div>
            </div>
          )
        )}
        {error && <p className="text-red-300">{error}</p>}
      </div>

      {!saved && (
        <div className="flex items-center gap-2 border-t border-slate-700 px-3 py-2">
          {step === 'form' ? (
            <>
              <span className="text-amber-300">{formErrors[0] ?? ''}</span>
              <button className="ml-auto rounded bg-cyan-700 px-3 py-1 font-semibold text-white hover:bg-cyan-600 disabled:opacity-40" disabled={formErrors.length > 0} onClick={() => setStep('summary')}>
                Rever
              </button>
            </>
          ) : (
            <>
              <button className="rounded px-2 py-1 text-slate-300 hover:bg-slate-700" onClick={() => setStep('form')}>
                ← Corrigir
              </button>
              <button className="ml-auto rounded bg-cyan-600 px-3 py-1 font-semibold text-white hover:bg-cyan-500" onClick={() => void save()}>
                Confirmar e guardar
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
