/**
 * Importação de dados de PK (independente do formato de ficheiro):
 *  - CSV  → tabela → pontos
 *  - GeoJSON / KML / Shapefile → FeatureCollection (conversão feita na app)
 * Daqui saem marcos (pontos com estrada + PK) e eixos (linhas com PK inicial/final).
 */
import { ptTm06ToLonLat, isPlausiblePtTm06, type LonLat } from './crs';
import { inPortugal, toLonLatFn } from './crsRegistry';
import { geodesicDistance } from './geodesic';
import { chainLines } from './linref';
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
  /** Troço ou sublanço. */
  section?: string;
  /** Sentido de circulação. */
  direction?: string;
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
  section: /^(troco|sublanco|lanco|seccao|section|segmento)$/,
  direction: /^(sentido|direction|sentidocirculacao|faixa|carriageway)$/,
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
  /** null: eixo só com geometria (o ficheiro não traz PK). Nunca se inventam. */
  pkStart: number | null;
  pkEnd: number | null;
  coords: LonLat[];
  /** PK nos vértices (valores M do ficheiro): [índice do vértice, PK em metros]. */
  calib?: [number, number][];
  section?: string;
  direction?: string;
  attrs?: Record<string, unknown>;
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
  /** Aceitar eixos sem PK (só geometria e atributos). */
  plainAxes?: boolean;
  /** Usar os valores M dos vértices como PK (3.ª coordenada), na unidade `pkUnit`. */
  useM?: boolean;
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

/**
 * Eixo com PK nos vértices (valores M). Parte-o onde há um salto de PK (equação de PK, mudança de
 * alinhamento) e devolve null se os valores não servirem (em falta, ou sem ordem).
 */
export function axesFromM(line: number[][], unit: PkUnit): { coords: LonLat[]; calib: [number, number][] }[] | null {
  const k = unit === 'km' ? 1000 : 1;
  const pts = line.filter(validLonLat);
  if (pts.length < 2 || pts.some((p) => !Number.isFinite(p[2]))) return null;
  const parts: number[][][] = [[pts[0]]];
  for (let i = 1; i < pts.length; i++) {
    const d = geodesicDistance([pts[i - 1][0], pts[i - 1][1]], [pts[i][0], pts[i][1]]);
    const dm = Math.abs(pts[i][2] - pts[i - 1][2]) * k;
    if (Math.abs(dm - d) > Math.max(20, 0.2 * d)) parts.push([]);
    parts[parts.length - 1].push(pts[i]);
  }
  const out: { coords: LonLat[]; calib: [number, number][] }[] = [];
  for (const p of parts) {
    if (p.length < 2) continue;
    const sign = Math.sign(p[p.length - 1][2] - p[0][2]);
    if (!sign) return null;
    const calib: [number, number][] = [];
    p.forEach((c, i) => {
      const pk = Math.round(c[2] * k * 1000) / 1000;
      const prev = calib[calib.length - 1];
      if (!prev || sign * (pk - prev[1]) > 0) calib.push([i, pk]);
    });
    if (calib.length < 2 || calib.length < p.length / 2) return null;
    out.push({ coords: p.map((c) => [c[0], c[1]]), calib });
  }
  return out.length ? out : null;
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
      const lines = (g.type === 'LineString' ? [g.coordinates] : g.coordinates) as number[][][];
      const text = (k?: string) => (k && props[k] != null && String(props[k]).trim() ? String(props[k]).trim() : undefined);
      const extra = { section: text(o.mapping.section), direction: text(o.mapping.direction), attrs: props };
      if (o.useM) {
        const withM = lines.map((l) => axesFromM(l, o.pkUnit));
        if (withM.every(Boolean)) {
          for (const a of withM.flat()) res.axes.push({ road, pkStart: a!.calib[0][1], pkEnd: a!.calib[a!.calib.length - 1][1], ...a!, ...extra });
          return;
        }
        if (!o.plainAxes) return res.issues.push({ item: n, message: 'valores M em falta ou sem ordem' });
      }
      const clean = lines.map((l) => l.filter(validLonLat).map((c) => [c[0], c[1]] as LonLat)).filter((l) => l.length >= 2);
      if (!clean.length) return res.issues.push({ item: n, message: 'eixo com menos de 2 vértices' });
      if (pkStart === null || pkEnd === null || pkStart === pkEnd) {
        if (!o.plainAxes) return res.issues.push({ item: n, message: 'eixo sem PK inicial/final válidos' });
        for (const coords of clean) res.axes.push({ road, pkStart: null, pkEnd: null, coords, ...extra });
        return;
      }
      // várias partes só servem com PK inicial/final se formarem uma linha contínua
      const joined = clean.length === 1 ? clean : chainLines(clean);
      if (joined.length !== 1) return res.issues.push({ item: n, message: 'eixo com várias partes — dividir por troço' });
      res.axes.push({ road, pkStart, pkEnd, coords: joined[0], ...extra });
    } else {
      res.issues.push({ item: n, message: `geometria ${g.type} não suportada` });
    }
  });
  return res;
}

/** Converte linhas CSV em pontos (WGS84 lat/lon ou PT-TM06 x/y). */
export function csvToFeatures(table: CsvTable, mapping: FieldMapping, epsg?: number): { features: FeatureLike[]; issues: ImportIssue[] } {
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
      if (Number.isFinite(xy[0]) && Number.isFinite(xy[1])) {
        if (epsg === undefined || epsg === 3763) lonLat = isPlausiblePtTm06(xy) ? ptTm06ToLonLat(xy) : null;
        else {
          const p = toLonLatFn(epsg)?.(xy);
          lonLat = p && inPortugal(p) ? p : null;
        }
      }
    }
    // linha 1 = cabeçalho
    if (!lonLat) issues.push({ item: i + 2, message: 'coordenadas em falta ou inválidas' });
    features.push({ type: 'Feature', geometry: lonLat ? { type: 'Point', coordinates: lonLat } : null, properties: props });
  });
  return { features, issues };
}
