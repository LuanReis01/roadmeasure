/**
 * E12 / D5 — "Áreas sem rede" (separador Camadas): guardar a imagem DGT de uma zona ou do
 * corredor de uma estrada entre dois PK ou dos dados de um levantamento, com estimativa e limites;
 * ver, verificar e apagar.
 */
import { useEffect, useMemo, useState } from 'react';
import { formatPk, parsePkValue, type LonLat } from '@roadmeasure/geo';
import { IMAGERY } from '../../map/basemaps';
import { useMapStore } from '../../store/mapStore';
import { usePkStore } from '../pk/pkStore';
import { OFFLINE_LIMITS, avgTileBytes, isStale, retiredImagery, totalBytes, useOfflineAreas, type OfflineArea } from './areas';
import { checkArea, type AreaGeometry, type BBox } from './tiles';
import { loadSurveyGeometry, type SurveyGeom } from './surveyArea';
import { activeProjectId, listProjects } from '../measure/projects';
import type { LocalProject } from '../measure/db';

const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

const ZOOMS: { z: number; label: string }[] = [
  { z: 16, label: 'Visão geral (≈ 1,2 m/píxel)' },
  { z: 17, label: 'Médio (≈ 0,6 m/píxel)' },
  { z: 18, label: 'Pormenor (≈ 0,3 m/píxel)' },
  { z: 19, label: 'Máximo (≈ 0,15 m/píxel)' },
];

const statusText = (a: OfflineArea) =>
  a.status === 'a-descarregar' ? 'a descarregar' : a.status === 'completa' ? 'completa' : `incompleta (${a.stored} de ${a.tiles})`;

export default function OfflineAreasPanel() {
  const s = useOfflineAreas();
  const map = useMapStore((st) => st.map);
  const imagery = useMapStore((st) => st.imagery);
  const engine = usePkStore((st) => st.engine);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'retangulo' | 'estrada' | 'levantamento'>('estrada');
  const [projects, setProjects] = useState<LocalProject[]>([]);
  const [projectId, setProjectId] = useState(activeProjectId);
  const [survey, setSurvey] = useState<{ key: string; geom: SurveyGeom | null; error?: string } | null>(null);
  const [road, setRoad] = useState('');
  const [fromIn, setFromIn] = useState('');
  const [toIn, setToIn] = useState('');
  const [buffer, setBuffer] = useState(100);
  const [maxZoom, setMaxZoom] = useState(18);
  const [name, setName] = useState('');
  const [quota, setQuota] = useState<{ quota: number | null; usage: number | null }>({ quota: null, usage: null });
  const [, setTick] = useState(0);

  useEffect(() => {
    void s.load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    void navigator.storage?.estimate?.().then((e) => setQuota({ quota: e.quota ?? null, usage: e.usage ?? null }));
    if (!map) return;
    const f = () => setTick((t) => t + 1);
    map.on('moveend', f);
    return () => void map.off('moveend', f);
  }, [open, map, s.areas.length]);

  useEffect(() => {
    if (!open || kind !== 'levantamento') return;
    void listProjects().then((ps) => setProjects(ps.filter((p) => !p.deletedAt)));
  }, [open, kind]);
  const surveyKey = `${projectId}|${buffer}`;
  useEffect(() => {
    if (!open || kind !== 'levantamento') return;
    let alive = true;
    setSurvey(null);
    loadSurveyGeometry(projectId, buffer / 4).then(
      (geom) => alive && setSurvey({ key: surveyKey, geom }),
      (e: unknown) => alive && setSurvey({ key: surveyKey, geom: null, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
  }, [open, kind, surveyKey, s.areas.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const projectName = projects.find((p) => p.id === projectId)?.name ?? 'Levantamento';

  const def = IMAGERY.find((d) => d.id === imagery) ?? IMAGERY[0];
  const minZoom = Math.max(def.minZoom, OFFLINE_LIMITS.minZoom);
  // geometria pedida
  const pkFrom = parsePkValue(fromIn);
  const pkTo = parsePkValue(toIn);
  const slice = kind === 'estrada' && engine && road.trim() && pkFrom != null && pkTo != null ? engine.slicePk(road.trim().toUpperCase(), pkFrom, pkTo) : null;
  let geom: AreaGeometry | null = null;
  let geomError: string | null = null;
  if (kind === 'retangulo') {
    if (map) {
      const b = map.getBounds();
      geom = { kind, bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] as BBox, minZoom, maxZoom };
    } else geomError = 'Mapa ainda não disponível.';
  } else if (kind === 'levantamento') {
    if (!survey || survey.key !== surveyKey) geomError = 'A ler os dados do levantamento…';
    else if (!survey.geom) geomError = `Não foi possível ler o levantamento: ${survey.error}`;
    else if (!survey.geom.lines.length)
      geomError = 'Este levantamento ainda não tem medições, percursos, elementos ou fotografias com posição. Use "Estrada entre PK" para preparar uma zona antes do trabalho.';
    else geom = { kind, lines: survey.geom.lines, bufferM: buffer, minZoom, maxZoom };
  } else if (!engine) geomError = 'O motor PK ainda está a ser preparado.';
  else if (!road.trim() || pkFrom == null || pkTo == null) geomError = 'Indicar a estrada e os PK inicial e final (ex.: EN2, 10+000 e 15+500).';
  else if (!slice) geomError = `Sem PK calculável para ${road.trim().toUpperCase()} entre ${formatPk(pkFrom)} e ${formatPk(pkTo)} (sem referências que cubram o troço).`;
  else geom = { kind, coords: slice.coords as LonLat[], bufferM: buffer, minZoom, maxZoom };

  const conn = (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } }).connection;
  const check = useMemo(
    () => (geom ? checkArea(geom, { otherAreasBytes: totalBytes(s.areas), quota: quota.quota, usage: quota.usage, cellular: conn?.type === 'cellular', saveData: conn?.saveData, avgTileBytes: avgTileBytes(s.areas) }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(geom), s.areas, quota],
  );
  const busy = !!s.progress;

  const start = async () => {
    if (!geom || !check || check.errors.length) return;
    const label =
      name.trim() ||
      (kind === 'estrada'
        ? `${road.trim().toUpperCase()} ${formatPk(pkFrom!)}–${formatPk(pkTo!)}`
        : kind === 'levantamento'
          ? `${projectName} (${new Date().toLocaleDateString('pt-PT')})`
          : `Zona ${new Date().toLocaleDateString('pt-PT')}`);
    if (!confirm(`Guardar "${label}" para uso sem rede?\n\n${check.tiles} mosaicos de ${def.label}, ≈ ${mb(check.estBytes)}.\nA descarga é lenta de propósito (para não sobrecarregar o servidor público) e pode ser cancelada.`)) return;
    const area = await s.create({ ...geom, name: label, imagery: def.id, road: kind === 'estrada' ? road.trim().toUpperCase() : undefined, pkFrom: kind === 'estrada' ? pkFrom! : undefined, pkTo: kind === 'estrada' ? pkTo! : undefined, projectId: kind === 'levantamento' ? projectId : undefined });
    setName('');
    void s.download(area.id);
  };

  return (
    <div>
      <button className="flex w-full items-center text-left text-[11px] font-semibold uppercase tracking-wider text-slate-400" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Áreas sem rede{s.areas.length ? ` (${s.areas.length})` : ''}
        <span className="ml-auto">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2 px-2 text-xs">
          <p className="text-slate-400">
            Guarda a <b>imagem DGT</b> de uma zona para trabalhar sem rede. O mapa (OpenFreeMap) não é descarregado: fica só o que já foi visto. Medições, percursos, PK e fotografias são sempre
            guardados no aparelho, com ou sem área.
          </p>

          {s.areas.length > 0 && (
            <ul className="space-y-1.5">
              {s.areas.map((a) => (
                <li key={a.id} className="rounded border border-slate-700 p-1.5">
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium text-slate-200">{a.name}</span>
                    <span className={a.status === 'completa' ? 'text-emerald-400' : 'text-amber-300'}>{statusText(a)}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {(IMAGERY.find((d) => d.id === a.imagery) ?? retiredImagery(a))?.label} · {a.tiles} mosaicos · {mb(a.bytes)} · {new Date(a.updatedAt).toLocaleDateString('pt-PT')}
                    {a.failed > 0 && <span className="text-amber-300"> · {a.failed} falharam</span>}
                    {retiredImagery(a) && <span className="text-amber-300"> · imagem antiga, que já não aparece no mapa: apague esta área e guarde-a de novo</span>}
                    {!retiredImagery(a) && isStale(a) && <span className="text-amber-300"> · com mais de um ano: confirmar se há imagem mais recente</span>}
                  </div>
                  {s.progress?.areaId === a.id ? (
                    <div className="mt-1 flex items-center gap-2">
                      <progress className="h-1.5 flex-1" value={s.progress.done} max={s.progress.total} />
                      <span className="text-slate-300">
                        {s.progress.done}/{s.progress.total}
                      </span>
                      <button className="rounded border border-slate-600 px-1.5 py-0.5 text-slate-300 hover:bg-slate-700" onClick={s.cancel}>
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {a.status !== 'completa' && !retiredImagery(a) && (
                        <button disabled={busy} className="rounded bg-sky-700 px-1.5 py-0.5 text-white hover:bg-sky-600 disabled:opacity-40" onClick={() => void s.download(a.id)}>
                          Retomar
                        </button>
                      )}
                      {!retiredImagery(a) && (
                        <button disabled={busy} className="rounded border border-slate-600 px-1.5 py-0.5 text-slate-300 hover:bg-slate-700 disabled:opacity-40" onClick={() => void s.verify(a.id)}>
                          Verificar
                        </button>
                      )}
                      <button
                        className="rounded border border-slate-600 px-1.5 py-0.5 text-slate-300 hover:bg-slate-700"
                        onClick={() => confirm(`Apagar a área "${a.name}" (${mb(a.bytes)})? Só a imagem guardada é apagada; medições, percursos, PK e fotografias não são afetados.`) && void s.remove(a.id)}
                      >
                        Apagar
                      </button>
                    </div>
                  )}
                </li>
              ))}
              <li className="text-[11px] text-slate-500">
                Total: {mb(totalBytes(s.areas))} de {mb(OFFLINE_LIMITS.maxTotalBytes)} permitidos.
              </li>
            </ul>
          )}
          {s.error && <p className="text-amber-300">{s.error}</p>}

          <fieldset className="min-w-0 space-y-1.5 rounded border border-slate-700 p-1.5" disabled={busy}>
            <legend className="px-1 text-slate-400">Nova área ({def.label})</legend>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              <label className="flex items-center gap-1">
                <input type="radio" checked={kind === 'estrada'} onChange={() => setKind('estrada')} /> Estrada entre PK
              </label>
              <label className="flex items-center gap-1">
                <input type="radio" checked={kind === 'retangulo'} onChange={() => setKind('retangulo')} /> Zona visível no mapa
              </label>
              <label className="flex items-center gap-1">
                <input type="radio" checked={kind === 'levantamento'} onChange={() => setKind('levantamento')} /> Dados de um levantamento
              </label>
            </div>
            {kind === 'levantamento' && (
              <div className="space-y-1">
                <select className="w-full rounded bg-slate-800 px-1 py-0.5 text-slate-200" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Levantamento">
                  {!projects.some((p) => p.id === projectId) && <option value={projectId}>{projectName}</option>}
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {survey?.key === surveyKey && survey.geom && survey.geom.lines.length > 0 && (
                  <p className="text-slate-400">
                    Cobre {survey.geom.counts.medicoes} medições, {survey.geom.counts.percursos} percursos em curso, {survey.geom.counts.elementos} elementos e {survey.geom.counts.fotografias}{' '}
                    fotografias com posição. Para dados novos, crie outra área mais tarde.
                  </p>
                )}
              </div>
            )}
            {kind !== 'retangulo' && (
              <label className="flex flex-wrap items-center gap-1.5 text-slate-400">
                {kind === 'estrada' ? 'Largura para cada lado do eixo' : 'Largura à volta dos dados'}
                <select className="rounded bg-slate-800 px-1 py-0.5 text-slate-200" value={buffer} onChange={(e) => setBuffer(Number(e.target.value))}>
                  {[50, 100, 200, 300].map((b) => (
                    <option key={b} value={b}>
                      {b} m
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kind === 'estrada' && (
              <div className="grid grid-cols-3 gap-1.5">
                <input className="min-w-0 rounded bg-slate-800 px-1.5 py-1" placeholder="Estrada" value={road} onChange={(e) => setRoad(e.target.value)} aria-label="Estrada" />
                <input className="min-w-0 rounded bg-slate-800 px-1.5 py-1" placeholder="PK inicial" value={fromIn} onChange={(e) => setFromIn(e.target.value)} aria-label="PK inicial" />
                <input className="min-w-0 rounded bg-slate-800 px-1.5 py-1" placeholder="PK final" value={toIn} onChange={(e) => setToIn(e.target.value)} aria-label="PK final" />
              </div>
            )}
            <label className="flex flex-wrap items-center gap-1.5 text-slate-400">
              Pormenor máximo
              <select className="w-full rounded bg-slate-800 px-1 py-0.5 text-slate-200" value={maxZoom} onChange={(e) => setMaxZoom(Number(e.target.value))}>
                {ZOOMS.map((z) => (
                  <option key={z.z} value={z.z}>
                    {z.label}
                  </option>
                ))}
              </select>
            </label>
            <input className="w-full rounded bg-slate-800 px-1.5 py-1" placeholder="Nome (opcional)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome da área" />
            {geomError && <p className="text-slate-400">{geomError}</p>}
            {check && (
              <div>
                <p className="text-slate-300">
                  {check.tiles} mosaicos · ≈ {mb(check.estBytes)}
                  {check.tiles > 0 && ` · ≈ ${Math.max(1, Math.round((check.tiles * 0.7) / 60))} min`}
                </p>
                {check.errors.map((e) => (
                  <p key={e} className="text-rose-300">
                    {e}
                  </p>
                ))}
                {check.warnings.map((w) => (
                  <p key={w} className="text-amber-300">
                    {w}
                  </p>
                ))}
              </div>
            )}
            <button
              disabled={busy || !check || check.errors.length > 0 || !navigator.onLine}
              className="rounded bg-sky-600 px-2.5 py-1 text-white hover:bg-sky-500 disabled:opacity-40"
              onClick={() => void start()}
            >
              Guardar para uso sem rede
            </button>
            {!navigator.onLine && <p className="text-slate-400">Sem rede: só é possível guardar áreas com rede.</p>}
          </fieldset>
          <p className="text-[11px] text-slate-500">
            Limites: {OFFLINE_LIMITS.maxTilesPerArea} mosaicos por área, {mb(OFFLINE_LIMITS.maxTotalBytes)} no total, e ficam sempre pelo menos {mb(OFFLINE_LIMITS.reserveBytes)} livres para os dados de campo.
            Imagem © DGT.
          </p>
        </div>
      )}
    </div>
  );
}
