#!/usr/bin/env node
/**
 * Marcos quilométricos do OpenStreetMap (highway=milestone) em Portugal → ficheiro estático
 * usado como fonte de PK NÃO OFICIAL (dados comunitários, lidos dos marcos no terreno).
 *
 * Uso:  npm run data:osm-pk                      (1 consulta à Overpass API)
 *       npm run data:osm-pk -- --input f.json    (resposta Overpass já guardada; sem rede)
 *
 * Saída: apps/web/public/data/osm-pk.json
 *   { source, license, attribution, osmTimestamp, generatedAt, counts, markers: [[lon, lat, estrada, pk_m, osm_id], …] }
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
  const counts = { total: 0, semEstrada: 0, semPk: 0, usados: 0 };
  const markers = [];
  for (const e of osm.elements ?? []) {
    if (e.type !== 'node') continue;
    counts.total++;
    const road = normalizeOsmRef(e.tags?.ref ?? e.tags?.['highway:ref']);
    const pk = parseOsmDistance(e.tags?.distance ?? e.tags?.pk);
    if (!road) counts.semEstrada++;
    else if (pk === null || pk < 0 || pk > 1_000_000) counts.semPk++;
    else {
      markers.push([Number(e.lon.toFixed(7)), Number(e.lat.toFixed(7)), road, pk, e.id]);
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
  console.log(`osm-pk.json: ${counts.usados} marcos (de ${counts.total}; ${counts.semEstrada} sem estrada reconhecida, ${counts.semPk} sem PK válido). Dados OSM de ${out.osmTimestamp}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
