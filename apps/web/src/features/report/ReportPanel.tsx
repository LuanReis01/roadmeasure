import { useMemo, useState } from 'react';
import { formatPk, parsePkValue, type LonLat, type MeasureKind } from '@roadmeasure/geo';
import type { ElementState } from '../measure/db';
import { useElementStore } from '../elements/elementStore';
import { STATE_LABEL } from '../elements/catalog';
import { usePhotoStore } from '../photos/photoStore';
import { usePkStore } from '../pk/pkStore';
import { buildProgressive } from '../progressive/progressiveModel';
import { elementRows, elementTotals, filterElements, measurementsCsv, photoExclusionNote, photoExclusions, photoOutsideReason, photoRows, photoSelected, type PhotoLinks, type ReportExtras } from './reportExtras';
import { useMeasureStore } from '../measure/measureStore';
import { activeProjectId, listProjects } from '../measure/projects';
import { userName } from '../pk/identity';
import { useSyncStore } from '../sync/syncStore';
import { loadRrnData } from '../pk/rrnData';
import { PDF_PHOTO_LIMIT } from './photoLimits';
import { KIND_LABEL, buildReport, filterMeasurements, reportFileName, type ReportFilters, type ReportMeta } from './reportModel';
import { layerCounts, PK_NOTICE } from './gpkgExport';

export const APP_VERSION = 'v0.35.0';
const KINDS: MeasureKind[] = ['linha', 'area', 'percurso', 'distancia', 'pontos'];

function download(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Eixos da RRN perto das medições (fundo do mapa do PDF); sem rede/sem dados → sem fundo. */
async function backgroundFor(coords: LonLat[]): Promise<LonLat[][]> {
  if (!coords.length) return [];
  try {
    const rrn = await loadRrnData();
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of coords) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
    const pad = Math.max(e - w, n - s, 0.005) * 0.6;
    [w, s, e, n] = [w - pad, s - pad, e + pad, n + pad];
    const out: LonLat[][] = [];
    for (const { coords: l, props } of rrn.index.lines) {
      if (props.ref && props.cls !== 'RAMO' && l.some(([x, y]) => x >= w && x <= e && y >= s && y <= n)) out.push(l);
      if (out.length > 400) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Relatórios PDF / Excel do projeto ativo (separador Medições). */
export default function ReportPanel() {
  const list = useMeasureStore((s) => s.list);
  const user = useSyncStore((s) => s.user);
  const [open, setOpen] = useState(false);
  const [kinds, setKinds] = useState<MeasureKind[]>([]);
  const [road, setRoad] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<null | 'pdf' | 'xlsx' | 'csv' | 'gpkg'>(null);
  const [pkFrom, setPkFrom] = useState('');
  const [pkTo, setPkTo] = useState('');
  const [withElements, setWithElements] = useState(false);
  const [withPhotos, setWithPhotos] = useState(false);
  const [withImages, setWithImages] = useState(true);
  const [withHistory, setWithHistory] = useState(false);
  const [cats, setCats] = useState<string[]>([]);
  const [states, setStates] = useState<ElementState[]>([]);
  const elements = useElementStore((s) => s.list);
  const photos = usePhotoStore((s) => s.list);
  const engine = usePkStore((s) => s.engine);
  const pkA = road ? parsePkValue(pkFrom) : null;
  const pkB = road ? parsePkValue(pkTo) : null;
  const pkInvalid = !!road && ((!!pkFrom.trim() && pkA == null) || (!!pkTo.trim() && pkB == null));
  const elementCats = useMemo(() => [...new Set(elements.filter((e) => !e.archivedAt).map((e) => e.category))].sort((a, b) => a.localeCompare(b, 'pt')), [elements]);
  const [msg, setMsg] = useState<string | null>(null);

  const filters: ReportFilters = { kinds, road: road || null, from: from || null, to: to || null, pkFrom: pkA, pkTo: pkB, categories: cats, states };
  const count = useMemo(() => filterMeasurements(list, filters).length, [list, kinds, road, from, to, pkA, pkB]); // eslint-disable-line react-hooks/exhaustive-deps
  const roads = useMemo(
    () => [...new Set([...list.map((m) => m.road), ...elements.map((e) => e.road)].filter((r): r is string => !!r).map((r) => r.toUpperCase()))].sort((a, b) => a.localeCompare(b, 'pt', { numeric: true })),
    [list, elements],
  );

  /** Medições e elementos do relatório (as fotografias ligadas a eles entram sempre). */
  const photoLinksFor = (f: ReportFilters): PhotoLinks => ({
    measurements: new Set(filterMeasurements(list, f).map((m) => m.id)),
    elements: withElements ? new Set(filterElements(elements, f).map((e) => e.id)) : undefined,
  });
  const photoInfo = useMemo(() => {
    if (!withPhotos) return null;
    const ph = photos.filter((p) => !p.deletedAt);
    const links = photoLinksFor(filters);
    return { included: ph.filter((p) => photoSelected(p, filters)).length, note: photoExclusionNote(photoExclusions(ph, filters, links)) };
  }, [withPhotos, withElements, photos, list, elements, kinds, road, from, to, pkA, pkB, cats, states]); // eslint-disable-line react-hooks/exhaustive-deps

  /** E13: inventário, fotografias e progressiva (só quando pedidos). */
  const extrasFor = (f: ReportFilters): ReportExtras => {
    const ex: ReportExtras = {};
    const ph = photos.filter((p) => !p.deletedAt);
    if (withElements) {
      ex.elements = elementRows(elements, f, ph);
      ex.elementTotals = elementTotals(elements, f);
    }
    if (withPhotos) {
      const links = photoLinksFor(f);
      ex.photos = photoRows(ph, f, { measurements: new Map(list.map((m) => [m.id, m.name])), elements: new Map(elements.map((e) => [e.id, e.type])) }, links);
      ex.photoNote = photoExclusionNote(photoExclusions(ph, f, links));
    }
    if (f.road && f.pkFrom != null && f.pkTo != null) {
      const calibrated = engine ? engine.routes.filter((r) => r.road.toUpperCase() === f.road!.toUpperCase()).map((r) => ({ pkMin: r.pkMin, pkMax: r.pkMax, quality: r.quality })) : [];
      ex.progressive = buildProgressive({ road: f.road, from: f.pkFrom, to: f.pkTo }, list, withElements ? elements : [], calibrated);
    }
    return ex;
  };

  const downloadCsv = () => {
    const meta: ReportMeta = { title: 'Medições', projectName: 'Projeto', generatedBy: '', generatedAt: new Date(), filters, appVersion: APP_VERSION };
    const rep = buildReport(list, meta);
    download(new TextEncoder().encode(measurementsCsv(rep.rows)), reportFileName(meta, 'pdf').replace(/^Relatorio_Projeto/, 'Medicoes').replace(/\.pdf$/, '.csv'), 'text/csv;charset=utf-8');
    setMsg(`CSV gerado com ${rep.rows.length} medições.`);
  };

  /** GeoPackage (SIG): as mesmas medições, elementos e fotografias do relatório, em WGS84. */
  const downloadGpkg = async () => {
    setBusy('gpkg');
    setMsg(null);
    try {
      const all = await listProjects();
      const project = all.find((p) => p.id === activeProjectId());
      const ph = photos.filter((p) => !p.deletedAt);
      const links = photoLinksFor(filters);
      const sel = withPhotos ? ph.filter((p) => photoSelected(p, filters)) : undefined;
      const { buildReportGpkg } = await import('./gpkgDownload');
      const { bytes, layers } = await buildReportGpkg({
        measurements: filterMeasurements(list, filters),
        elements: withElements ? filterElements(elements, filters) : undefined,
        photos: sel,
        photoOutside: (p) => photoOutsideReason(p, filters, links),
        surveyNames: new Map(all.map((p) => [p.id, p.name])),
        info: [
          ['projeto', project?.name ?? 'Projeto'],
          ['gerado_por', user?.email ?? (userName() || 'Utilizador não identificado')],
          ['gerado_em', new Date().toISOString()],
          ['versao', `RoadMeasure ${APP_VERSION}`],
          ['sistema_coordenadas', 'WGS84 geográfico (EPSG:4326), sem reprojeção'],
          ['filtros', JSON.stringify(filters)],
          ['aviso_pk', PK_NOTICE],
          ['aviso_gps', 'A precisão GPS é a declarada pelo aparelho; não é uma garantia.'],
        ],
      });
      const meta: ReportMeta = { title: 'GeoPackage', projectName: project?.name ?? 'Projeto', generatedBy: '', generatedAt: new Date(), filters, appVersion: APP_VERSION };
      download(bytes, reportFileName(meta, 'pdf').replace(/\.pdf$/, '.gpkg'), 'application/geopackage+sqlite3');
      const noPos = sel ? sel.filter((p) => !p.position).length : 0;
      setMsg(`GeoPackage gerado: ${layerCounts(layers)}${noPos ? ` (${noPos} fotografia(s) sem posição ficaram de fora)` : ''}.`);
    } catch (e) {
      setMsg(`Não foi possível gerar o GeoPackage: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const generate = async (fmt: 'pdf' | 'xlsx') => {
    setBusy(fmt);
    setMsg(null);
    try {
      const pid = activeProjectId();
      const project = (await listProjects()).find((p) => p.id === pid);
      const meta: ReportMeta = {
        title: 'Relatório de medições',
        projectName: project?.name ?? 'Projeto',
        generatedBy: user?.email ?? (userName() || 'Utilizador não identificado'),
        generatedAt: new Date(),
        filters,
        appVersion: APP_VERSION,
      };
      const rep = buildReport(list, meta, extrasFor(filters));
      let imagesDone = 0;
      if (withHistory) {
        const { loadReportHistory } = await import('./reportHistoryLoad');
        rep.extras.history = await loadReportHistory(rep);
      }
      if (fmt === 'xlsx') {
        const { buildXlsx } = await import('./xlsx');
        download(buildXlsx(rep), reportFileName(meta, 'xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } else {
        const { buildPdf } = await import('./reportPdf');
        const background = await backgroundFor(rep.rows.flatMap((r) => r.coords));
        let photoImages: Map<string, Uint8Array> | undefined;
        if (rep.extras.photos?.length && withImages) {
          const { pdfPhotoThumbs } = await import('./photoThumbs');
          photoImages = await pdfPhotoThumbs(
            rep.extras.photos.map((p) => p.id),
            (d, t) => setMsg(`A preparar as imagens das fotografias (${d} de ${t})…`),
          );
        }
        imagesDone = photoImages?.size ?? 0;
        download(buildPdf(rep, { background, backgroundAttribution: 'Eixos: Rede Rodoviária Nacional © Infraestruturas de Portugal (CC-BY)', photoImages }), reportFileName(meta, 'pdf'), 'application/pdf');
      }
      const more = [rep.extras.elements ? `${rep.extras.elements.length} elementos` : null, rep.extras.photos ? `${rep.extras.photos.length} fotografias${fmt === 'pdf' && withImages ? ` (${imagesDone} com imagem)` : ''}` : null, rep.extras.progressive ? 'progressiva' : null, rep.extras.history ? `${rep.extras.history.length} entradas de histórico` : null].filter(Boolean);
      setMsg(`Relatório ${fmt === 'pdf' ? 'PDF' : 'Excel'} gerado com ${rep.rows.length} medições${more.length ? ` + ${more.join(', ')}` : ''}.`);
    } catch (e) {
      setMsg(`Não foi possível gerar o relatório: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded border border-slate-700 p-2">
      <button className="flex w-full items-center text-left text-xs font-semibold text-slate-200" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Relatório (PDF / Excel)
        <span className="ml-auto text-slate-500">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2 text-xs">
          <fieldset>
            <legend className="mb-1 text-slate-400">Tipos (nenhum = todos)</legend>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {KINDS.map((k) => (
                <label key={k} className="flex items-center gap-1 text-slate-200">
                  <input type="checkbox" className="accent-sky-500" checked={kinds.includes(k)} onChange={(e) => setKinds((ks) => (e.target.checked ? [...ks, k] : ks.filter((x) => x !== k)))} />
                  {KIND_LABEL[k]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-slate-400">
            Estrada
            <select value={road} onChange={(e) => setRoad(e.target.value)} className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100">
              <option value="">Todas</option>
              {roads.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          {road && (
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-slate-400">
                PK de
                <input value={pkFrom} onChange={(e) => setPkFrom(e.target.value)} placeholder="ex.: 12+000" className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100" />
              </label>
              <label className="block text-slate-400">
                até
                <input value={pkTo} onChange={(e) => setPkTo(e.target.value)} placeholder="ex.: 14+500" className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100" />
              </label>
              {pkInvalid && <p className="col-span-2 text-red-300">PK inválido (ex.: 12+350).</p>}
              {pkA != null && pkB != null && <p className="col-span-2 text-slate-500">Inclui a progressiva {road} PK {formatPk(Math.min(pkA, pkB))} a {formatPk(Math.max(pkA, pkB))}, com avisos de descontinuidade.</p>}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-slate-400">
              Criadas desde
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100" />
            </label>
            <label className="block text-slate-400">
              até
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-0.5 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100" />
            </label>
          </div>
          <fieldset className="space-y-1">
            <legend className="mb-1 text-slate-400">Incluir também</legend>
            <label className="flex items-center gap-1 text-slate-200">
              <input type="checkbox" className="accent-sky-500" checked={withElements} onChange={(e) => setWithElements(e.target.checked)} /> Inventário de elementos
            </label>
            {withElements && (
              <div className="ml-4 space-y-1">
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {elementCats.map((c) => (
                    <label key={c} className="flex items-center gap-1 text-slate-300">
                      <input type="checkbox" className="accent-sky-500" checked={cats.includes(c)} onChange={(e) => setCats((xs) => (e.target.checked ? [...xs, c] : xs.filter((x) => x !== c)))} />
                      {c}
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {(Object.keys(STATE_LABEL) as ElementState[]).map((k) => (
                    <label key={k} className="flex items-center gap-1 text-slate-300">
                      <input type="checkbox" className="accent-sky-500" checked={states.includes(k)} onChange={(e) => setStates((xs) => (e.target.checked ? [...xs, k] : xs.filter((x) => x !== k)))} />
                      {STATE_LABEL[k]}
                    </label>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500">Nenhuma categoria/estado marcado = todos.</p>
              </div>
            )}
            <label className="flex items-center gap-1 text-slate-200">
              <input type="checkbox" className="accent-sky-500" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} /> Fotografias
            </label>
            <label className="flex items-center gap-1 text-slate-200">
              <input type="checkbox" className="accent-sky-500" checked={withHistory} onChange={(e) => setWithHistory(e.target.checked)} /> Histórico de alterações
            </label>
            {withPhotos && (
              <label className="ml-5 flex items-center gap-1 text-slate-300">
                <input type="checkbox" className="accent-sky-500" checked={withImages} onChange={(e) => setWithImages(e.target.checked)} /> Imagens no PDF (miniaturas, até {PDF_PHOTO_LIMIT})
              </label>
            )}
          </fieldset>
          <p className="text-slate-400">
            {count} medições do projeto ativo incluídas{photoInfo ? ` · ${photoInfo.included} fotografia(s)` : ''}.
          </p>
          {photoInfo?.note && <p className="text-amber-300">{photoInfo.note}</p>}
          <div className="flex flex-wrap gap-2">
            <button disabled={!!busy || pkInvalid || (count === 0 && !withElements && !withPhotos)} onClick={() => void generate('pdf')} className="rounded bg-sky-700 px-2.5 py-1 text-white hover:bg-sky-600 disabled:opacity-40">
              {busy === 'pdf' ? 'A gerar…' : 'Descarregar PDF'}
            </button>
            <button disabled={!!busy || pkInvalid || (count === 0 && !withElements && !withPhotos)} onClick={() => void generate('xlsx')} className="rounded bg-emerald-700 px-2.5 py-1 text-white hover:bg-emerald-600 disabled:opacity-40">
              {busy === 'xlsx' ? 'A gerar…' : 'Descarregar Excel'}
            </button>
            <button disabled={!!busy || count === 0 || pkInvalid} onClick={downloadCsv} className="rounded border border-slate-600 px-2.5 py-1 text-slate-100 hover:bg-slate-700 disabled:opacity-40">
              CSV
            </button>
            <button disabled={!!busy || pkInvalid || (count === 0 && !withElements && !withPhotos)} onClick={() => void downloadGpkg()} aria-label="GeoPackage" className="rounded border border-slate-600 px-2.5 py-1 text-slate-100 hover:bg-slate-700 disabled:opacity-40" title="Para SIG (QGIS, ArcGIS Pro…): medições e, se marcados, elementos e fotografias, em WGS84">
              {busy === 'gpkg' ? 'A gerar…' : 'GeoPackage'}
            </button>
          </div>
          {msg && <p className="text-slate-300">{msg}</p>}
          <p className="text-[11px] text-slate-500">Gerado neste dispositivo (funciona sem rede). Identifica projeto, utilizador, data e unidades. O GeoPackage abre no QGIS e no ArcGIS Pro (WGS84).</p>
        </div>
      )}
    </div>
  );
}
