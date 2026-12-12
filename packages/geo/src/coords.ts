import { isPlausiblePtTm06, ptTm06ToLonLat, type LonLat } from './crs';

export type CoordinateSource = 'decimal' | 'dms' | 'pt-tm06';

export interface ParsedCoordinate {
  lonLat: LonLat;
  source: CoordinateSource;
  /** Verdadeiro quando a ordem introduzida foi lon, lat e foi trocada automaticamente. */
  swapped?: boolean;
}

const NUM = String.raw`[-+]?\d+(?:[.,]\d+)?`;

function toNumber(s: string): number {
  return Number(s.replace(',', '.'));
}

function validLonLat(lon: number, lat: number): boolean {
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

/** Portugal (Continente, Madeira, Açores): lat 30–43, lon −32 a −6. */
function looksLikePortugal(lon: number, lat: number): boolean {
  return lat >= 30 && lat <= 43 && lon >= -32 && lon <= -6;
}

/**
 * Converte um valor DMS (ex.: 40°12'30.5"N, 8 25 12 W, 8°25'O) em graus decimais.
 * Aceita hemisférios N/S/E/W e O (Oeste, em português).
 */
export function parseDmsComponent(input: string): number | null {
  const s = input.trim().toUpperCase();
  const m = s.match(
    /^([NSEWO])?\s*(-?\d+(?:[.,]\d+)?)\s*[°º:\s]\s*(?:(\d+(?:[.,]\d+)?)\s*['′:\s]?\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:"|″|''|)\s*)?([NSEWO])?$/,
  );
  if (!m) return null;
  const hemi = m[1] ?? m[5];
  const deg = toNumber(m[2]);
  const min = m[3] ? toNumber(m[3]) : 0;
  const sec = m[4] ? toNumber(m[4]) : 0;
  if (min >= 60 || sec >= 60) return null;
  let value = Math.abs(deg) + min / 60 + sec / 3600;
  const negative = deg < 0 || hemi === 'S' || hemi === 'W' || hemi === 'O';
  if (negative) value = -value;
  return value;
}

function hemisphereAxis(s: string): 'lat' | 'lon' | null {
  const h = s.toUpperCase().match(/[NSEWO]/);
  if (!h) return null;
  return h[0] === 'N' || h[0] === 'S' ? 'lat' : 'lon';
}

/**
 * Interpreta texto de pesquisa como coordenadas. Formatos suportados:
 *  - Decimal: "40.2033, -8.4103", "40,2033; -8,4103", "40.2033 -8.4103"
 *  - DMS:     "40°12'11.9\"N 8°24'37.1\"W", "N40 12 11.9 W8 24 37.1"
 *  - PT-TM06: "PT-TM06 -25000 -45000" ou "-25000.5, -45000.2" (valores em metros)
 * Devolve null se o texto não for reconhecido como coordenadas.
 */
export function parseCoordinateQuery(raw: string): ParsedCoordinate | null {
  const text = raw.trim();
  if (!text) return null;

  // PT-TM06 explícito
  const tm = text.match(new RegExp(String.raw`^(?:PT-?TM06|EPSG:?3763)\s*[:]?\s*(${NUM})\s*[,;\s]\s*(${NUM})$`, 'i'));
  if (tm) {
    const xy: [number, number] = [toNumber(tm[1]), toNumber(tm[2])];
    if (!isPlausiblePtTm06(xy)) return null;
    return { lonLat: ptTm06ToLonLat(xy), source: 'pt-tm06' };
  }

  // Par numérico simples (decimal ou PT-TM06 implícito).
  // Separador: ";" , ", " (vírgula seguida de espaço) ou espaço; vírgula decimal permitida.
  const pair =
    text.match(new RegExp(String.raw`^(${NUM})\s*;\s*(${NUM})$`)) ??
    text.match(new RegExp(String.raw`^([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)$`)) ??
    text.match(new RegExp(String.raw`^(${NUM})\s+(${NUM})$`));
  if (pair) {
    const a = toNumber(pair[1]);
    const b = toNumber(pair[2]);
    if (Math.abs(a) > 180 || Math.abs(b) > 180) {
      const xy: [number, number] = [a, b];
      if (!isPlausiblePtTm06(xy)) return null;
      return { lonLat: ptTm06ToLonLat(xy), source: 'pt-tm06' };
    }
    // Convenção lat, lon. Se a ordem inversa for claramente Portugal e a direta não, troca.
    if (!looksLikePortugal(b, a) && looksLikePortugal(a, b)) {
      return { lonLat: [a, b], source: 'decimal', swapped: true };
    }
    if (!validLonLat(b, a)) return null;
    return { lonLat: [b, a], source: 'decimal' };
  }

  // DMS: dividir em duas componentes pela letra de hemisfério ou separador.
  const dmsParts = splitDms(text);
  if (dmsParts) {
    const [p1, p2] = dmsParts;
    const v1 = parseDmsComponent(p1);
    const v2 = parseDmsComponent(p2);
    if (v1 === null || v2 === null) return null;
    const ax1 = hemisphereAxis(p1);
    const ax2 = hemisphereAxis(p2);
    let lat = v1;
    let lon = v2;
    if (ax1 === 'lon' || ax2 === 'lat') {
      lat = v2;
      lon = v1;
    }
    if (!validLonLat(lon, lat)) return null;
    return { lonLat: [lon, lat], source: 'dms' };
  }
  return null;
}

function splitDms(text: string): [string, string] | null {
  if (!/[°º'′"″]|[NSEWO]\s*\d|\d\s*[NSEWO]\b/i.test(text)) return null;
  const bySep = text.split(/\s*[;,]\s+|\s*;\s*/);
  if (bySep.length === 2) return [bySep[0], bySep[1]];
  // hemisfério no fim da 1.ª componente: 40°12'11"N 8°24'37"W
  const suffix = text.match(/^(.+?[NS])\s+(.+[EWO])$/i);
  if (suffix) return [suffix[1], suffix[2]];
  // hemisfério no início: N40 12 11 W8 24 37
  const prefix = text.match(/^([NS].+?)\s+([EWO].+)$/i);
  if (prefix) return [prefix[1], prefix[2]];
  return null;
}

/** Formata graus decimais com n casas (por defeito 6 ≈ 0,1 m). */
export function formatDecimal([lon, lat]: LonLat, digits = 6): string {
  return `${lat.toFixed(digits)}, ${lon.toFixed(digits)}`;
}

/** Formata um valor em DMS com hemisfério. */
export function formatDmsComponent(value: number, axis: 'lat' | 'lon', secDigits = 1): string {
  const hemi = axis === 'lat' ? (value < 0 ? 'S' : 'N') : value < 0 ? 'W' : 'E';
  const abs = Math.abs(value);
  let d = Math.floor(abs);
  let m = Math.floor((abs - d) * 60);
  let s = Number(((abs - d - m / 60) * 3600).toFixed(secDigits));
  if (s >= 60) {
    s = 0;
    m += 1;
  }
  if (m >= 60) {
    m = 0;
    d += 1;
  }
  return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(secDigits).padStart(secDigits + 3, '0')}"${hemi}`;
}

export function formatDms([lon, lat]: LonLat): string {
  return `${formatDmsComponent(lat, 'lat')} ${formatDmsComponent(lon, 'lon')}`;
}
