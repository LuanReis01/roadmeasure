/**
 * Importação de dados de PK (independente do formato de ficheiro):
 *  - CSV  → tabela → pontos
 *  - GeoJSON / KML / Shapefile → FeatureCollection (conversão feita na app)
 * Daqui saem marcos (pontos com estrada + PK) e eixos (linhas com PK inicial/final).
 */
import { ptTm06ToLonLat, isPlausiblePtTm06, type LonLat } from './crs';
import { parsePkValue, type PkUnit } from './pk';
import { normalizeRoadRef } from './roads';

// ——————————————— CSV ———————————————

export interface CsvTable {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

/** Parser CSV (RFC 4180): deteta ; , ou tabulação, aspas, CRLF e BOM. */
export function parseCsv(text: string): CsvTable {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const counts = [';', ',', '\t'].map((d) => ({ d, n: firstLine.split(d).length - 1 }));
  const delimiter = counts.sort((a, b) => b.n - a.n)[0].n > 0 ? counts[0].d : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  const headers = (rows.shift() ?? []).map((h) => h.trim());
  return { headers, rows, delimiter };
}

// ——————————————— Deteção de campos ———————————————

export interface FieldMapping {
  road?: string;
  pk?: string;
  pkStart?: string;
  pkEnd?: string;
  lat?: string;
  lon?: string;
  x?: string;
  y?: string;
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const PATTERNS: Record<keyof FieldMapping, RegExp> = {
  road: /^(estrada|road|roadnumber|ref|via|designacao|codestrada|cod|nomeestrada)$/,
  pk: /^(pk|km|pkm|marco|pontoquilometrico|kmpoint|pkvalor|valorpk)$/,
  pkStart: /^(pkini|pkinicio|pkinicial|pki|kmini|kminicio|pkstart|frompk|pkde)$/,
  pkEnd: /^(pkfim|pkfinal|pkf|kmfim|kmfinal|pkend|topk|pkate)$/,
  lat: /^(lat|latitude|y_wgs84|ywgs84)$/,
  lon: /^(lon|lng|long|longitude|x_wgs84|xwgs84)$/,
  x: /^(x|xtm06|xpttm06|coordx|este|easting)$/,
  y: /^(y|ytm06|ypttm06|coordy|norte|northing)$/,
};

/** Sugere o mapeamento de colunas/propriedades a partir dos nomes. */
export function detectFields(names: string[]): FieldMapping {
  const out: FieldMapping = {};
  for (const key of Object.keys(PATTERNS) as (keyof FieldMapping)[]) {
    const hit = names.find((n) => PATTERNS[key].test(norm(n)));
    if (hit) out[key] = hit;
  }
  return out;
}

// ——————————————— Extração ———————————————

export interface ImportedMarker {
  road: string;
  pk: number;
  lonLat: LonLat;
  attrs?: Record<string, unknown>;
}

export interface ImportedAxis {
  road: string;
  pkStart: number;
  pkEnd: number;
  coords: LonLat[];
}

export interface ImportIssue {
  item: number;
  message: string;
}

export interface ExtractResult {
  markers: ImportedMarker[];
  axes: ImportedAxis[];
  issues: ImportIssue[];
}

export interface ExtractOptions {
  mapping: FieldMapping;
  pkUnit: PkUnit;
  /** Estrada usada quando o ficheiro não tem coluna de estrada. */
  defaultRoad?: string;
}

type Geometry =
  | { type: 'Point'; coordinates: number[] }
  | { type: 'MultiPoint'; coordinates: number[][] }
  | { type: 'LineString'; coordinates: number[][] }
  | { type: 'MultiLineString'; coordinates: number[][][] }
  | { type: string; coordinates?: unknown };

export interface FeatureLike {
  type: 'Feature';
  geometry: Geometry | null;
  properties: Record<string, unknown> | null;
}

function validLonLat(c: number[] | undefined): c is number[] {
  return !!c && Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;
}

function readRoad(props: Record<string, unknown>, o: ExtractOptions): string | null {
  const raw = o.mapping.road ? props[o.mapping.road] : o.defaultRoad;
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  return normalizeRoadRef(String(raw)) ?? String(raw).trim().toUpperCase();
}

function readPk(v: unknown, unit: PkUnit): number | null {
  if (v === undefined || v === null || v === '') return null;
  return parsePkValue(typeof v === 'number' ? v : String(v), unit);
}

/** Extrai marcos (Point) e eixos (LineString com PK inicial/final) de uma FeatureCollection em WGS84. */
export function extractPkData(features: FeatureLike[], o: ExtractOptions): ExtractResult {
  const res: ExtractResult = { markers: [], axes: [], issues: [] };
  features.forEach((f, i) => {
    const n = i + 1;
    const props = f.properties ?? {};
    const g = f.geometry;
    if (!g) return res.issues.push({ item: n, message: 'sem geometria' });
    const road = readRoad(props, o);
    if (!road) return res.issues.push({ item: n, message: 'estrada em falta' });

    if (g.type === 'Point' || g.type === 'MultiPoint') {
      const c = (g.type === 'Point' ? g.coordinates : (g.coordinates as number[][])[0]) as number[];
      if (!validLonLat(c)) return res.issues.push({ item: n, message: 'coordenadas inválidas' });
      const pk = readPk(o.mapping.pk ? props[o.mapping.pk] : undefined, o.pkUnit);
      if (pk === null) return res.issues.push({ item: n, message: 'PK em falta ou inválido' });
      res.markers.push({ road, pk, lonLat: [c[0], c[1]], attrs: props });
    } else if (g.type === 'LineString' || g.type === 'MultiLineString') {
      const pkStart = readPk(o.mapping.pkStart ? props[o.mapping.pkStart] : undefined, o.pkUnit);
      const pkEnd = readPk(o.mapping.pkEnd ? props[o.mapping.pkEnd] : undefined, o.pkUnit);
      if (pkStart === null || pkEnd === null || pkStart === pkEnd)
        return res.issues.push({ item: n, message: 'eixo sem PK inicial/final válidos' });
      const lines = (g.type === 'LineString' ? [g.coordinates] : g.coordinates) as number[][][];
      if (lines.length !== 1) return res.issues.push({ item: n, message: 'eixo com várias partes — dividir por troço' });
      const coords = lines[0].filter(validLonLat).map((c) => [c[0], c[1]] as LonLat);
      if (coords.length < 2) return res.issues.push({ item: n, message: 'eixo com menos de 2 vértices' });
      res.axes.push({ road, pkStart, pkEnd, coords });
    } else {
      res.issues.push({ item: n, message: `geometria ${g.type} não suportada` });
    }
  });
  return res;
}

/** Converte linhas CSV em pontos (WGS84 lat/lon ou PT-TM06 x/y). */
export function csvToFeatures(table: CsvTable, mapping: FieldMapping): { features: FeatureLike[]; issues: ImportIssue[] } {
  const idx = (name?: string) => (name ? table.headers.indexOf(name) : -1);
  const iLat = idx(mapping.lat);
  const iLon = idx(mapping.lon);
  const iX = idx(mapping.x);
  const iY = idx(mapping.y);
  const features: FeatureLike[] = [];
  const issues: ImportIssue[] = [];
  const num = (s: string | undefined) => (s === undefined ? NaN : Number(s.trim().replace(/\s/g, '').replace(',', '.')));
  table.rows.forEach((r, i) => {
    const props = Object.fromEntries(table.headers.map((h, j) => [h, r[j]?.trim() ?? '']));
    let lonLat: LonLat | null = null;
    if (iLat >= 0 && iLon >= 0) {
      const lat = num(r[iLat]);
      const lon = num(r[iLon]);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) lonLat = [lon, lat];
    } else if (iX >= 0 && iY >= 0) {
      const xy: [number, number] = [num(r[iX]), num(r[iY])];
      if (Number.isFinite(xy[0]) && Number.isFinite(xy[1]) && isPlausiblePtTm06(xy)) lonLat = ptTm06ToLonLat(xy);
    }
    // linha 1 = cabeçalho
    if (!lonLat) issues.push({ item: i + 2, message: 'coordenadas em falta ou inválidas' });
    features.push({ type: 'Feature', geometry: lonLat ? { type: 'Point', coordinates: lonLat } : null, properties: props });
  });
  return { features, issues };
}
