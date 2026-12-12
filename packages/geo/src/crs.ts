import proj4 from 'proj4';

/**
 * PT-TM06/ETRS89 (EPSG:3763) — sistema de coordenadas oficial de Portugal Continental.
 * Parâmetros conforme DGT / registo EPSG. ETRS89 ≈ WGS84 ao nível do metro (diferença < 1 m),
 * pelo que não se aplica transformação de datum.
 */
export const EPSG_3763 =
  '+proj=tmerc +lat_0=39.6682583333333 +lon_0=-8.13310833333333 +k=1 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs';

proj4.defs('EPSG:3763', EPSG_3763);

export type LonLat = [lon: number, lat: number];
export type XY = [x: number, y: number];

const toTm06 = proj4('EPSG:4326', 'EPSG:3763');

/** WGS84/ETRS89 geográficas (graus) → PT-TM06 (metros). */
export function lonLatToPtTm06([lon, lat]: LonLat): XY {
  const [x, y] = toTm06.forward([lon, lat]);
  return [x, y];
}

/** PT-TM06 (metros) → WGS84/ETRS89 geográficas (graus). */
export function ptTm06ToLonLat([x, y]: XY): LonLat {
  const [lon, lat] = toTm06.inverse([x, y]);
  return [lon, lat];
}

/** Extensão aproximada válida do PT-TM06 (Portugal Continental + margem). */
export const PT_TM06_BOUNDS = { minX: -130000, maxX: 180000, minY: -310000, maxY: 290000 };

export function isPlausiblePtTm06([x, y]: XY): boolean {
  const b = PT_TM06_BOUNDS;
  return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
}
