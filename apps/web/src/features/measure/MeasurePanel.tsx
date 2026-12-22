import { useEffect, useMemo, useRef, useState } from 'react';
import { bboxOfLines, formatLength, formatPk, isOrthoKind, normalizeRoadRef, parsePkValue } from '@roadmeasure/geo';
import { useMapStore } from '../../store/mapStore';
import { formatValue } from '../../map/measureLayer';
import { usePkStore } from '../pk/pkStore';
import { QualityBadge } from '../pk/PkInfo';
import { LOCAL_PROJECT_ID, isOrthoMeta, isRouteMeta, measureDb, quantities, type Measurement } from './db';
import RolePicker from './RolePicker';
import { ROLE_LABEL, canHaveRole, hasEixo, hasGuias, roleOf, withRole } from './lineRole';
import { useMeasureStore } from './measureStore';
import { useTrackStore } from '../track/trackStore';
import { BackupTools, DeletedList, HistoryList } from './MeasureExtras';
import { downloadGeoJSON } from './exportGeoJSON';
import ReportPanel from '../report/ReportPanel';
import ProgressivePanel from '../progressive/ProgressivePanel';
import { linksByMeasurement } from '../producao/docRepo';
import { POSITION_LABEL, fmt as fmtArea, fmtFactor, lineArea, lineName, qtyText } from '../producao/model';
import { usePaintFlow } from '../producao/paintFlow';
import { useProdUi } from '../producao/prodUi';
import { askOutdated, outdated } from '../producao/sheetFollow';
import { useLive } from '../producao/useLive';
import { useSyncStore } from '../sync/syncStore';

type PaintLinks = ReturnType<typeof linksByMeasurement>;

const KIND_LABEL = { linha: 'Linha', area: 'Área', pontos: 'Pontos', distancia: 'Distância (2 pontos)', percurso: 'Percurso GPS', rotunda: 'Rotunda (ortofoto)', 'meia-rotunda': 'Meia rotunda (ortofoto)' } as const;
const ORIGIN_LABEL = { desenho: 'desenhada no mapa', gps: 'pontos GPS', pk: 'entre PK (eixo)', estrada: 'pela estrada (eixo da RRN)' } as const;

export function zoomTo(m: Measurement) {
  const map = useMapStore.getState().map;
  if (!map || !m.coords.length) return;
  const b = bboxOfLines([{ type: 'LineString', coordinates: m.coords }]);
  if (!b) return;
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 80, maxZoom: 19, duration: 800 });
}

/**
 * Medições avulsas (as do "Projeto local", fora de qualquer projeto): apagam-se todas com um só toque.
 * A eliminação é lógica, como uma a uma: ficam em "Apagadas" e o "Desfazer" repõe-nas todas.
 */
function LooseMeasurements({ count, busy }: { count: number; busy: boolean }) {
  const activeProject = useSyncStore((s) => s.activeProject);
  const [undo, setUndo] = useState<string[] | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setUndo(null);
    setError(null);
  }, [activeProject]);
  if (activeProject !== LOCAL_PROJECT_ID) return null;
  const run = async (fn: () => Promise<void>) => {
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
  return (
    <>
      {count > 0 && (
        <div className="mb-2 flex items-center gap-2 rounded border border-slate-700 bg-slate-900/60 px-2 py-1.5">
          <span className="min-w-0 text-[11px] leading-snug text-slate-400">Medições avulsas: não pertencem a nenhum projeto.</span>
          <button
            className="ml-auto shrink-0 rounded border border-red-900 px-2.5 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-950 disabled:opacity-50 pointer-coarse:py-2"
            disabled={busy || working}
            title={busy ? 'Acabe ou cancele primeiro a medição em curso.' : 'Apaga todas as medições avulsas. Ficam em "Apagadas" e pode desfazer.'}
            onClick={() => void run(async () => setUndo(await useMeasureStore.getState().removeAll()))}
          >
            Apagar todas ({count})
          </button>
        </div>
      )}
      {undo && undo.length > 0 && (
        <div role="status" className="mb-2 flex items-center gap-2 rounded border border-amber-600/60 bg-amber-950/30 px-2 py-1.5 text-xs text-amber-100">
          <span className="min-w-0">{undo.length === 1 ? '1 medição apagada.' : `${undo.length} medições apagadas.`} Ficam em "Apagadas".</span>
          <button className="ml-auto shrink-0 rounded px-2 py-1 font-semibold text-sky-300 hover:underline disabled:opacity-50 pointer-coarse:py-2" disabled={working} onClick={() => void run(async () => {
            await useMeasureStore.getState().restoreMany(undo);
            setUndo(null);
          })}>
            Desfazer
          </button>
        </div>
      )}
      {error && <p className="mb-2 text-xs text-red-300">{error}</p>}
    </>
  );
}

/** Lista de medições, totais, detalhe editável e medição entre PK. */
export default function MeasurePanel() {
  const { list, selectedId, select, update, remove, editGeometry, draft } = useMeasureStore();
  const selected = list.find((m) => m.id === selectedId) ?? null;
  const paint = useLive(async () => linksByMeasurement(await measureDb.prodDocs.toArray()), []);

  const totals = useMemo(() => {
    const t = { m: 0, 'm²': 0, un: 0 };
    for (const m of list) {
      const q = quantities(m);
      t[q.main.unit] += q.main.value;
      if (q.extra) t[q.extra.unit] += q.extra.value;
    }
    return t;
  }, [list]);

  return (
    <section className="space-y-4">
      <PkMeasureForm />
      <ReportPanel />
      <ProgressivePanel />
      <div>
        <LooseMeasurements count={list.length} busy={!!draft} />
        <div className="mb-2 flex items-center">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Medições ({list.length})</h3>
          {list.length > 0 && (
            <button className="ml-auto text-xs text-sky-300 hover:underline" onClick={() => downloadGeoJSON(list, 'medicoes')}>
              Exportar GeoJSON
            </button>
          )}
        </div>
        {list.length === 0 ? (
          <p className="text-xs text-slate-400">Ainda não há medições. Use os botões Linha / Área / Pontos / Distância ou Percurso GPS no canto do mapa.</p>
        ) : (
          <>
            <p className="mb-2 text-[11px] text-slate-400">
              Total: {formatValue(totals.m, 'm')} · {formatValue(totals['m²'], 'm²')} · {totals.un} un
            </p>
            <ul className="space-y-1">
              {list.map((m) => {
                const q = quantities(m);
                return (
                  <li key={m.id}>
                    <button
                      onClick={() => {
                        select(m.id === selectedId ? null : m.id);
                        if (m.id !== selectedId) zoomTo(m);
                      }}
                      className={`w-full rounded border px-2 py-1.5 text-left ${m.id === selectedId ? 'border-cyan-500 bg-cyan-950/40' : 'border-slate-700 hover:bg-slate-800'}`}
                    >
                      <span className="flex items-baseline gap-2">
                        <span className="truncate text-sm text-slate-100">{m.name}</span>
                        <span className="ml-auto shrink-0 font-mono text-xs text-slate-200">{formatValue(q.main.value, q.main.unit)}</span>
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        {KIND_LABEL[m.kind]}{roleOf(m) && ` · ${ROLE_LABEL[roleOf(m)!]}`}
                        {m.road && m.pkStart !== null && m.pkEnd !== null ? ` · ${m.road} ${formatPk(m.pkStart)}–${formatPk(m.pkEnd)}` : ''}
                        {q.extra ? ` · ${formatValue(q.extra.value, q.extra.unit)}` : ''}
                      </span>
                      {paint?.get(m.id)?.map(({ line }) => (
                        <span key={line.id} className="block text-[11px] text-amber-200">
                          {lineName(line)}{line.position && ` · ${POSITION_LABEL[line.position]}`} · {line.factor === null ? 'fator pendente' : `${fmtArea(lineArea(line))} m²`}
                        </span>
                      ))}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      {selected && <MeasureDetail m={selected} paint={paint?.get(selected.id) ?? []} busy={!!draft} onEdit={() => editGeometry(selected.id)} onUpdate={(p) => update(selected.id, p)} onRemove={() => remove(selected.id)} />}

      <DeletedList />
      <BackupTools />
    </section>
  );
}

function MeasureDetail({ m, paint, busy, onEdit, onUpdate, onRemove }: { m: Measurement; paint: NonNullable<ReturnType<PaintLinks['get']>>; busy: boolean; onEdit(): void; onUpdate(p: Partial<Measurement>): Promise<void>; onRemove(): Promise<void> }) {
  const [name, setName] = useState(m.name);
  const [width, setWidth] = useState(m.width === null ? '' : String(m.width).replace('.', ','));
  const [mult, setMult] = useState(String(m.multiplier));
  const [notes, setNotes] = useState(m.notes);
  useEffect(() => {
    setName(m.name);
    setWidth(m.width === null ? '' : String(m.width).replace('.', ','));
    setMult(String(m.multiplier));
    setNotes(m.notes);
  }, [m.id, m.name, m.width, m.multiplier, m.notes]);

  const roadTrack = useLive(async () => (m.trackId && (await measureDb.tracks.get(m.trackId))?.road ? m.trackId : null), [m.trackId]);
  const stale = useLive(async () => (await outdated(m)).length > 0, [m]);
  const q = quantities(m);
  const g = q.geo;
  const reviewBusy = useTrackStore((s) => !!s.session || s.reviewing);
  const diff = m.kind === 'area' ? g.planarArea - g.area : g.planarLength - g.length;
  const base = m.kind === 'area' ? g.area : g.length;
  const widthNum = width.trim() === '' ? null : Number(width.replace(',', '.'));
  const multNum = Number(mult);
  const widthErr = widthNum !== null && !(widthNum > 0 && widthNum < 100);
  const multErr = !(Number.isInteger(multNum) && multNum >= 1 && multNum <= 10000);

  const save = () => {
    if (widthErr || multErr || !name.trim()) return;
    void onUpdate({ name: name.trim(), width: m.kind === 'linha' ? widthNum : null, multiplier: multNum, notes });
  };
  const dirty = name !== m.name || (m.kind === 'linha' && widthNum !== m.width) || multNum !== m.multiplier || notes !== m.notes;

  return (
    <div className="space-y-2 rounded border border-cyan-700/60 p-2 text-xs">
      <label className="block text-slate-400">
        Nome
        <input value={name} onChange={(e) => setName(e.target.value)} className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100" />
      </label>
      {roadTrack && !paint.length && (
        <button className="w-full rounded bg-amber-700 px-2 py-2 font-semibold text-white hover:bg-amber-600 disabled:opacity-40" disabled={busy} onClick={() => usePaintFlow.getState().go({ at: 'estrada-resumo', trackId: roadTrack, measurementId: m.id })}>
          Calcular as guias e o eixo deste percurso
        </button>
      )}
      {canHaveRole(m.kind) && <RolePicker value={roleOf(m)} disabled={busy} onChange={(r) => void onUpdate({ route: withRole(m.route, r) })} />}
      <div className="space-y-1 rounded border border-amber-800/70 bg-amber-950/30 p-2">
        {paint.map(({ line }) => (
          <p key={line.id} className="text-amber-100">
            <b>{lineName(line)}</b>{line.position && ` · ${POSITION_LABEL[line.position]}`}
            <span className="block text-slate-300">
              {qtyText(line)} × {fmtFactor(line.factor)} = {line.factor === null ? 'fator pendente' : `${fmtArea(lineArea(line))} m²`}
            </span>
          </p>
        ))}
        {stale && (
          <p className="text-amber-200">
            A folha tem outra quantidade. <button className="py-1 underline" onClick={() => void askOutdated(m)}>Acertar pela do mapa</button>
          </p>
        )}
        {roleOf(m) && paint.some(({ line }) => line.position && !(line.position === 'guias' ? hasGuias : hasEixo)(roleOf(m))) && (
          <p className="text-amber-200">A folha tem outra posição (eixo ou guias), com o seu tipo de linha. Se for engano, corrija em Pinturas.</p>
        )}
        {!paint.length && <p className="text-amber-200">Só está no mapa: ainda não entrou na folha de medições.</p>}
        <div className="flex flex-wrap gap-2">
          <button className="rounded bg-amber-700 px-2 py-1.5 font-semibold text-white hover:bg-amber-600 disabled:opacity-40" disabled={busy} onClick={() => usePaintFlow.getState().open(q.main.unit === 'm' ? 'linhas' : q.main.unit === 'un' ? 'setas' : 'transversais', { measurementId: m.id })}>
            {paint.length ? 'Juntar outra marcação' : 'Dar uma marcação de pintura'}
          </button>
          {paint.length > 0 && (
            <button className="rounded border border-slate-600 px-2 py-1.5 text-slate-200 hover:bg-slate-700" onClick={() => useProdUi.getState().show('medicoes')}>
              Ver em Pinturas
            </button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {m.kind === 'linha' && (m.width !== null || !paint.length) && (
          <label className="block text-slate-400" title="Largura da marca pintada: a área é comprimento × largura">
            Largura da marca (m)
            <input value={width} onChange={(e) => setWidth(e.target.value)} placeholder="ex.: 0,15" inputMode="decimal" className={`mt-0.5 w-full rounded border bg-slate-800 px-2 py-1 font-mono text-slate-100 ${widthErr ? 'border-red-500' : 'border-slate-600'}`} />
          </label>
        )}
        <label className="block text-slate-400" title="Número de elementos iguais (ex.: 2 linhas paralelas)">
          Multiplicador
          <input value={mult} onChange={(e) => setMult(e.target.value)} inputMode="numeric" className={`mt-0.5 w-full rounded border bg-slate-800 px-2 py-1 font-mono text-slate-100 ${multErr ? 'border-red-500' : 'border-slate-600'}`} />
        </label>
      </div>
      <label className="block text-slate-400">
        Observações
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100" />
      </label>
      {dirty && (
        <button onClick={save} disabled={widthErr || multErr || !name.trim()} className="rounded bg-cyan-700 px-2 py-1 text-white hover:bg-cyan-600 disabled:opacity-40">
          Guardar alterações
        </button>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 border-t border-slate-700 pt-2">
        <dt className="text-slate-400">Quantidade</dt>
        <dd className="font-mono text-slate-100">
          {formatValue(q.main.value, q.main.unit)} <span className="text-slate-500">({q.main.formula})</span>
        </dd>
        {q.extra && (
          <>
            <dt className="text-slate-400" title="Comprimento × largura. A área das folhas de medição usa sempre o fator do catálogo.">Área pela largura</dt>
            <dd className="font-mono text-slate-100">
              {formatValue(q.extra.value, q.extra.unit)} <span className="text-slate-500">({q.extra.formula})</span>
            </dd>
          </>
        )}
        {m.kind === 'percurso' && g.excludedLength > 0 && (
          <>
            <dt className="text-slate-400">Não contado</dt>
            <dd className="text-slate-300">{formatLength(g.excludedLength)} (pausas e lacunas de sinal)</dd>
          </>
        )}
        {m.kind === 'distancia' && (
          <>
            <dt className="text-slate-400">Tipo</dt>
            <dd className="text-slate-300">Linha reta geodésica entre 2 pontos (não é a distância ao longo da estrada)</dd>
          </>
        )}
        {m.kind === 'area' && (
          <>
            <dt className="text-slate-400">Perímetro</dt>
            <dd className="font-mono text-slate-100">{formatLength(g.length)}</dd>
          </>
        )}
        {isOrthoKind(m.kind) && (
          <>
            <dt className="text-slate-400">Tipo</dt>
            <dd className="text-amber-200">
              Estimativa por imagem aérea ({m.kind === 'rotunda' ? 'perímetro do círculo ajustado aos pontos' : 'comprimento do arco do 1.º ao último ponto'}), sem precisão topográfica.
            </dd>
            {isOrthoMeta(m.route) && (
              <>
                <dt className="text-slate-400">Imagem</dt>
                <dd className="text-slate-300">
                  {m.route.imagem.nome} ({m.route.imagem.ano}, {String(m.route.imagem.resolucaoM).replace('.', ',')} m) · zoom {m.route.zoom.toFixed(1).replace('.', ',')}
                </dd>
                <dt className="text-slate-400">Incerteza</dt>
                <dd className="text-slate-300">
                  ± {formatLength(m.route.incertezaM)} (estimada) · {Math.round(m.route.anguloGraus)}° {m.kind === 'rotunda' ? 'cobertos pelos pontos' : 'de arco'}
                </dd>
              </>
            )}
          </>
        )}
        {m.kind !== 'pontos' && !isOrthoKind(m.kind) && base > 0 && (
          <>
            <dt className="text-slate-400" title="Valor plano na projeção PT-TM06, só para comparação. O valor oficial da medição é o geodésico.">
              PT-TM06 (plano)
            </dt>
            <dd className="text-slate-300">
              {m.kind === 'area' ? formatValue(g.planarArea, 'm²') : formatLength(g.planarLength)} ({diff >= 0 ? '+' : ''}
              {((diff / base) * 100).toFixed(3)} %)
            </dd>
          </>
        )}
        <dt className="text-slate-400">Vértices</dt>
        <dd className="text-slate-100">{g.vertices}</dd>
        <dt className="text-slate-400">Origem</dt>
        <dd className="text-slate-100">
          {ORIGIN_LABEL[m.origin]}
          {m.gpsAccuracy !== null ? ` · GPS ± ${Math.round(m.gpsAccuracy)} m` : ''}
        </dd>
        {m.origin === 'estrada' && isRouteMeta(m.route) && (
          <>
            <dt className="text-slate-400">Cálculo</dt>
            <dd className="text-slate-300">
              {m.route.legado
                ? 'Medição antiga convertida (os detalhes do cálculo estão nas observações).'
                : `Caminho mais curto no eixo da RRN${m.route.estradas?.length ? ` (${m.route.estradas.join(' → ')})` : ''}${
                    m.route.encaixeInicio !== undefined ? ` · pontos a ${m.route.encaixeInicio} m e ${m.route.encaixeFim} m do eixo` : ''
                  }${m.route.calculadoEm ? ` · ${new Date(m.route.calculadoEm).toLocaleString('pt-PT')}` : ''}`}
            </dd>
          </>
        )}
        <dt className="text-slate-400">Registo</dt>
        <dd className="text-slate-300">
          {m.createdBy} · {new Date(m.createdAt).toLocaleString('pt-PT')} · revisão {m.rev}
          {m.updatedBy !== m.createdBy ? ` · alterada por ${m.updatedBy}` : ''}
        </dd>
        {m.origin === 'pk' && m.pkQuality && (
          <>
            <dt className="text-slate-400">PK</dt>
            <dd className="space-y-0.5 text-slate-100">
              <span>
                {m.road} {formatPk(m.pkStart!)} → {formatPk(m.pkEnd!)}
              </span>{' '}
              <QualityBadge quality={m.pkQuality} />
              <span className="block text-slate-400">Fonte: {m.pkSource}</span>
            </dd>
          </>
        )}
        {g.errors.length > 0 && (
          <>
            <dt className="text-red-300">Aviso</dt>
            <dd className="text-red-300">{g.errors.join(' ')}</dd>
          </>
        )}
      </dl>
      <HistoryList id={m.id} rev={m.rev} />
      <div className="flex flex-wrap gap-2 border-t border-slate-700 pt-2">
        <button className="rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-700" onClick={() => zoomTo(m)}>
          Ver no mapa
        </button>
        {m.kind === 'percurso' && m.trackId ? (
          <button
            className="rounded border border-orange-600 px-2 py-1 text-orange-200 hover:bg-orange-950 disabled:opacity-40"
            disabled={busy || reviewBusy}
            onClick={() => {
              zoomTo(m);
              void useTrackStore.getState().openReview(m.trackId!);
            }}
          >
            Rever pontos
          </button>
        ) : (
        <button
          className="rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          disabled={busy}
          onClick={() => {
            if (m.origin === 'pk' && !confirm('Ao editar a geometria, a medição deixa de estar ligada aos PK. Continuar?')) return;
            zoomTo(m);
            onEdit();
          }}
        >
          Editar geometria
        </button>
        )}
        <button className="rounded border border-slate-600 px-2 py-1 text-slate-200 hover:bg-slate-700" onClick={() => downloadGeoJSON([m], m.name)}>
          GeoJSON
        </button>
        <button className="ml-auto rounded px-2 py-1 text-red-300 hover:bg-red-950" onClick={() => confirm(`Apagar a medição "${m.name}"? Fica na lista de apagadas e pode ser reposta.`) && void onRemove()}>
          Apagar
        </button>
      </div>
    </div>
  );
}

/** Medição de um troço entre dois PK, ao longo do eixo calibrado (só com dados de PK). */
function PkMeasureForm() {
  const engine = usePkStore((s) => s.engine);
  const create = useMeasureStore((s) => s.create);
  const [open, setOpen] = useState(false);
  const [road, setRoad] = useState('');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const hasPk = !!engine && engine.routes.length > 0;

  const working = useRef(false); // toque duplo: uma só medição
  const submit = async () => {
    if (working.current) return;
    working.current = true;
    try {
      await measurePk();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      working.current = false;
    }
  };
  const measurePk = async () => {
    setMsg(null);
    const ref = normalizeRoadRef(road);
    const pa = parsePkValue(a, 'km');
    const pb = parsePkValue(b, 'km');
    if (!ref) return setMsg('Indique a estrada (ex.: A25).');
    if (pa === null || pb === null) return setMsg('PK inválido. Use, por exemplo, 12+350.');
    if (pa === pb) return setMsg('Os dois PK são iguais.');
    const s = engine!.slicePk(ref, pa, pb);
    if (!s) {
      const ranges = engine!.rangesFor(ref);
      return setMsg(ranges.length ? `PK fora dos dados disponíveis da ${ref}: ${ranges.join(', ')}.` : `Sem dados de PK para a ${ref}.`);
    }
    const m = await create({
      name: `${ref} ${formatPk(pa)}–${formatPk(pb)}`,
      kind: 'linha',
      coords: s.coords,
      origin: 'pk',
      width: null,
      multiplier: 1,
      notes: '',
      road: ref,
      pkStart: pa,
      pkEnd: pb,
      pkQuality: s.quality,
      pkSource: s.sourceName,
      gpsAccuracy: null,
    });
    zoomTo(m);
    setMsg(`Criada: ${formatLength(s.length)} ao longo do eixo (diferença de PK: ${formatLength(Math.abs(pb - pa))}).`);
  };

  return (
    <div className="rounded border border-slate-700 p-2">
      <button className="flex w-full items-center text-left text-xs font-semibold text-slate-200" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Medir entre PK
        <span className="ml-auto text-slate-500">{open ? '▴' : '▾'}</span>
      </button>
      {open &&
        (hasPk ? (
          <div className="mt-2 space-y-2 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <input value={road} onChange={(e) => setRoad(e.target.value)} placeholder="A25" aria-label="Estrada" className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100" />
              <input value={a} onChange={(e) => setA(e.target.value)} placeholder="12+000" aria-label="PK inicial" className="rounded border border-slate-600 bg-slate-800 px-2 py-1 font-mono text-slate-100" />
              <input value={b} onChange={(e) => setB(e.target.value)} placeholder="13+350" aria-label="PK final" onKeyDown={(e) => e.key === 'Enter' && void submit()} className="rounded border border-slate-600 bg-slate-800 px-2 py-1 font-mono text-slate-100" />
            </div>
            <button onClick={() => void submit()} className="rounded bg-sky-700 px-2 py-1 text-white hover:bg-sky-600">
              Criar medição
            </button>
            {msg && <p className="text-slate-300">{msg}</p>}
          </div>
        ) : (
          <p className="mt-2 text-xs text-amber-200">Precisa de dados de PK (separador Camadas → Importar dados de PK, ou referências manuais).</p>
        ))}
    </div>
  );
}
