import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CRS_LIST, crsByEpsg, csvToFeatures, detectFields, extractPkData, formatPk, parsePkValue, type FieldMapping, type PkQuality, type PkUnit } from '@roadmeasure/geo';
import { ACCEPT, MAX_FILE_MB, readImportFile, withOptions, type ImportSource } from './fileImport';
import { MAX_AXES, compareVersions, parseRoadList, planImport, rankCrs, roadFieldByValues, sha256, type Bbox } from './importPlan';
import { pkDb, saveDataset, type PkAxisRow, type PkDataset, type PkMarkerRow } from './db';
import { usePkStore } from './pkStore';
import { createReference } from './refsDb';
import { setUserName, userName } from './identity';
import { useMapStore } from '../../store/mapStore';
import { hideImportPreview, showImportPreview } from '../../map/importPreviewLayer';

const FIELD_LABELS: { key: keyof FieldMapping; label: string; for: 'table' | 'features' | 'both' }[] = [
  { key: 'road', label: 'Estrada', for: 'both' },
  { key: 'pk', label: 'PK (marcos)', for: 'both' },
  { key: 'pkStart', label: 'PK inicial (eixos)', for: 'features' },
  { key: 'pkEnd', label: 'PK final (eixos)', for: 'features' },
  { key: 'section', label: 'Troço ou sublanço', for: 'features' },
  { key: 'direction', label: 'Sentido', for: 'features' },
  { key: 'lat', label: 'Latitude (WGS84)', for: 'table' },
  { key: 'lon', label: 'Longitude (WGS84)', for: 'table' },
  { key: 'x', label: 'X / M (metros)', for: 'table' },
  { key: 'y', label: 'Y / P (metros)', for: 'table' },
];

const input = 'w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100 focus:border-sky-500 focus:outline-none pointer-coarse:py-2';
const box = 'min-w-0 rounded border border-slate-700 p-3';
const legend = 'px-1 text-xs uppercase tracking-wider text-slate-400';
const pct = (v: number) => `${Math.round(v * 100)} %`;
const int = (v: number) => v.toLocaleString('pt-PT');

/** Associação inicial dos campos (num DXF, o PK costuma estar nos textos e o troço na camada). */
function initialMapping(src: ImportSource): FieldMapping {
  if (src.kind === 'table') return detectFields(src.table.headers);
  const m = detectFields(src.fields);
  // sem um nome de campo conhecido: o que tiver mais valores com forma de estrada (A25, EN 16, ER101…)
  if (!m.road) m.road = roadFieldByValues(src.features, src.fields);
  if (src.format !== 'DXF') return m;
  const hasPk = src.raw.some(({ feature: f }) => /^\D*\d+\+\d/.test(String(f.properties?.texto ?? '')) && parsePkValue(String(f.properties!.texto), 'km') !== null);
  return { ...m, section: 'layer', ...(hasPk ? { pk: 'texto' } : {}) };
}

/**
 * Importação de eixos e PK. `target`:
 * - 'dataset' (por defeito): conjunto de marcos/eixos importados, classificado como oficial ou não oficial;
 * - 'refs': os pontos entram na base própria de referências OBSERVADAS (por validar, com histórico).
 */
export default function ImportDialog({ onClose, target = 'dataset' }: { onClose: () => void; target?: 'dataset' | 'refs' }) {
  const [refUser, setRefUser] = useState(userName());
  const refresh = usePkStore((s) => s.refresh);
  const datasets = usePkStore((s) => s.datasets);
  const engine = usePkStore((s) => s.engine);
  const map = useMapStore((s) => s.map);
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<ImportSource | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<FieldMapping>({});
  const [pkUnit, setPkUnit] = useState<PkUnit>('km');
  const [useM, setUseM] = useState(false);
  const [defaultRoad, setDefaultRoad] = useState('');
  const [csvEpsg, setCsvEpsg] = useState(3763);
  const [crsOk, setCrsOk] = useState(false);
  const [onlyRoads, setOnlyRoads] = useState('');
  const [zone, setZone] = useState<Bbox | null>(null);
  const [onMap, setOnMap] = useState(false);
  const [stored, setStored] = useState<{ axes: PkAxisRow[]; markers: PkMarkerRow[] }>({ axes: [], markers: [] });
  const [hash, setHash] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [classification, setClassification] = useState<Exclude<PkQuality, 'manual' | 'observado'>>('nao-oficial');
  const [entity, setEntity] = useState('');
  const [reference, setReference] = useState('');
  const [license, setLicense] = useState('');
  const [sourceDate, setSourceDate] = useState('');
  const [replaces, setReplaces] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (target === 'dataset') void Promise.all([pkDb.axes.toArray(), pkDb.markers.toArray()]).then(([axes, markers]) => setStored({ axes, markers }));
  }, [target]);
  useEffect(
    () => () => {
      if (map) hideImportPreview(map);
    },
    [map],
  );

  async function onFile(f: File | undefined) {
    if (!f) return;
    setFile(f);
    setSource(null);
    setReadError(null);
    setReading(true);
    setCrsOk(false);
    setZone(null);
    setHash(null);
    try {
      const src = await readImportFile(f);
      setSource(src);
      setMapping(initialMapping(src));
      setUseM(src.kind === 'features' && src.hasM);
      setName(f.name.replace(/\.[^.]+$/, ''));
      setHash(await sha256(f));
    } catch (e) {
      setReadError((e as Error).message);
    } finally {
      setReading(false);
    }
  }

  const features = source?.kind === 'features' ? source : null;
  const fields = source ? (source.kind === 'table' ? source.table.headers : source.fields) : [];
  const examples = useMemo(() => {
    const m = new Map<string, string>();
    if (!source) return m;
    const rows = source.kind === 'table' ? source.table.rows.slice(0, 50).map((r) => Object.fromEntries(source.table.headers.map((h, i) => [h, r[i]]))) : source.features.slice(0, 200).map((f) => f.properties ?? {});
    for (const r of rows) for (const [k, v] of Object.entries(r)) if (!m.has(k) && v !== null && v !== undefined && typeof v !== 'object' && String(v).trim()) m.set(k, String(v).trim().slice(0, 24));
    return m;
  }, [source]);
  const csvMetric = source?.kind === 'table' && !(mapping.lat && mapping.lon);
  const crsRank = useMemo(() => (features && !features.crsDeclared && engine ? rankCrs(features, engine.rrn.index) : []), [features, engine]);

  const extracted = useMemo(() => {
    if (!source) return null;
    const opts = { mapping, pkUnit, defaultRoad: defaultRoad.trim() || undefined, plainAxes: target === 'dataset', useM };
    if (source.kind === 'table') {
      const { features: fs, issues } = csvToFeatures(source.table, mapping, csvEpsg);
      const r = extractPkData(fs, opts);
      // numeração CSV: linha do ficheiro = índice + 2 (cabeçalho)
      const extra = r.issues.map((i) => ({ item: i.item + 1, message: i.message })).filter((i) => !issues.some((x) => x.item === i.item));
      return { ...r, issues: [...issues, ...extra].sort((a, b) => a.item - b.item), itemLabel: 'linha' };
    }
    return { ...extractPkData(source.features, opts), itemLabel: 'elemento' };
  }, [source, mapping, pkUnit, defaultRoad, csvEpsg, useM, target]);

  const plan = useMemo(
    () => extracted && planImport(extracted, { roads: parseRoadList(onlyRoads), zone, datasets, storedAxes: stored.axes, storedMarkers: stored.markers }),
    [extracted, onlyRoads, zone, datasets, stored],
  );

  const sameFile = hash ? datasets.find((d) => d.fileHash === hash) : undefined;
  const previous = datasets.find((d) => d.id === replaces);
  const total = (plan?.markers.length ?? 0) + (plan?.axes.length ?? 0);
  const needsCrs = !!features && !features.crsDeclared;

  /** Motivo por que ainda não se pode importar ('' = pode). */
  const blocked = (() => {
    if (!plan) return '';
    if (needsCrs && (features.epsg === null || !crsOk)) return 'Confirme o sistema de coordenadas (ponto 3).';
    if (target === 'refs') {
      if (!plan.markers.length) return 'Não há pontos com PK para importar.';
      return refUser.trim() ? '' : 'Indique o utilizador responsável.';
    }
    if (!total) return mapping.road || defaultRoad.trim() ? 'Não há nada para importar: verifique os campos.' : 'Indique o campo com o nome da estrada (ponto 2).';
    if (plan.axes.length > MAX_AXES) return `São ${int(plan.axes.length)} eixos (máximo ${int(MAX_AXES)}). Filtre por estrada ou por zona.`;
    if (!name.trim()) return 'Dê um nome ao conjunto.';
    return classification !== 'oficial' || (entity.trim() && reference.trim()) ? '' : 'Indique a entidade e a referência da autorização.';
  })();
  const canSave = !!plan && !saving && !blocked;

  function viewOnMap() {
    if (!map || !plan) return;
    showImportPreview(map, plan.axes, plan.markers);
    if (plan.bbox) map.fitBounds([[plan.bbox[0], plan.bbox[1]], [plan.bbox[2], plan.bbox[3]]], { padding: 50, maxZoom: 16, duration: 800 });
    setOnMap(true);
  }
  const backFromMap = () => {
    if (map) hideImportPreview(map);
    setOnMap(false);
  };

  async function save() {
    if (!plan || !canSave) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (target === 'refs') {
        setUserName(refUser);
        const now = new Date().toISOString();
        for (const m of plan.markers)
          await createReference({
            road: m.road,
            pk: m.pk,
            lon: m.lonLat[0],
            lat: m.lonLat[1],
            accuracy: null,
            direction: null,
            heading: null,
            coordSource: 'importada',
            observedIn: 'outro',
            user: refUser.trim(),
            notes: `Importada de ${file?.name ?? 'ficheiro'}${notes.trim() ? ' — ' + notes.trim() : ''}`,
            observedAt: now,
          });
      } else {
        const ds: PkDataset = {
          id: crypto.randomUUID(),
          name: name.trim(),
          classification,
          entity: entity.trim(),
          reference: reference.trim(),
          notes: notes.trim(),
          fileName: file?.name ?? '',
          importedAt: new Date().toISOString(),
          markerCount: plan.markers.length,
          axisCount: plan.axes.length,
          enabled: true,
          format: source!.format,
          license: license.trim(),
          epsg: features ? features.epsg : csvMetric ? csvEpsg : 4326,
          crsDeclared: features?.crsDeclared ?? false,
          sourceDate: sourceDate || null,
          version: previous ? (previous.version ?? 1) + 1 : 1,
          replaces: replaces || null,
          bbox: plan.bbox,
          roads: plan.roads.map((r) => r.road),
          axesWithPk: plan.axes.filter((a) => a.pkStart !== null).length,
          lengthM: plan.lengthM,
          fileHash: hash ?? undefined,
          fileSize: file?.size,
          importedBy: userName(),
          warnings: features?.warnings ?? [],
          preferred: previous?.preferred ?? false,
        };
        await saveDataset(
          ds,
          plan.markers.map((m) => ({ road: m.road, pk: m.pk, lon: m.lonLat[0], lat: m.lonLat[1], attrs: m.attrs })),
          plan.axes.map((a) => ({ road: a.road, pkStart: a.pkStart, pkEnd: a.pkEnd, coords: a.coords, calib: a.calib, section: a.section, direction: a.direction, attrs: a.attrs })),
          file,
        );
      }
      await refresh();
      onClose();
    } catch (e) {
      setSaveError((e as Error).name === 'QuotaExceededError' ? 'Não há espaço livre neste dispositivo para guardar o conjunto.' : (e as Error).message);
      setSaving(false);
    }
  }

  // no telemóvel o painel lateral tapa o mapa: esconde-se (sem o desmontar) enquanto se vê a pré-visualização
  useEffect(() => {
    if (!onMap) return;
    document.body.dataset.importPreview = '1';
    return () => void delete document.body.dataset.importPreview;
  }, [onMap]);

  // desenhada no topo da página: dentro do painel lateral ficaria cortada por ele
  if (onMap)
    return createPortal(
      <div className="fixed inset-x-2 bottom-[calc(2.5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md flex-col gap-2 rounded-lg border border-pink-600 bg-slate-900 p-3 text-sm text-slate-100 shadow-xl">
        <p>
          A cor-de-rosa: {int(plan?.axes.length ?? 0)} eixos e {int(plan?.markers.length ?? 0)} marcos do ficheiro. Devem cair em cima das estradas.
        </p>
        <div className="flex flex-wrap gap-2">
          <button className="rounded bg-sky-600 px-3 py-2 text-white hover:bg-sky-500" onClick={backFromMap}>
            Voltar à importação
          </button>
          {target === 'dataset' && (
            <button
              className="rounded border border-slate-600 px-3 py-2 hover:bg-slate-800"
              onClick={() => {
                const b = map!.getBounds();
                setZone([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
                backFromMap();
              }}
            >
              Importar só esta zona
            </button>
          )}
        </div>
      </div>,
      document.body,
    );

  const crs = crsByEpsg(features ? features.epsg : csvMetric ? csvEpsg : 4326);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" role="dialog" aria-modal="true" aria-label="Importar eixos e PK">
      <div className="flex max-h-full w-full max-w-2xl flex-col rounded border border-slate-600 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center border-b border-slate-700 px-4 py-2">
          <h2 className="font-semibold">Importar eixos e PK</h2>
          <button onClick={onClose} className="ml-auto px-2 text-xl leading-none text-slate-400 hover:text-slate-100" aria-label="Fechar">
            ×
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-4 py-3 text-sm">
          <fieldset className={box}>
            <legend className={legend}>1. Ficheiro</legend>
            <p className="mb-2 text-xs text-slate-400">GeoPackage, GeoJSON, Shapefile (num ZIP), DXF, KML ou CSV, até {MAX_FILE_MB} MB. Os dados ficam só neste dispositivo, até decidir partilhá-los com um projeto.</p>
            <input type="file" accept={ACCEPT} onChange={(e) => void onFile(e.target.files?.[0])} className="w-full text-sm text-slate-300 file:mr-3 file:rounded file:border-0 file:bg-sky-700 file:px-3 file:py-1.5 file:text-white" />
            {reading && <p className="mt-2 text-slate-400">A ler o ficheiro…</p>}
            {readError && <p className="mt-2 text-red-400">{readError}</p>}
            {source && (
              <p className="mt-2 text-xs text-slate-400">
                {source.format} · {source.kind === 'table' ? `${int(source.table.rows.length)} linhas` : `${int(source.raw.length)} elementos`}
              </p>
            )}
            {sameFile && (
              <p className="mt-2 text-xs text-amber-300">
                Este ficheiro já foi importado: "{sameFile.name}", em {new Date(sameFile.importedAt).toLocaleDateString('pt-PT')}.
              </p>
            )}
            {features && features.layers.length > 1 && (
              <div className="mt-2">
                <span className="text-xs text-slate-400">Camadas a importar</span>
                <div className="max-h-32 overflow-y-auto">
                  {features.layers.map((l) => (
                    <label key={l.name} className="flex items-center gap-2 py-0.5">
                      <input
                        type="checkbox"
                        className="accent-sky-500"
                        checked={features.selected.includes(l.name)}
                        onChange={(e) => setSource(withOptions(features, { selected: e.target.checked ? [...features.selected, l.name] : features.selected.filter((x) => x !== l.name) }))}
                      />
                      <span className="min-w-0 truncate">{l.name}</span>
                      <span className="text-xs text-slate-400">{int(l.count)}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </fieldset>

          {source && (
            <>
              <fieldset className={box}>
                <legend className={legend}>2. Campos</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {FIELD_LABELS.filter((f) => f.for === 'both' || f.for === source.kind).map((f) => (
                    <label key={f.key} className="block min-w-0">
                      <span className="text-xs text-slate-400">{f.label}</span>
                      <select className={input} value={mapping[f.key] ?? ''} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || undefined })}>
                        <option value="">—</option>
                        {fields.map((h) => (
                          <option key={h} value={h}>
                            {h}
                            {examples.get(h) ? ` (ex.: ${examples.get(h)})` : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <label className="block min-w-0">
                    <span className="text-xs text-slate-400">Unidade de PK sem "+"</span>
                    <select className={input} value={pkUnit} onChange={(e) => setPkUnit(e.target.value as PkUnit)}>
                      <option value="km">quilómetros (100,25 = 100+250)</option>
                      <option value="m">metros (100250 = 100+250)</option>
                    </select>
                  </label>
                  {!mapping.road && (
                    <label className="block min-w-0">
                      <span className="text-xs text-slate-400">Estrada (para todo o ficheiro)</span>
                      <input className={input} value={defaultRoad} onChange={(e) => setDefaultRoad(e.target.value)} placeholder="ex.: A1" />
                    </label>
                  )}
                </div>
                {features?.hasM && (
                  <label className="mt-2 flex items-start gap-2">
                    <input type="checkbox" className="mt-1 accent-sky-500" checked={useM} onChange={(e) => setUseM(e.target.checked)} />
                    <span>Usar como PK os valores M gravados nos vértices das linhas</span>
                  </label>
                )}
                {target === 'dataset' && (
                  <label className="mt-2 block">
                    <span className="text-xs text-slate-400">Importar só estas estradas (opcional)</span>
                    <input className={input} value={onlyRoads} onChange={(e) => setOnlyRoads(e.target.value)} placeholder="ex.: A25, A24" />
                  </label>
                )}
                {zone && (
                  <p className="mt-2 text-xs text-sky-300">
                    Só a zona escolhida no mapa.{' '}
                    <button className="underline" onClick={() => setZone(null)}>
                      Importar tudo
                    </button>
                  </p>
                )}
              </fieldset>

              <fieldset className={box}>
                <legend className={legend}>3. Sistema de coordenadas</legend>
                {features?.warnings.map((w) => (
                  <p key={w} className="mb-1 text-xs text-amber-300">
                    {w}
                  </p>
                ))}
                {features?.crsDeclared ? (
                  <p>
                    {[...new Set(features.layers.map((l) => l.epsg))].map((e) => `${crsByEpsg(e)?.name} (EPSG:${e})`).join('; ')} <span className="text-xs text-slate-400">— indicado no ficheiro</span>
                  </p>
                ) : features || csvMetric ? (
                  <select
                    className={input}
                    aria-label="Sistema de coordenadas"
                    value={features ? (features.epsg ?? '') : csvEpsg}
                    onChange={(e) => {
                      const v = Number(e.target.value) || null;
                      setCrsOk(false);
                      if (features) setSource(withOptions(features, { epsg: v }));
                      else if (v) setCsvEpsg(v);
                    }}
                  >
                    {features && <option value="">— escolher —</option>}
                    {(features && crsRank.length ? crsRank.map((r) => r.crs) : CRS_LIST.filter((c) => !c.geographic || features)).map((c) => (
                      <option key={c.epsg} value={c.epsg}>
                        {c.name} · EPSG:{c.epsg}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p>WGS84 — latitude e longitude</p>
                )}
                {crsRank.length > 0 && (
                  <p className="mt-1 text-xs text-slate-400">
                    Posições a menos de 30 m de uma estrada nacional:{' '}
                    {crsRank
                      .slice(0, 4)
                      .map((r) => `EPSG:${r.crs.epsg} ${pct(r.near)}`)
                      .join(' · ')}
                    .
                  </p>
                )}
                {needsCrs && engine && !crsRank.length && (
                  <p className="mt-1 text-xs text-amber-300">Nenhum sistema conhecido põe estas coordenadas em Portugal. Peça o sistema de coordenadas a quem forneceu o ficheiro.</p>
                )}
                {crs && crs.errorM > 0 && <p className="mt-1 text-xs text-amber-300">Sistema antigo: a conversão acrescenta um erro de cerca de {crs.errorM} m.</p>}
                <button className="mt-2 w-full rounded border border-pink-600 py-2 text-pink-200 hover:bg-pink-950/50 disabled:opacity-40" disabled={!total || !map} onClick={viewOnMap}>
                  Ver no mapa
                </button>
                {needsCrs && (
                  <label className="mt-2 flex items-start gap-2">
                    <input type="checkbox" className="mt-1 accent-sky-500" checked={crsOk} disabled={features.epsg === null} onChange={(e) => setCrsOk(e.target.checked)} />
                    <span>Vi no mapa e os elementos estão no sítio certo.</span>
                  </label>
                )}
              </fieldset>

              {plan && extracted && (
                <fieldset className={box}>
                  <legend className={legend}>4. Verificação</legend>
                  <p>
                    <b>{int(plan.markers.length)}</b> marcos · <b>{int(plan.axes.length)}</b> eixos
                    {plan.axes.length > 0 && ` (${int(plan.axes.filter((a) => a.pkStart !== null).length)} com PK), ${int(Math.round(plan.lengthM / 100) / 10)} km`} ·{' '}
                    <span className={extracted.issues.length ? 'text-amber-300' : ''}>{int(extracted.issues.length)} rejeitados</span>
                  </p>
                  {plan.axes.some((a) => a.pkStart === null) && <p className="mt-1 text-xs text-slate-400">Os eixos sem PK mostram a estrada, mas não dão PK.</p>}
                  {plan.repeated > 0 && <p className="mt-1 text-xs text-amber-300">{int(plan.repeated)} repetidos no ficheiro: ficam só uma vez.</p>}
                  {plan.conflicting > 0 && <p className="mt-1 text-xs text-amber-300">{int(plan.conflicting)} eixos iguais com PK diferentes. Confirme qual está certo.</p>}
                  {plan.existing.map((x) => (
                    <p key={x.dataset} className="mt-1 text-xs text-amber-300">
                      {int(x.count)} já existem em "{x.dataset}".
                    </p>
                  ))}
                  {plan.roads.length > 0 && (
                    <ul className="mt-2 grid max-h-28 grid-cols-1 gap-x-4 overflow-y-auto text-xs text-slate-400 sm:grid-cols-2">
                      {plan.roads.slice(0, 60).map((v) => (
                        <li key={v.road}>
                          <b className="text-slate-200">{v.road}</b>: {v.markers ? `${v.markers} marcos, ` : ''}
                          {v.axes ? `${v.axes} eixos, ` : ''}
                          {v.pkMin !== null ? `PK ${formatPk(v.pkMin)} – ${formatPk(v.pkMax!)}` : 'sem PK'}
                        </li>
                      ))}
                    </ul>
                  )}
                  {extracted.issues.length > 0 && (
                    <ul className="mt-2 max-h-24 overflow-y-auto text-xs text-amber-300/90">
                      {extracted.issues.slice(0, 50).map((i, k) => (
                        <li key={k}>
                          {extracted.itemLabel} {i.item}: {i.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </fieldset>
              )}

              {target === 'refs' ? (
                <fieldset className="rounded border border-cyan-800 p-3">
                  <legend className="px-1 text-xs uppercase tracking-wider text-cyan-300">5. Referências observadas</legend>
                  <p className="text-xs text-slate-400">
                    Os {plan?.markers.length ?? 0} pontos entram na base própria como referências <b>por validar</b>, com histórico.
                  </p>
                  <label className="mt-2 block">
                    <span className="text-xs text-slate-400">Utilizador responsável (obrigatório)</span>
                    <input className={input} value={refUser} onChange={(e) => setRefUser(e.target.value)} />
                  </label>
                  <label className="mt-2 block">
                    <span className="text-xs text-slate-400">Observações</span>
                    <input className={input} value={notes} onChange={(e) => setNotes(e.target.value)} />
                  </label>
                </fieldset>
              ) : (
                <fieldset className={box}>
                  <legend className={legend}>5. Origem dos dados</legend>
                  <label className="block">
                    <span className="text-xs text-slate-400">Nome do conjunto</span>
                    <input className={input} value={name} onChange={(e) => setName(e.target.value)} />
                  </label>
                  <div className="mt-2 space-y-1">
                    <label className="flex gap-2">
                      <input type="radio" checked={classification === 'nao-oficial'} onChange={() => setClassification('nao-oficial')} className="accent-sky-500" />
                      <span>
                        Não oficial <span className="text-xs text-slate-400">— dados de trabalho, exemplos ou origem não confirmada</span>
                      </span>
                    </label>
                    <label className="flex gap-2">
                      <input type="radio" checked={classification === 'oficial'} onChange={() => setClassification('oficial')} className="accent-sky-500" />
                      <span>
                        Oficial <span className="text-xs text-slate-400">— cedidos pela concessionária ou entidade gestora, com autorização</span>
                      </span>
                    </label>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block min-w-0">
                      <span className="text-xs text-slate-400">Entidade{classification === 'oficial' ? ' (obrigatório)' : ''}</span>
                      <input className={input} value={entity} onChange={(e) => setEntity(e.target.value)} placeholder="ex.: Ascendi" />
                    </label>
                    <label className="block min-w-0">
                      <span className="text-xs text-slate-400">{classification === 'oficial' ? 'Referência da autorização (obrigatório)' : 'Projeto ou ligação de origem'}</span>
                      <input className={input} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="ex.: ofício / contrato n.º" />
                    </label>
                    <label className="block min-w-0">
                      <span className="text-xs text-slate-400">Licença ou condições de uso</span>
                      <input className={input} value={license} onChange={(e) => setLicense(e.target.value)} placeholder="ex.: uso interno" />
                    </label>
                    <label className="block min-w-0">
                      <span className="text-xs text-slate-400">Data dos dados</span>
                      <input type="date" className={input} value={sourceDate} onChange={(e) => setSourceDate(e.target.value)} />
                    </label>
                  </div>
                  {datasets.length > 0 && (
                    <label className="mt-2 block">
                      <span className="text-xs text-slate-400">É uma versão nova de</span>
                      <select className={input} value={replaces} onChange={(e) => setReplaces(e.target.value)}>
                        <option value="">— conjunto novo —</option>
                        {datasets.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} (versão {d.version ?? 1})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {previous && plan && (
                    <div className="mt-1 text-xs text-slate-300">
                      {compareVersions(previous, { markerCount: plan.markers.length, axisCount: plan.axes.length, lengthM: plan.lengthM, roads: plan.roads.map((r) => r.road) }).map((l) => (
                        <p key={l}>{l}</p>
                      ))}
                      <p className="text-slate-400">A versão anterior fica guardada, desligada.</p>
                    </div>
                  )}
                  <label className="mt-2 block">
                    <span className="text-xs text-slate-400">Observações</span>
                    <input className={input} value={notes} onChange={(e) => setNotes(e.target.value)} />
                  </label>
                </fieldset>
              )}
            </>
          )}
          {saveError && <p className="text-red-400">{saveError}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-700 px-4 py-2">
          {blocked && <span className="mr-auto text-xs text-amber-300">{blocked}</span>}
          <button onClick={onClose} className="rounded px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-700 pointer-coarse:py-2">
            Cancelar
          </button>
          <button onClick={() => void save()} disabled={!canSave} className="rounded bg-sky-600 px-3 py-1.5 text-sm text-white hover:bg-sky-500 disabled:bg-slate-700 disabled:text-slate-500 pointer-coarse:py-2">
            {saving ? 'A importar…' : target === 'refs' ? `Importar ${plan?.markers.length || ''} referências` : `Importar ${total ? int(total) : ''}`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
