import { useMemo, useState } from 'react';
import { csvToFeatures, detectFields, extractPkData, formatPk, type FieldMapping, type PkQuality, type PkUnit } from '@roadmeasure/geo';
import { ACCEPT, readImportFile, type ImportSource } from './fileImport';
import { saveDataset } from './db';
import { usePkStore } from './pkStore';
import { createReference } from './refsDb';
import { setUserName, userName } from './identity';

const FIELD_LABELS: { key: keyof FieldMapping; label: string; for: 'table' | 'features' | 'both' }[] = [
  { key: 'road', label: 'Estrada', for: 'both' },
  { key: 'pk', label: 'PK (marcos)', for: 'both' },
  { key: 'pkStart', label: 'PK inicial (eixos)', for: 'features' },
  { key: 'pkEnd', label: 'PK final (eixos)', for: 'features' },
  { key: 'lat', label: 'Latitude (WGS84)', for: 'table' },
  { key: 'lon', label: 'Longitude (WGS84)', for: 'table' },
  { key: 'x', label: 'X / M (PT-TM06)', for: 'table' },
  { key: 'y', label: 'Y / P (PT-TM06)', for: 'table' },
];

const input = 'w-full rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100 focus:border-sky-500 focus:outline-none';

/**
 * Importação de ficheiros de PK. 	arget:
 * - 'dataset' (por defeito): conjunto de marcos/eixos importados, classificado como oficial ou não oficial;
 * - 'refs': os pontos entram na base própria de referências OBSERVADAS (por validar, com histórico).
 */
export default function ImportDialog({ onClose, target = 'dataset' }: { onClose: () => void; target?: 'dataset' | 'refs' }) {
  const [refUser, setRefUser] = useState(userName());
  const refresh = usePkStore((s) => s.refresh);
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<ImportSource | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<FieldMapping>({});
  const [pkUnit, setPkUnit] = useState<PkUnit>('km');
  const [defaultRoad, setDefaultRoad] = useState('');
  const [name, setName] = useState('');
  const [classification, setClassification] = useState<Exclude<PkQuality, 'manual' | 'observado'>>('nao-oficial');
  const [entity, setEntity] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function onFile(f: File | undefined) {
    if (!f) return;
    setFile(f);
    setSource(null);
    setReadError(null);
    try {
      const src = await readImportFile(f);
      setSource(src);
      setMapping(detectFields(src.kind === 'table' ? src.table.headers : src.fields));
      setName(f.name.replace(/\.[^.]+$/, ''));
    } catch (e) {
      setReadError((e as Error).message);
    }
  }

  const fields = source ? (source.kind === 'table' ? source.table.headers : source.fields) : [];

  const preview = useMemo(() => {
    if (!source) return null;
    const opts = { mapping, pkUnit, defaultRoad: defaultRoad.trim() || undefined };
    if (source.kind === 'table') {
      const { features, issues } = csvToFeatures(source.table, mapping);
      const r = extractPkData(features, opts);
      // numeração CSV: linha do ficheiro = índice + 2 (cabeçalho)
      const extra = r.issues.map((i) => ({ item: i.item + 1, message: i.message })).filter((i) => !issues.some((x) => x.item === i.item));
      return { ...r, issues: [...issues, ...extra].sort((a, b) => a.item - b.item), itemLabel: 'linha' };
    }
    return { ...extractPkData(source.features, opts), itemLabel: 'elemento' };
  }, [source, mapping, pkUnit, defaultRoad]);

  const roads = useMemo(() => {
    const m = new Map<string, { n: number; min: number; max: number }>();
    for (const x of preview?.markers ?? []) {
      const e = m.get(x.road) ?? { n: 0, min: Infinity, max: -Infinity };
      m.set(x.road, { n: e.n + 1, min: Math.min(e.min, x.pk), max: Math.max(e.max, x.pk) });
    }
    return [...m.entries()].slice(0, 12);
  }, [preview]);

  const total = (preview?.markers.length ?? 0) + (preview?.axes.length ?? 0);
  const officialOk = classification !== 'oficial' || (entity.trim() && reference.trim());
  const canSave =
    !!preview && !saving && (target === 'refs' ? (preview?.markers.length ?? 0) > 0 && refUser.trim() !== '' : total > 0 && name.trim() && officialOk);

  async function save() {
    if (!preview || !canSave) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (target === 'refs') {
        setUserName(refUser);
        const now = new Date().toISOString();
        for (const m of preview.markers)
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
        await refresh();
        onClose();
        return;
      }
      await saveDataset(
        {
          id: crypto.randomUUID(),
          name: name.trim(),
          classification,
          entity: entity.trim(),
          reference: reference.trim(),
          notes: notes.trim(),
          fileName: file?.name ?? '',
          importedAt: new Date().toISOString(),
          markerCount: preview.markers.length,
          axisCount: preview.axes.length,
          enabled: true,
        },
        preview.markers.map((m) => ({ road: m.road, pk: m.pk, lon: m.lonLat[0], lat: m.lonLat[1] })),
        preview.axes.map((a) => ({ road: a.road, pkStart: a.pkStart, pkEnd: a.pkEnd, coords: a.coords })),
      );
      await refresh();
      onClose();
    } catch (e) {
      setSaveError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" role="dialog" aria-modal="true" aria-label="Importar dados de PK">
      <div className="flex max-h-full w-full max-w-2xl flex-col rounded border border-slate-600 bg-slate-900 shadow-2xl">
        <div className="flex items-center border-b border-slate-700 px-4 py-2">
          <h2 className="font-semibold text-slate-100">Importar dados de PK</h2>
          <button onClick={onClose} className="ml-auto text-xl leading-none text-slate-400 hover:text-slate-100" aria-label="Fechar">
            ×
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-4 py-3 text-sm">
          <div>
            <p className="mb-2 text-xs text-slate-400">
              Marcos quilométricos (pontos com estrada + PK) ou eixos (linhas com PK inicial e final). Formatos: CSV, GeoJSON, KML ou
              Shapefile (ZIP). Coordenadas em WGS84 ou PT-TM06.
            </p>
            <input type="file" accept={ACCEPT} onChange={(e) => void onFile(e.target.files?.[0])} className="text-sm text-slate-300 file:mr-3 file:rounded file:border-0 file:bg-sky-700 file:px-3 file:py-1.5 file:text-white" />
            {readError && <p className="mt-2 text-red-400">{readError}</p>}
            {source && (
              <p className="mt-2 text-xs text-slate-400">
                {source.format} · {source.kind === 'table' ? `${source.table.rows.length} linhas` : `${source.features.length} elementos`}
                {source.kind === 'features' && source.note ? ` · ${source.note}` : ''}
              </p>
            )}
          </div>

          {source && (
            <>
              <fieldset className="rounded border border-slate-700 p-3">
                <legend className="px-1 text-xs uppercase tracking-wider text-slate-400">Correspondência de campos</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {FIELD_LABELS.filter((f) => f.for === 'both' || f.for === source.kind).map((f) => (
                    <label key={f.key} className="block">
                      <span className="text-xs text-slate-400">{f.label}</span>
                      <select className={input} value={mapping[f.key] ?? ''} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || undefined })}>
                        <option value="">—</option>
                        {fields.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <label className="block">
                    <span className="text-xs text-slate-400">Unidade de PK sem "+"</span>
                    <select className={input} value={pkUnit} onChange={(e) => setPkUnit(e.target.value as PkUnit)}>
                      <option value="km">quilómetros (100,25 = 100+250)</option>
                      <option value="m">metros (100250 = 100+250)</option>
                    </select>
                  </label>
                  {!mapping.road && (
                    <label className="block">
                      <span className="text-xs text-slate-400">Estrada (para todo o ficheiro)</span>
                      <input className={input} value={defaultRoad} onChange={(e) => setDefaultRoad(e.target.value)} placeholder="ex.: A1" />
                    </label>
                  )}
                </div>
              </fieldset>

              {preview && (
                <div className="rounded border border-slate-700 p-3">
                  <div className="text-slate-200">
                    <b>{preview.markers.length}</b> marcos · <b>{preview.axes.length}</b> eixos ·{' '}
                    <span className={preview.issues.length ? 'text-amber-300' : ''}>{preview.issues.length} rejeitados</span>
                  </div>
                  {roads.length > 0 && (
                    <ul className="mt-1 grid grid-cols-2 gap-x-4 text-xs text-slate-400">
                      {roads.map(([r, v]) => (
                        <li key={r}>
                          {r}: {v.n} marcos, PK {formatPk(v.min)} – {formatPk(v.max)}
                        </li>
                      ))}
                    </ul>
                  )}
                  {preview.issues.length > 0 && (
                    <ul className="mt-2 max-h-24 overflow-y-auto text-xs text-amber-300/90">
                      {preview.issues.slice(0, 50).map((i, k) => (
                        <li key={k}>
                          {preview.itemLabel} {i.item}: {i.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {target === 'refs' ? (
                <fieldset className="rounded border border-cyan-800 p-3">
                  <legend className="px-1 text-xs uppercase tracking-wider text-cyan-300">Referências observadas</legend>
                  <p className="text-xs text-slate-400">Os {preview?.markers.length ?? 0} pontos entram na base própria como referências <b>por validar</b>, com histórico. {preview?.axes.length ? `Os ${preview.axes.length} eixos são ignorados (só pontos).` : ''}</p>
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
              <fieldset className="rounded border border-slate-700 p-3">
                <legend className="px-1 text-xs uppercase tracking-wider text-slate-400">Origem dos dados</legend>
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
                      Oficial <span className="text-xs text-slate-400">— cedidos pela entidade gestora, com autorização</span>
                    </span>
                  </label>
                </div>
                {classification === 'oficial' && (
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="text-xs text-slate-400">Entidade (obrigatório)</span>
                      <input className={input} value={entity} onChange={(e) => setEntity(e.target.value)} placeholder="ex.: Infraestruturas de Portugal" />
                    </label>
                    <label className="block">
                      <span className="text-xs text-slate-400">Referência da autorização (obrigatório)</span>
                      <input className={input} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="ex.: ofício / contrato n.º" />
                    </label>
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

        <div className="flex justify-end gap-2 border-t border-slate-700 px-4 py-2">
          <button onClick={onClose} className="rounded px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-700">
            Cancelar
          </button>
          <button onClick={() => void save()} disabled={!canSave} className="rounded bg-sky-600 px-3 py-1.5 text-sm text-white hover:bg-sky-500 disabled:bg-slate-700 disabled:text-slate-500">
            {saving ? 'A importar…' : target === 'refs' ? `Importar ${preview?.markers.length || ''} referências` : `Importar ${total || ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}
