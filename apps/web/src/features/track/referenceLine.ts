/**
 * E15: ler a linha de referência de um ficheiro (GeoJSON, GPX ou KML) — só coordenadas, nada é
 * executado. Várias linhas são encadeadas pela ordem do ficheiro. Coordenadas fora dos limites
 * são recusadas (nunca corrigidas ou inventadas).
 */
import type { LonLat } from '@roadmeasure/geo';

const valid = (c: LonLat) => Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;

function fromGeoJSON(o: unknown): LonLat[] {
  const out: LonLat[] = [];
  const walk = (g: unknown) => {
    if (!g || typeof g !== 'object') return;
    const x = g as { type?: string; coordinates?: unknown; geometry?: unknown; features?: unknown[]; geometries?: unknown[] };
    if (x.type === 'FeatureCollection') x.features?.forEach(walk);
    else if (x.type === 'Feature') walk(x.geometry);
    else if (x.type === 'GeometryCollection') x.geometries?.forEach(walk);
    else if (x.type === 'LineString') for (const c of x.coordinates as number[][]) out.push([Number(c[0]), Number(c[1])]);
    else if (x.type === 'MultiLineString') for (const l of x.coordinates as number[][][]) for (const c of l) out.push([Number(c[0]), Number(c[1])]);
  };
  walk(o);
  return out;
}

function fromGpx(text: string): LonLat[] {
  const out: LonLat[] = [];
  const re = /<(?:trkpt|rtept)\b([^>]*)>/g;
  for (let m; (m = re.exec(text)); ) {
    const lat = /\blat\s*=\s*["']([-\d.eE+]+)["']/.exec(m[1]);
    const lon = /\blon\s*=\s*["']([-\d.eE+]+)["']/.exec(m[1]);
    if (lat && lon) out.push([Number(lon[1]), Number(lat[1])]);
  }
  return out;
}

function fromKml(text: string): LonLat[] {
  const out: LonLat[] = [];
  const re = /<LineString\b[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/g;
  for (let m; (m = re.exec(text)); )
    for (const t of m[1].trim().split(/\s+/)) {
      const [lon, lat] = t.split(',').map(Number);
      out.push([lon, lat]);
    }
  return out;
}

/** Linha de referência a partir do texto de um ficheiro; erro claro se não houver uma linha válida. */
export function parseReferenceLine(text: string, fileName = ''): LonLat[] {
  const name = fileName.toLowerCase();
  let coords: LonLat[];
  if (name.endsWith('.gpx') || /<gpx\b/i.test(text)) coords = fromGpx(text);
  else if (name.endsWith('.kml') || /<kml\b/i.test(text)) coords = fromKml(text);
  else {
    let o: unknown;
    try {
      o = JSON.parse(text);
    } catch {
      throw new Error('Ficheiro não reconhecido: use GeoJSON, GPX ou KML.');
    }
    coords = fromGeoJSON(o);
  }
  if (coords.some((c) => !valid(c))) throw new Error('O ficheiro tem coordenadas inválidas (esperado WGS84: longitude e latitude em graus).');
  const clean = coords.filter((c, i) => i === 0 || c[0] !== coords[i - 1][0] || c[1] !== coords[i - 1][1]);
  if (clean.length < 2) throw new Error('O ficheiro não tem uma linha (pelo menos 2 pontos).');
  return clean;
}
