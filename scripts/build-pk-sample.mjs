#!/usr/bin/env node
/**
 * Gera ficheiros de EXEMPLO para testar a importação de PK (CSV, GeoJSON e KML).
 *
 * ⚠ Os PK gerados são FICTÍCIOS: começam em 0+000 numa extremidade arbitrária do eixo
 *   da estrada e avançam 1 km de cada vez. NÃO correspondem à quilometragem oficial.
 *
 * Uso: node scripts/build-pk-sample.mjs [ESTRADA] (por defeito A25)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import geographiclib from 'geographiclib-geodesic'; // módulo CommonJS
const { Geodesic } = geographiclib;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROAD = (process.argv[2] ?? 'A25').toUpperCase();
const geod = Geodesic.WGS84;
const dist = (a, b) => geod.Inverse(a[1], a[0], b[1], b[0]).s12;

const fc = JSON.parse(readFileSync(join(ROOT, 'apps/web/public/data/rrn.geojson'), 'utf8'));
const lines = fc.features
  .filter((f) => f.properties.ref === ROAD)
  .flatMap((f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates));
if (!lines.length) throw new Error(`Estrada ${ROAD} não encontrada`);

// junta troços contíguos (≤ 5 m)
const pool = lines.map((l) => [...l]);
const chains = [];
while (pool.length) {
  let c = pool.shift();
  for (let grown = true; grown; ) {
    grown = false;
    for (let i = 0; i < pool.length; i++) {
      const l = pool[i];
      if (dist(c.at(-1), l[0]) <= 5) c = c.concat(l.slice(1));
      else if (dist(c.at(-1), l.at(-1)) <= 5) c = c.concat([...l].reverse().slice(1));
      else if (dist(c[0], l.at(-1)) <= 5) c = l.slice(0, -1).concat(c);
      else if (dist(c[0], l[0]) <= 5) c = [...l].reverse().slice(0, -1).concat(c);
      else continue;
      pool.splice(i, 1);
      grown = true;
      break;
    }
  }
  chains.push(c);
}
const len = (c) => c.slice(1).reduce((s, p, i) => s + dist(c[i], p), 0);
const axis = chains.sort((a, b) => len(b) - len(a))[0];
const total = len(axis);

// pontos a cada 1000 m ao longo do eixo (geodésico)
const markers = [];
let acc = 0;
let next = 0;
for (let i = 0; i < axis.length - 1 && next <= total; i++) {
  const a = axis[i];
  const b = axis[i + 1];
  const inv = geod.Inverse(a[1], a[0], b[1], b[0]);
  while (next <= acc + inv.s12) {
    const d = geod.Direct(a[1], a[0], inv.azi1, next - acc);
    markers.push({ pk: next, lon: d.lon2, lat: d.lat2 });
    next += 1000;
  }
  acc += inv.s12;
}
const fmt = (m) => `${Math.floor(m / 1000)}+${String(Math.round(m % 1000)).padStart(3, '0')}`;
const NOTE = 'EXEMPLO - PK FICTICIO, NAO OFICIAL';

const out = join(ROOT, 'docs/exemplos');
mkdirSync(out, { recursive: true });
const base = `pk-EXEMPLO-NAO-OFICIAL-${ROAD}`;

writeFileSync(
  join(out, `${base}.csv`),
  ['estrada;pk;latitude;longitude;nota', ...markers.map((m) => `${ROAD};${fmt(m.pk)};${m.lat.toFixed(7)};${m.lon.toFixed(7)};${NOTE}`)].join('\r\n'),
);
writeFileSync(
  join(out, `${base}.geojson`),
  JSON.stringify(
    {
      type: 'FeatureCollection',
      features: markers.map((m) => ({
        type: 'Feature',
        properties: { estrada: ROAD, pk: fmt(m.pk), nota: NOTE },
        geometry: { type: 'Point', coordinates: [Number(m.lon.toFixed(7)), Number(m.lat.toFixed(7))] },
      })),
    },
    null,
    1,
  ),
);
writeFileSync(
  join(out, `${base}.kml`),
  `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${NOTE}</name>
${markers
  .map(
    (m) => `<Placemark><name>${ROAD} ${fmt(m.pk)}</name><ExtendedData><Data name="estrada"><value>${ROAD}</value></Data><Data name="pk"><value>${fmt(m.pk)}</value></Data></ExtendedData><Point><coordinates>${m.lon.toFixed(7)},${m.lat.toFixed(7)},0</coordinates></Point></Placemark>`,
  )
  .join('\n')}
</Document></kml>`,
);
console.log(`${ROAD}: eixo de ${(total / 1000).toFixed(1)} km (de ${chains.length} eixos contínuos); ${markers.length} marcos fictícios → docs/exemplos/${base}.{csv,geojson,kml}`);
