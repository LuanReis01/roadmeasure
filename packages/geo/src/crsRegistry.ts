/**
 * Sistemas de coordenadas aceites na importação. Definições do registo EPSG (epsg.io, 18/12/2026).
 *
 * `errorM` é a incerteza da TRANSFORMAÇÃO para ETRS89/WGS84, não a dos dados: os sistemas antigos
 * (Datum 73, Datum Lisboa) usam uma transformação de 7 parâmetros com resíduos de alguns metros; a
 * conversão rigorosa exige as grelhas da DGT. Nunca se escolhe um sistema "à sorte": quando o ficheiro
 * não o declara, quem importa confirma-o no mapa.
 */
import proj4 from 'proj4';
import { EPSG_3763, type LonLat } from './crs';

export interface CrsDef {
  epsg: number;
  name: string;
  zone: 'continente' | 'acores-ocidental' | 'acores' | 'madeira' | 'todas';
  def: string;
  geographic?: boolean;
  /** Incerteza (m) da transformação para WGS84/ETRS89. */
  errorM: number;
}

const utm = (zone: number) => `+proj=utm +zone=${zone} +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`;
const LISBOA = '+proj=tmerc +lat_0=39.6666666666667 +lon_0=1 +k=1 +ellps=intl +pm=lisbon +towgs84=-288.885,-91.744,126.244,-1.691,0.41,-0.211,-4.598 +units=m +no_defs';

export const CRS_LIST: CrsDef[] = [
  { epsg: 3763, name: 'PT-TM06 / ETRS89 (Portugal Continental)', zone: 'continente', def: EPSG_3763, errorM: 0 },
  { epsg: 4326, name: 'WGS84 — latitude e longitude', zone: 'todas', def: '+proj=longlat +datum=WGS84 +no_defs', geographic: true, errorM: 0 },
  { epsg: 4258, name: 'ETRS89 — latitude e longitude', zone: 'todas', def: '+proj=longlat +ellps=GRS80 +towgs84=0,0,0 +no_defs', geographic: true, errorM: 0 },
  { epsg: 25829, name: 'ETRS89 / UTM 29N', zone: 'continente', def: utm(29), errorM: 0 },
  { epsg: 32629, name: 'WGS84 / UTM 29N', zone: 'continente', def: '+proj=utm +zone=29 +datum=WGS84 +units=m +no_defs', errorM: 0 },
  // rotações com o sinal confirmado por um conversor externo: com o sinal publicado no epsg.io o erro é de 48 m
  { epsg: 27493, name: 'Datum 73 (antigo)', zone: 'continente', def: '+proj=tmerc +lat_0=39.6666666666667 +lon_0=-8.13190611111111 +k=1 +x_0=180.598 +y_0=-86.99 +ellps=intl +towgs84=-239.749,88.181,30.488,0.263,0.082,1.211,2.229 +units=m +no_defs', errorM: 3 },
  { epsg: 20790, name: 'Datum Lisboa, coordenadas militares (antigo)', zone: 'continente', def: `${LISBOA} +x_0=200000 +y_0=300000`, errorM: 5 },
  { epsg: 20791, name: 'Datum Lisboa (antigo)', zone: 'continente', def: `${LISBOA} +x_0=0 +y_0=0`, errorM: 5 },
  { epsg: 5016, name: 'PTRA08 / UTM 28N (Madeira)', zone: 'madeira', def: utm(28), errorM: 0 },
  { epsg: 5015, name: 'PTRA08 / UTM 26N (Açores, central e oriental)', zone: 'acores', def: utm(26), errorM: 0 },
  { epsg: 5014, name: 'PTRA08 / UTM 25N (Açores, ocidental)', zone: 'acores-ocidental', def: utm(25), errorM: 0 },
  { epsg: 3857, name: 'Web Mercator (mapas na Internet)', zone: 'todas', def: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs', errorM: 0 },
];

/** Outros códigos para o mesmo sistema. */
const ALIAS: Record<number, number> = { 900913: 3857, 102100: 3857, 102113: 3857, 102161: 27493, 102164: 20790, 102165: 20791, 84: 4326 };

export const crsByEpsg = (epsg: number | null | undefined): CrsDef | null => (epsg == null ? null : (CRS_LIST.find((c) => c.epsg === (ALIAS[epsg] ?? epsg)) ?? null));

const BOX: Record<CrsDef['zone'], [number, number, number, number][]> = {
  continente: [[-9.7, 36.8, -6, 42.3]],
  madeira: [[-17.5, 29.9, -15.7, 33.3]],
  acores: [[-29, 36.7, -24.5, 39.9]],
  'acores-ocidental': [[-31.6, 39.2, -30.8, 39.9]],
  todas: [],
};
const ALL = [...BOX.continente, ...BOX.madeira, ...BOX.acores, ...BOX['acores-ocidental']];

export const inPortugal = ([lon, lat]: LonLat) => ALL.some((b) => lon >= b[0] && lat >= b[1] && lon <= b[2] && lat <= b[3]);

const cache = new Map<number, (p: number[]) => LonLat>();
/** Conversor para WGS84, ou null se o sistema não é suportado. */
export function toLonLatFn(epsg: number): ((p: number[]) => LonLat) | null {
  const c = crsByEpsg(epsg);
  if (!c) return null;
  if (c.geographic) return (p) => [p[0], p[1]];
  let fn = cache.get(c.epsg);
  if (!fn) {
    const t = proj4(c.def, 'EPSG:4326');
    fn = (p) => t.forward([p[0], p[1]]) as LonLat;
    cache.set(c.epsg, fn);
  }
  return fn;
}

/** Sistemas com que todas as posições de amostra caem em Portugal (na zona própria de cada sistema). */
export function plausibleCrs(sample: number[][]): CrsDef[] {
  if (!sample.length) return [];
  // valores dentro de ±180/±90 são graus; maiores são metros
  const degrees = sample.every((p) => Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90);
  return CRS_LIST.filter((c) => {
    if (!!c.geographic !== degrees) return false;
    const fn = toLonLatFn(c.epsg)!;
    const boxes = c.zone === 'todas' ? ALL : BOX[c.zone];
    return sample.every((p) => {
      const [x, y] = fn(p);
      return boxes.some((b) => x >= b[0] && y >= b[1] && x <= b[2] && y <= b[3]);
    });
  });
}

/** Código EPSG num texto: "EPSG:3763", "urn:ogc:def:crs:EPSG::3763", WKT do .prj (os nomes mais comuns). */
export function epsgFromText(text: string): number | null {
  if (/CRS84/i.test(text)) return 4326;
  const ids = [...text.matchAll(/EPSG["',:/\s]+(?:\d*:)?(\d{4,6})/gi)].map((m) => Number(m[1]));
  if (ids.length) return ids[ids.length - 1]; // em WKT, o último AUTHORITY é o do sistema completo
  const t = text.replace(/[\s_/-]/g, '').toUpperCase();
  if (!/^(PROJCS|GEOGCS|PROJCRS|GEOGCRS)/.test(t)) return null;
  const name = /"([^"]+)"/.exec(t)?.[1] ?? '';
  if (/TM06|PTTM06/.test(name)) return 3763;
  if (/(ETRS|WGS)\w*UTM\w*29N/.test(name)) return name.startsWith('WGS') ? 32629 : 25829;
  if (/PTRA08\w*28N/.test(name)) return 5016;
  if (/PTRA08\w*26N/.test(name)) return 5015;
  if (/PTRA08\w*25N/.test(name)) return 5014;
  if (/DATUM73/.test(name)) return 27493;
  if (/WEBMERCATOR|PSEUDOMERCATOR/.test(name)) return 3857;
  if (/^GCSETRS/.test(name)) return 4258;
  if (/^GCSWGS1984|^WGS84$/.test(name)) return 4326;
  return null; // Datum Lisboa tem duas variantes: só por escolha explícita
}
