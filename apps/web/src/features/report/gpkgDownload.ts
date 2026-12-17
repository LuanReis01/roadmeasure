/** Carregado a pedido (botão "GeoPackage"): o sql.js (WASM) não entra no arranque da aplicação. */
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { loadSql } from '../arcgis/gpkg';
import { reportLayers, writeGeoPackage, type ReportGpkgInput } from './gpkgExport';

export async function buildReportGpkg(input: ReportGpkgInput) {
  const SQL = await loadSql(wasmUrl);
  const layers = reportLayers(input);
  return { bytes: writeGeoPackage(SQL, layers, input.info), layers };
}
