import { useState } from 'react';
import { formatLength, type FeatureLike } from '@roadmeasure/geo';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { readImportFile } from '../features/pk/fileImport';
import { loadSql, readGeoPackage } from '../features/arcgis/gpkg';
import { guessRoadField, prepareAxes, toCreateRoutesInput, type PreparedAxes } from '../features/arcgis/axisPrep';
import type { PocMap } from './pocMap';

const btn = 'rounded border border-slate-600 px-2 py-1 text-slate-100 hover:bg-slate-700 disabled:opacity-40';

interface Loaded {
  name: string;
  format: string;
  features: FeatureLike[];
  fields: string[];
  note?: string;
}

async function readAny(file: File): Promise<Loaded> {
  if (file.name.toLowerCase().endsWith('.gpkg')) {
    const SQL = await loadSql(wasmUrl);
    const layers = readGeoPackage(SQL, new Uint8Array(await file.arrayBuffer()));
    if (!layers.length) throw new Error('GeoPackage sem tabelas de entidades.');
    const features = layers.flatMap((l) => l.features);
    const fields = [...new Set(features.slice(0, 2000).flatMap((f) => Object.keys(f.properties ?? {})))];
    return {
      name: file.name,
      format: 'GeoPackage',
      features,
      fields,
      note: layers.map((l) => `${l.table}: ${l.features.length} entidades, ${l.geometryType}, EPSG:${l.epsg}`).join(' · '),
    };
  }
  const src = await readImportFile(file); // GeoJSON (WGS84/PT-TM06), Shapefile ZIP (.prj), KML — reutiliza o módulo existente
  if (src.kind !== 'features') throw new Error('Para eixos use GeoJSON, Shapefile (ZIP) ou GeoPackage.');
  return { name: file.name, format: src.format, features: src.features, fields: src.fields, note: src.note };
}

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/geo+json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Importação de eixos (GeoJSON, Shapefile, GeoPackage) e preparação para os dois motores. */
export default function ImportAxes({ poc }: { poc: () => PocMap | null }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [field, setField] = useState('');
  const [prep, setPrep] = useState<PreparedAxes | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = (l: Loaded, f: string) => {
    setField(f);
    const p = prepareAxes(l.features, f);
    setPrep(p);
    poc()?.showImported(p.roadLines);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setErr(null);
    setBusy(true);
    try {
      const l = await readAny(file);
      setLoaded(l);
      const f = guessRoadField(l.fields) ?? l.fields[0] ?? '';
      if (f) apply(l, f);
      else setPrep(null);
    } catch (e) {
      setErr((e as Error).message);
      setLoaded(null);
      setPrep(null);
    }
    setBusy(false);
  };

  return (
    <section>
      <h2 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Importar eixos (dados rodoviários)</h2>
      <input
        type="file"
        accept=".gpkg,.geojson,.json,.zip"
        aria-label="Ficheiro de eixos"
        disabled={busy}
        onChange={(e) => void onFile(e.target.files?.[0])}
        className="w-full text-[11px] file:mr-2 file:rounded file:border file:border-slate-600 file:bg-slate-800 file:px-2 file:py-1 file:text-slate-100"
      />
      <p className="mt-1 text-slate-500">GeoPackage, GeoJSON (WGS84 ou PT-TM06) ou Shapefile em ZIP (.shp/.dbf/.prj).</p>
      {err && <p className="text-red-300">{err}</p>}
      {loaded && (
        <div className="mt-2 space-y-1 rounded border border-pink-800 p-2" data-testid="import-summary">
          <p>
            {loaded.format}: {loaded.features.length} entidades
          </p>
          {loaded.note && <p className="text-slate-400">{loaded.note}</p>}
          <label className="flex items-center gap-1.5">
            Campo da estrada
            <select value={field} onChange={(e) => apply(loaded, e.target.value)} className="flex-1 rounded border border-slate-600 bg-slate-800 px-1 py-0.5">
              {loaded.fields.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          {prep && (
            <>
              <p>
                {prep.summary.length} estradas · ignoradas: {prep.skipped.noRoad} sem designação, {prep.skipped.notLine} não lineares
              </p>
              <ul className="max-h-32 overflow-y-auto text-slate-300">
                {prep.summary.slice(0, 200).map((s) => (
                  <li key={s.road}>
                    {s.road}: {formatLength(s.lengthM)} · {s.parts} partes → {s.chains} cadeias, {s.primaryAxes} eixos principais
                  </li>
                ))}
              </ul>
              <button className={btn} disabled={!prep.summary.length} onClick={() => download(JSON.stringify(toCreateRoutesInput(prep.roadLines)), 'eixos-create-routes.geojson')}>
                Exportar para ArcGIS Pro (ROUTE_ID)
              </button>
              <p className="text-slate-500">Sem PK: as medidas só existem depois de calibrar com referências observadas.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
