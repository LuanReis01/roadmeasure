#!/usr/bin/env node
/**
 * Marcos quilométricos do OpenStreetMap (highway=milestone) em Portugal → ficheiro estático
 * usado como fonte de PK NÃO OFICIAL (dados comunitários, lidos dos marcos no terreno).
 *
 * Uso:  npm run data:osm-pk                      (1 consulta à Overpass API)
 *       npm run data:osm-pk -- --input f.json    (resposta Overpass já guardada; sem rede)
 *
 * Saída: apps/web/public/data/osm-pk.json
 *   { source, license, attribution, osmTimestamp, generatedAt, counts, markers: [[lon, lat, estrada, pk_m, osm_id, nome_no_osm?], …] }
 *
 * Regras:
 *  - a aplicação NUNCA consulta a Overpass em funcionamento: usa só este ficheiro (atualizar à mão, p. ex. a cada mês);
 *  - licença ODbL 1.0 — atribuição "© contribuidores OpenStreetMap" obrigatória; a base derivada mantém a ODbL;
 *  - os valores são classificados como "não oficial" na aplicação (nunca como PK oficial).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'apps/web/public/data/osm-pk.json');
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const QUERY = '[out:json][timeout:90];area["ISO3166-1"="PT"][admin_level=2]->.pt;(node["highway"="milestone"](area.pt););out body;';

/**
 * "A 1" → "A1", "N 2" / "EN 2" → "EN2", "EN 109-4" → "EN109-4"; vários (";") → o primeiro.
 * O hífen faz parte da designação: sem ele, a EN12-4 confundia-se com a EN124, que é outra estrada.
 */
export function normalizeOsmRef(raw) {
  if (!raw) return null;
  const first = String(raw).split(/[;,/]/)[0].replace(/\s+/g, '').replace(/ª/g, '').toUpperCase();
  const m = first.match(/^(A|IP|IC|EN|N|ER|R|EM|M|VR|VCI)-?(\d+[A-Z]?(?:\.\d+)?(?:-\d+)?)$/);
  if (!m) return null;
  const pre = m[1] === 'N' ? 'EN' : m[1] === 'R' ? 'ER' : m[1] === 'M' ? 'EM' : m[1];
  return pre + m[2];
}

/** "123", "123,4", "123.4 km" → metros; outros formatos (ex.: "123+400") também. */
export function parseOsmDistance(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  let m = s.match(/^(\d+)\s*\+\s*(\d{1,3})$/);
  if (m) return Number(m[1]) * 1000 + Number(m[2].padEnd(3, '0'));
  m = s.match(/^(\d+(?:[.,]\d+)?)\s*(km)?$/);
  if (m) return Math.round(Number(m[1].replace(',', '.')) * 1000);
  return null;
}

/** Distância máxima (m) do marco à estrada da IP para lhe acertar o nome. */
const RECLASS_DIST = 30;

/** Distância (m) de um ponto a uma linha (aproximação plana local, suficiente para dezenas de metros). */
function distToLine([lon, lat], coords) {
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110_950;
  let best = Infinity;
  for (let i = 1; i < coords.length; i++) {
    const ax = (coords[i - 1][0] - lon) * kx;
    const ay = (coords[i - 1][1] - lat) * ky;
    const dx = (coords[i][0] - lon) * kx - ax;
    const dy = (coords[i][1] - lat) * ky - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/**
 * Muitas estradas nacionais passaram a regionais (ou a municipais) com o mesmo número: o marco diz EN240 e
 * a rede da IP diz ER240. Devolve o nome da IP só quando a estrada com esse nome não passa no marco e
 * passa lá outra com o MESMO número e classe EN, ER ou EM. Caso contrário devolve o nome do OSM.
 * `lines`: Map de estrada → linhas [[lon, lat], …].
 */
export function ipRoadName(lines, road, lonLat) {
  const m = road.match(/^(EN|ER|EM)(\d.*)$/);
  if (!m) return road;
  const dist = (r) => Math.min(Infinity, ...(lines.get(r) ?? []).map((c) => distToLine(lonLat, c)));
  if (dist(road) <= 50) return road;
  const [best] = ['EN', 'ER', 'EM']
    .filter((p) => p !== m[1])
    .map((p) => ({ name: p + m[2], d: dist(p + m[2]) }))
    .sort((a, b) => a.d - b.d);
  return best.d <= RECLASS_DIST ? best.name : road;
}

/** Linhas da rede da IP por estrada, sem ramos. */
function ipLines() {
  const out = new Map();
  for (const f of JSON.parse(readFileSync(join(ROOT, 'apps/web/public/data/rrn.geojson'), 'utf8')).features) {
    const { ref, cls, sit } = f.properties;
    if (!ref || cls === 'RAMO' || sit === 'osm') continue;
    if (!out.has(ref)) out.set(ref, []);
    out.get(ref).push(...(f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates));
  }
  return out;
}

async function main() {
  const i = process.argv.indexOf('--input');
  let osm;
  if (i > 0) osm = JSON.parse(readFileSync(process.argv[i + 1], 'utf8'));
  else {
    const res = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'RoadMeasure-data-build/1.0' },
      body: 'data=' + encodeURIComponent(QUERY),
    });
    if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
    osm = await res.json();
  }
  const counts = { total: 0, semEstrada: 0, semPk: 0, usados: 0, nomeDaIp: 0 };
  const lines = ipLines();
  const markers = [];
  for (const e of osm.elements ?? []) {
    if (e.type !== 'node') continue;
    counts.total++;
    const road = normalizeOsmRef(e.tags?.ref ?? e.tags?.['highway:ref']);
    const pk = parseOsmDistance(e.tags?.distance ?? e.tags?.pk);
    if (!road) counts.semEstrada++;
    else if (pk === null || pk < 0 || pk > 1_000_000) counts.semPk++;
    else {
      const name = ipRoadName(lines, road, [e.lon, e.lat]);
      const marker = [Number(e.lon.toFixed(7)), Number(e.lat.toFixed(7)), name, pk, e.id];
      if (name !== road) {
        marker.push(road); // o nome original nunca se perde
        counts.nomeDaIp++;
      }
      markers.push(marker);
      counts.usados++;
    }
  }
  markers.sort((a, b) => a[2].localeCompare(b[2]) || a[3] - b[3]);
  const out = {
    source: 'OpenStreetMap — nós highway=milestone em Portugal (Overpass API)',
    license: 'ODbL 1.0 (https://opendatacommons.org/licenses/odbl/1-0/)',
    attribution: '© contribuidores OpenStreetMap',
    classification: 'nao-oficial',
    osmTimestamp: osm.osm3s?.timestamp_osm_base ?? null,
    generatedAt: new Date().toISOString(),
    counts,
    markers,
  };
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`osm-pk.json: ${counts.usados} marcos (de ${counts.total}; ${counts.semEstrada} sem estrada reconhecida, ${counts.semPk} sem PK válido; ${counts.nomeDaIp} com o nome atual da rede da IP). Dados OSM de ${out.osmTimestamp}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
