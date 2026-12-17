/** Separador "Inventário" (E9): novos elementos, lista com filtros, detalhe, histórico e arquivo. */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { formatPk, parsePkValue, type LonLat } from '@roadmeasure/geo';
import type { ElementHistoryRow, ElementRow, ElementSentido, ElementState } from '../measure/db';
import { readOnlyReason } from '../measure/projects';
import { useGpsStore } from '../gps/gpsStore';
import { PHOTO_FIX_MAX_AGE_MS } from '../photos/photoModel';
import { usePhotoStore } from '../photos/photoStore';
import { useSyncStore } from '../sync/syncStore';
import { useMapStore } from '../../store/mapStore';
import { SENTIDO_LABEL, STATE_COLOR, STATE_LABEL, addType, catalog, categoryColor } from './catalog';
import { elementHistory, LINKED_ONLY } from './elementRepo';
import { useElementStore } from './elementStore';

const btn = 'rounded border border-slate-600 px-2 py-1 text-xs hover:bg-slate-700 disabled:opacity-50';
const field = 'w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs';
const label = 'block text-xs text-slate-400';
/** E14: elementos desenhados de cada vez na lista. */
export const LIST_STEP = 200;
const fmtTime = (iso: string) => new Date(iso).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' });

export function pkText(e: Pick<ElementRow, 'road' | 'pk' | 'pkEnd' | 'pkSource'>): string {
  if (e.pk == null) return e.road || 'Sem estrada';
  const pk = `PK ${formatPk(e.pk)}${e.pkEnd != null ? ` a ${formatPk(e.pkEnd)}` : ''}`;
  return `${e.road ? e.road + ' · ' : ''}${pk} ${e.pkSource === 'manual' ? '(indicado)' : '(estimado)'}`;
}

function StateBadge({ s }: { s: ElementState }) {
  return (
    <span className="rounded px-1 text-[10px] font-semibold text-slate-950" style={{ background: STATE_COLOR[s] }}>
      {STATE_LABEL[s]}
    </span>
  );
}

export default function ElementsPanel() {
  const { list, selectedId, picked, busy, notice, error, load, select, setPicked } = useElementStore();
  const activeProject = useSyncStore((s) => s.activeProject);
  const project = useSyncStore((s) => s.projects.find((p) => p.id === s.activeProject));
  const ro = readOnlyReason(project);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [st, setSt] = useState('');
  const [archived, setArchived] = useState(false);
  // E14: inventários grandes — desenhar a lista aos bocados
  const [limit, setLimit] = useState(LIST_STEP);
  useEffect(() => setLimit(LIST_STEP), [q, cat, st, archived, activeProject]);

  useEffect(() => {
    void load();
  }, [activeProject, load]);
  useEffect(() => {
    if (picked) setCreating(true);
  }, [picked]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return list.filter(
      (e) =>
        !!e.archivedAt === archived &&
        (!cat || e.category === cat) &&
        (!st || e.state === st) &&
        (!t || `${e.type} ${e.category} ${e.road} ${e.notes}`.toLowerCase().includes(t)),
    );
  }, [list, q, cat, st, archived]);
  const cats = useMemo(() => [...new Set([...catalog().map((c) => c.name), ...list.map((e) => e.category)])], [list]);

  const sel = list.find((e) => e.id === selectedId);
  if (sel) return <ElementDetail e={sel} onBack={() => select(null)} />;
  if (creating && !ro)
    return (
      <NewElement
        onClose={() => {
          setCreating(false);
          setPicked(null);
        }}
      />
    );

  return (
    <div className="space-y-2 text-sm">
      {ro && <p className="text-xs text-amber-300">{ro}</p>}
      <button disabled={busy || !!ro} className="w-full rounded bg-sky-600 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50" onClick={() => setCreating(true)}>
        Novo elemento
      </button>
      {notice && <p className="text-xs text-emerald-300">{notice}</p>}
      {error && <p className="text-xs text-red-300">{error}</p>}
      <input className={field} placeholder="Procurar (tipo, estrada, notas)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Procurar elementos" />
      <div className="grid grid-cols-2 gap-1.5">
        <select className={field} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria">
          <option value="">Categoria: todas</option>
          {cats.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select className={field} value={st} onChange={(e) => setSt(e.target.value)} aria-label="Estado">
          <option value="">Estado: todos</option>
          {(Object.keys(STATE_LABEL) as ElementState[]).map((s) => (
            <option key={s} value={s}>
              {STATE_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      <label className="flex items-center gap-1.5 text-xs text-slate-400">
        <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Ver os arquivados
      </label>
      <p className="text-[11px] text-slate-500">
        {shown.length} de {list.filter((e) => !e.archivedAt).length} elemento(s) ativos{useElementStore.getState().allSurveys ? ' (todos os levantamentos — ver Camadas)' : ''}
      </p>
      <ul className="space-y-1">
        {shown.slice(0, limit).map((e) => (
          <li key={e.id}>
            <button className="flex w-full items-start gap-2 rounded p-1.5 text-left hover:bg-slate-800" onClick={() => select(e.id)}>
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: categoryColor(e.category) }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs">{e.type}</span>
                <span className="block truncate text-[11px] text-slate-400">{pkText(e)}</span>
              </span>
              <StateBadge s={e.state} />
            </button>
          </li>
        ))}
      </ul>
      {shown.length > limit && (
        <button className="w-full rounded border border-slate-700 py-1.5 text-xs text-slate-300 hover:bg-slate-800" onClick={() => setLimit((l) => l + LIST_STEP)}>
          Mostrar mais {Math.min(LIST_STEP, shown.length - limit)} (de {shown.length - limit} por mostrar)
        </button>
      )}
    </div>
  );
}

function NewElement({ onClose }: { onClose: () => void }) {
  const { picked, busy, error, create, startPick, setPicked } = useElementStore();
  const cat0 = catalog()[0];
  const [category, setCategory] = useState(cat0.name);
  const [type, setType] = useState('');
  const [geomKind, setGeomKind] = useState<'ponto' | 'linha'>(cat0.geomKind);
  const [state, setState] = useState<ElementState>('bom');
  const [sentido, setSentido] = useState<ElementSentido | ''>('');
  const [notes, setNotes] = useState('');
  const [manualPk, setManualPk] = useState('');
  const [road, setRoad] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const types = catalog().find((c) => c.name === category)?.types ?? [];
  const pos = picked && picked.geomKind === geomKind ? picked : null;

  function useGps() {
    const fix = useGpsStore.getState().fix;
    if (!fix || Date.now() - (fix.receivedAt ?? fix.timestamp) > PHOTO_FIX_MAX_AGE_MS) {
      setMsg('Sem posição GPS recente (≤ 30 s). Ligue o GPS ou escolha no mapa.');
      return;
    }
    setMsg(null);
    setPicked({ geomKind: 'ponto', coords: [fix.lonLat as LonLat], origin: 'gps', accuracy: fix.accuracy });
  }

  async function save(ev: FormEvent) {
    ev.preventDefault();
    if (!pos) {
      setMsg('Indique a posição do elemento.');
      return;
    }
    let pk: number | null = null;
    if (manualPk.trim()) {
      pk = parsePkValue(manualPk);
      if (pk == null || pk < 0) {
        setMsg('PK inválido (ex.: 12+350).');
        return;
      }
    }
    setMsg(null);
    try {
      if (type.trim() && !types.some((t) => t.toLowerCase() === type.trim().toLowerCase())) addType(category, type);
    } catch {
      // o tipo continua no elemento; só não fica no catálogo
    }
    const row = await create({
      category,
      type: type || 'Outro',
      geomKind,
      coords: pos.coords,
      origin: pos.origin,
      accuracy: pos.accuracy,
      state,
      sentido: sentido || null,
      notes,
      ...(pk != null ? { pk, pkSource: 'manual' as const, road: road.trim() } : {}),
    });
    if (row) onClose();
  }

  return (
    <form onSubmit={save} className="space-y-1.5 text-sm">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Novo elemento</h3>
        <button type="button" className="text-xs text-slate-400 hover:text-slate-200" onClick={onClose}>
          Cancelar
        </button>
      </div>
      <label className={label}>
        Categoria
        <select
          className={field}
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setType('');
            setGeomKind(catalog().find((c) => c.name === e.target.value)?.geomKind ?? 'ponto');
          }}
        >
          {catalog().map((c) => (
            <option key={c.name}>{c.name}</option>
          ))}
        </select>
      </label>
      <label className={label}>
        Tipo
        <input className={field} list="el-tipos" value={type} onChange={(e) => setType(e.target.value)} placeholder={types[0] ?? 'Tipo'} />
        <datalist id="el-tipos">
          {types.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </label>
      <div className="flex gap-1.5">
        {(['ponto', 'linha'] as const).map((k) => (
          <button key={k} type="button" className={`${btn} flex-1 ${geomKind === k ? 'border-sky-500 bg-slate-800 text-sky-300' : ''}`} onClick={() => setGeomKind(k)}>
            {k === 'ponto' ? 'Ponto' : 'Linha'}
          </button>
        ))}
      </div>
      <div className="rounded border border-slate-700 p-1.5 text-xs">
        {pos ? (
          <p className="text-emerald-300">
            {pos.geomKind === 'ponto' ? `${pos.coords[0][1].toFixed(6)}, ${pos.coords[0][0].toFixed(6)}` : `Linha com ${pos.coords.length} pontos`} ·{' '}
            {pos.origin === 'gps' ? `GPS ±${Math.round(pos.accuracy ?? 0)} m` : 'indicada no mapa'}
          </p>
        ) : (
          <p className="text-amber-300">Posição por indicar.</p>
        )}
        <div className="mt-1 flex gap-1.5">
          {geomKind === 'ponto' && (
            <button type="button" className={btn} onClick={useGps}>
              A minha posição (GPS)
            </button>
          )}
          <button type="button" className={btn} onClick={() => startPick(geomKind)}>
            {geomKind === 'ponto' ? 'Escolher no mapa' : 'Desenhar no mapa'}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <label className={label}>
          Estado
          <select className={field} value={state} onChange={(e) => setState(e.target.value as ElementState)}>
            {(Object.keys(STATE_LABEL) as ElementState[]).map((s) => (
              <option key={s} value={s}>
                {STATE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Sentido
          <select className={field} value={sentido} onChange={(e) => setSentido(e.target.value as ElementSentido | '')}>
            <option value="">—</option>
            {(Object.keys(SENTIDO_LABEL) as ElementSentido[]).map((s) => (
              <option key={s} value={s}>
                {SENTIDO_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details className="text-xs text-slate-400">
        <summary className="cursor-pointer">PK indicado (opcional — por omissão é estimado pelo motor próprio)</summary>
        <div className="mt-1 grid grid-cols-2 gap-1.5">
          <input className={field} placeholder="Estrada (ex.: EN1)" value={road} onChange={(e) => setRoad(e.target.value)} />
          <input className={field} placeholder="PK (ex.: 12+350)" value={manualPk} onChange={(e) => setManualPk(e.target.value)} />
        </div>
      </details>
      <label className={label}>
        Notas
        <textarea rows={2} className={field} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {(msg || error) && <p className="text-xs text-red-300">{msg ?? error}</p>}
      <button disabled={busy} className="w-full rounded bg-sky-600 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50">
        {busy ? 'A guardar…' : 'Guardar elemento'}
      </button>
    </form>
  );
}

const ACTION_LABEL: Record<ElementHistoryRow['action'], string> = { criado: 'Criado', editado: 'Alterado', arquivado: 'Arquivado', reposto: 'Reposto', recebido: 'Recebido', conflito: 'Conflito resolvido' };
const FIELD_LABEL: Record<string, string> = { category: 'categoria', type: 'tipo', coords: 'posição', geomKind: 'geometria', road: 'estrada', sentido: 'sentido', pk: 'PK', pkEnd: 'PK final', pkSource: 'proveniência do PK', pkQuality: 'qualidade do PK', state: 'estado', notes: 'notas', accuracy: 'precisão', origin: 'origem', surveys: 'levantamentos', archivedAt: 'arquivo' };

function ElementDetail({ e, onBack }: { e: ElementRow; onBack: () => void }) {
  const { busy, notice, error, update, archive, restore, startPick } = useElementStore();
  const projects = useSyncStore((s) => s.projects);
  const owner = projects.find((p) => p.id === e.projectId);
  const ro = readOnlyReason(owner) ?? (owner ? null : LINKED_ONLY);
  const photos = usePhotoStore((s) => s.list);
  const map = useMapStore((s) => s.map);
  const [hist, setHist] = useState<ElementHistoryRow[]>([]);
  const [f, setF] = useState<{ type: string; state: ElementState; sentido: ElementSentido | ''; notes: string }>({ type: e.type, state: e.state, sentido: e.sentido ?? '', notes: e.notes });
  const [pkIn, setPkIn] = useState('');
  useEffect(() => {
    setF({ type: e.type, state: e.state, sentido: e.sentido ?? '', notes: e.notes });
    void elementHistory(e.id).then(setHist);
  }, [e]);
  const dirty = f.type !== e.type || f.state !== e.state || (f.sentido || null) !== e.sentido || f.notes !== e.notes;
  const linked = photos.filter((p) => p.elementId === e.id && !p.deletedAt);
  const free = photos.filter((p) => !p.elementId && !p.deletedAt);
  const others = projects.filter((p) => p.id !== e.projectId && !p.deletedAt);
  const locked = !!ro || !!e.archivedAt || busy;

  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center justify-between">
        <button className="text-xs text-slate-400 hover:text-slate-200" onClick={onBack}>
          ← Inventário
        </button>
        <StateBadge s={e.state} />
      </div>
      <div>
        <p className="flex items-center gap-1.5 text-sm font-semibold">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: categoryColor(e.category) }} />
          {e.type}
        </p>
        <p className="text-[11px] text-slate-400">
          {e.category} · {e.geomKind === 'ponto' ? 'ponto' : `linha (${e.coords.length} pontos)`}
        </p>
      </div>
      <dl className="space-y-0.5 text-xs">
        <div>{pkText(e)}</div>
        <div className="text-slate-400">
          Posição: {e.origin === 'gps' ? `GPS ±${Math.round(e.accuracy ?? 0)} m` : 'indicada no mapa'} · {owner ? `levantamento "${owner.name}"` : 'levantamento não disponível'}
        </div>
        <div className="text-[11px] text-slate-500">
          Criado por {e.createdBy} em {fmtTime(e.createdAt)} · alterado por {e.updatedBy} em {fmtTime(e.updatedAt)} · rev. {e.rev}
        </div>
      </dl>
      {ro && <p className="text-xs text-amber-300">{ro}</p>}
      {e.archivedAt && <p className="text-xs text-amber-300">Arquivado em {fmtTime(e.archivedAt)}.</p>}
      {notice && <p className="text-xs text-emerald-300">{notice}</p>}
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex flex-wrap gap-1.5">
        {map && e.coords.length > 0 && (
          <button className={btn} onClick={() => map.flyTo({ center: e.coords[0], zoom: Math.max(map.getZoom(), 17) })}>
            Ver no mapa
          </button>
        )}
        {!locked && e.geomKind === 'linha' && e.coords.length >= 2 && (
          <button className={btn} onClick={() => useElementStore.getState().startEditVertices(e.id)}>
            Editar pontos da linha
          </button>
        )}
        {!locked && (
          <button className={btn} onClick={() => startPick(e.geomKind, e.id)}>
            {e.geomKind === 'linha' ? 'Redesenhar' : 'Alterar posição'}
          </button>
        )}
      </div>
      <fieldset disabled={locked} className="space-y-1.5 border-t border-slate-700 pt-2 disabled:opacity-70">
        <label className={label}>
          Tipo
          <input className={field} value={f.type} onChange={(x) => setF({ ...f, type: x.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-1.5">
          <label className={label}>
            Estado
            <select className={field} value={f.state} onChange={(x) => setF({ ...f, state: x.target.value as ElementState })}>
              {(Object.keys(STATE_LABEL) as ElementState[]).map((s) => (
                <option key={s} value={s}>
                  {STATE_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Sentido
            <select className={field} value={f.sentido} onChange={(x) => setF({ ...f, sentido: x.target.value as ElementSentido | '' })}>
              <option value="">—</option>
              {(Object.keys(SENTIDO_LABEL) as ElementSentido[]).map((s) => (
                <option key={s} value={s}>
                  {SENTIDO_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className={label}>
          Notas
          <textarea rows={2} className={field} value={f.notes} onChange={(x) => setF({ ...f, notes: x.target.value })} />
        </label>
        {dirty && (
          <button className="w-full rounded bg-sky-600 py-1.5 text-xs font-semibold text-white hover:bg-sky-500" onClick={() => void update(e.id, { type: f.type, state: f.state, sentido: (f.sentido || null) as ElementSentido | null, notes: f.notes })}>
            Guardar alterações
          </button>
        )}
        <div className="flex gap-1.5">
          <input className={field} placeholder="PK indicado (ex.: 12+350)" value={pkIn} onChange={(x) => setPkIn(x.target.value)} aria-label="PK indicado" />
          <button
            className={btn}
            onClick={() => {
              const v = parsePkValue(pkIn);
              if (v == null || v < 0) return useElementStore.setState({ error: 'PK inválido (ex.: 12+350).' });
              void update(e.id, { pk: v, pkSource: 'manual' }, 'PK indicado pelo técnico');
              setPkIn('');
            }}
          >
            Fixar
          </button>
          {e.pkSource === 'manual' && (
            <button className={btn} title="Voltar ao PK estimado pelo motor próprio" onClick={() => void update(e.id, { pkSource: 'calculado' }, 'PK volta a ser calculado')}>
              Estimar
            </button>
          )}
        </div>
        {others.length > 0 && (
          <details className="text-xs text-slate-400">
            <summary className="cursor-pointer">Também nos levantamentos ({e.surveys.length})</summary>
            <div className="mt-1 space-y-0.5">
              {others.map((p) => (
                <label key={p.id} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={e.surveys.includes(p.id)}
                    onChange={(x) => void update(e.id, { surveys: x.target.checked ? [...e.surveys, p.id] : e.surveys.filter((s) => s !== p.id) })}
                  />
                  {p.name}
                </label>
              ))}
              <p className="text-[11px] text-slate-500">O elemento não é copiado: aparece nesses levantamentos e continua a pertencer a "{owner?.name}". Os membros de um levantamento ligado que não pertencem a este só o recebem se for dono ou editor desse levantamento.</p>
            </div>
          </details>
        )}
      </fieldset>
      <div className="border-t border-slate-700 pt-2 text-xs">
        <p className="text-slate-400">Fotografias ({linked.length})</p>
        <ul className="mt-1 space-y-0.5">
          {linked.map((p) => (
            <li key={p.id} className="flex items-center gap-1.5">
              <button className="flex-1 truncate text-left text-sky-300 underline" onClick={() => usePhotoStore.getState().select(p.id)}>
                {p.fileName} · {fmtTime(p.takenAt)}
              </button>
              {!ro && (
                <button className={btn} onClick={() => void usePhotoStore.getState().update(p.id, { elementId: null })}>
                  Desligar
                </button>
              )}
            </li>
          ))}
        </ul>
        {!ro && free.length > 0 && (
          <select className={`${field} mt-1`} value="" onChange={(x) => x.target.value && void usePhotoStore.getState().update(x.target.value, { elementId: e.id })} aria-label="Ligar fotografia">
            <option value="">Ligar uma fotografia do levantamento…</option>
            {free.map((p) => (
              <option key={p.id} value={p.id}>
                {p.fileName} · {fmtTime(p.takenAt)}
              </option>
            ))}
          </select>
        )}
      </div>
      <details className="border-t border-slate-700 pt-2 text-xs">
        <summary className="cursor-pointer text-slate-400">Histórico ({hist.length})</summary>
        <ul className="mt-1 space-y-1">
          {hist.map((h) => (
            <li key={h.id} className="text-[11px] text-slate-400">
              <span className="text-slate-200">{ACTION_LABEL[h.action]}</span> · {fmtTime(h.at)} · {h.user}
              {Object.keys(h.changes).length > 0 && <span> — {Object.keys(h.changes).map((k) => FIELD_LABEL[k] ?? k).join(', ')}</span>}
              {h.reason && <span className="block text-slate-500">{h.reason}</span>}
            </li>
          ))}
        </ul>
      </details>
      {!ro &&
        (e.archivedAt ? (
          <button disabled={busy} className={btn} onClick={() => void restore(e.id)}>
            Repor
          </button>
        ) : (
          <button
            disabled={busy}
            className="rounded border border-red-900 px-2 py-1 text-xs text-red-300 hover:bg-red-950"
            onClick={() => {
              const why = prompt('Arquivar este elemento? Continua guardado (com o histórico) e pode ser reposto.\n\nMotivo (opcional):', '');
              if (why !== null) void archive(e.id, why.trim());
            }}
          >
            Arquivar
          </button>
        ))}
    </div>
  );
}

/** Aviso sobre o mapa durante o desenho da posição de um elemento. */
export function ElementPickBanner() {
  const pick = useElementStore((s) => s.pick);
  const { undoPickPoint, finishPick, cancelPick, vertexDelete } = useElementStore();
  if (!pick) return null;
  if (pick.edit)
    return (
      <div className="absolute left-1/2 top-3 z-20 flex max-w-[95%] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-lg border border-sky-600 bg-slate-900/95 px-3 py-2 text-xs text-slate-100 shadow-lg">
        <span>Arraste um ponto para o mover · toque no ponto do meio de um troço para acrescentar ({pick.coords.length} pontos)</span>
        <button className="rounded border border-slate-600 px-2 py-0.5 hover:bg-slate-700 disabled:opacity-50" disabled={pick.edit.selected == null || pick.coords.length <= 2} onClick={vertexDelete}>
          Apagar ponto
        </button>
        <button className="rounded border border-slate-600 px-2 py-0.5 hover:bg-slate-700 disabled:opacity-50" disabled={!pick.edit.undo.length} onClick={undoPickPoint}>
          Desfazer
        </button>
        <button className="rounded bg-sky-600 px-2 py-0.5 font-semibold hover:bg-sky-500" onClick={() => void finishPick()}>
          Guardar
        </button>
        <button className="rounded border border-slate-600 px-2 py-0.5 hover:bg-slate-700" onClick={cancelPick}>
          Cancelar
        </button>
      </div>
    );
  return (
    <div className="absolute left-1/2 top-3 z-20 flex max-w-[95%] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-lg border border-sky-600 bg-slate-900/95 px-3 py-2 text-xs text-slate-100 shadow-lg">
      <span>{pick.geomKind === 'ponto' ? 'Toque no mapa onde está o elemento' : `Toque nos pontos da linha (${pick.coords.length})`}</span>
      {pick.geomKind === 'linha' && (
        <>
          <button className="rounded border border-slate-600 px-2 py-0.5 hover:bg-slate-700 disabled:opacity-50" disabled={!pick.coords.length} onClick={undoPickPoint}>
            Desfazer
          </button>
          <button className="rounded bg-sky-600 px-2 py-0.5 font-semibold hover:bg-sky-500 disabled:opacity-50" disabled={pick.coords.length < 2} onClick={() => void finishPick()}>
            Concluir
          </button>
        </>
      )}
      <button className="rounded border border-slate-600 px-2 py-0.5 hover:bg-slate-700" onClick={cancelPick}>
        Cancelar
      </button>
    </div>
  );
}
