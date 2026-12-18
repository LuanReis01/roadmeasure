#!/usr/bin/env node
/**
 * Converte a Rede Rodoviária Nacional (Infraestruturas de Portugal, dados.gov.pt, CC-BY 4.0)
 * de Shapefile PT-TM06 para GeoJSON WGS84 simplificado, usado como camada oficial de estradas.
 *
 * Uso:  npm run data:rrn [-- caminho/para/Rede_Rodoviaria.shp]
 * Sem argumento, descarrega o ZIP oficial para .cache/ (requer `tar`, incluído no Windows 10+).
 *
 * Saída: apps/web/public/data/rrn.geojson e rrn-index.json
 * NOTA: este conjunto de dados NÃO contém pontos quilométricos (PK). Ver docs/INTEGRACOES.md.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import * as shapefile from 'shapefile';
import proj4 from 'proj4';
import simplify from '@turf/simplify';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATASET_API = 'https://dados.gov.pt/api/1/datasets/rede-rodoviaria-nacional/';
const OUT_DIR = join(ROOT, 'apps/web/public/data');
const TOLERANCE_DEG = 0.000015; // ≈ 1,5 m — suficiente para visualização/identificação

proj4.defs(
  'EPSG:3763',
  '+proj=tmerc +lat_0=39.6682583333333 +lon_0=-8.13310833333333 +k=1 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
);
const toWgs = proj4('EPSG:3763', 'EPSG:4326');

const CATEGORY_CLASS = {
  'Auto-estrada': 'A',
  'Autoestrada': 'A',
  'Itinerário Principal': 'IP',
  'Itinerário Complementar': 'IC',
  'Estrada Nacional': 'EN',
  'Estrada Regional': 'ER',
  'Estrada Desclassificada': 'DESC',
  'Caminho Paralelo': 'OUTRA',
  'Ramos de Ligação': 'RAMO',
};

async function locateShapefile() {
  const arg = process.argv[2];
  if (arg) return { shp: resolve(arg), source: arg, updated: null };
  const meta = await (await fetch(DATASET_API)).json();
  const res = meta.resources.find((r) => /\.zip$/i.test(r.url));
  if (!res) throw new Error('Recurso ZIP não encontrado no dados.gov.pt');
  const cache = join(ROOT, '.cache/rrn');
  const extract = join(cache, 'x');
  mkdirSync(extract, { recursive: true });
  const zip = join(cache, 'rede-rodoviaria.zip');
  console.log(`A descarregar ${res.url}`);
  const buf = Buffer.from(await (await fetch(res.url)).arrayBuffer());
  writeFileSync(zip, buf);
  execFileSync('tar', ['-xf', zip, '-C', extract]);
  const shp = readdirSync(extract).find((f) => f.toLowerCase().endsWith('.shp'));
  return { shp: join(extract, shp), source: res.url, updated: meta.last_modified };
}

const round = (n) => Math.round(n * 1e6) / 1e6;

function reproject(geom) {
  const line = (l) => l.map(([x, y]) => toWgs.forward([x, y]).map(round));
  if (geom.type === 'LineString') return { type: 'LineString', coordinates: line(geom.coordinates) };
  if (geom.type === 'MultiLineString') return { type: 'MultiLineString', coordinates: geom.coordinates.map(line) };
  throw new Error(`Geometria inesperada: ${geom.type}`);
}

async function main() {
  const { shp, source, updated } = await locateShapefile();
  const cpg = shp.replace(/\.shp$/i, '.cpg');
  const encoding = existsSync(cpg) ? readFileSync(cpg, 'utf8').trim() || 'utf-8' : 'utf-8';
  const src = await shapefile.open(shp, undefined, { encoding });

  const features = [];
  const index = {};
  const categories = {};
  let points = 0;
  for (;;) {
    const { done, value } = await src.read();
    if (done) break;
    if (!value.geometry) continue;
    const p = value.properties;
    const ref = String(p.roadnumber ?? '').trim();
    const cat = String(p.categoria ?? '').trim();
    categories[cat] = (categories[cat] ?? 0) + 1;
    const geometry = simplify(
      { type: 'Feature', properties: {}, geometry: reproject(value.geometry) },
      { tolerance: TOLERANCE_DEG, highQuality: false },
    ).geometry;
    const coords = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    points += coords.reduce((n, l) => n + l.length, 0);
    const props = {
      ref,
      cat,
      cls: CATEGORY_CLASS[cat] ?? 'OUTRA',
      distrito: p.distrito ?? null,
      gestao: p.gestao ?? null,
      estado: p.estado ?? null,
      n_vias: p.n_vias ?? null,
    };
    features.push({ type: 'Feature', properties: props, geometry });

    // Ramos de ligação têm designações compostas (ex.: "A1_N - EN341_E") e não são estradas pesquisáveis.
    if (ref && props.cls !== 'RAMO') {
      const e = (index[ref] ??= { ref, cat, cls: props.cls, bbox: [180, 90, -180, -90], segments: 0, _cats: {} });
      e.segments += 1;
      e._cats[props.cls] = (e._cats[props.cls] ?? 0) + 1;
      // Classe predominante (uma estrada pode ter troços desclassificados ou de categorias diferentes)
      const top = Object.entries(e._cats).sort((a, b) => b[1] - a[1])[0][0];
      e.cls = top;
      if (top === props.cls) e.cat = cat;
      for (const l of coords)
        for (const [x, y] of l) {
          e.bbox[0] = Math.min(e.bbox[0], x);
          e.bbox[1] = Math.min(e.bbox[1], y);
          e.bbox[2] = Math.max(e.bbox[2], x);
          e.bbox[3] = Math.max(e.bbox[3], y);
        }
    }
  }

  mkdirSync(OUT_DIR, { recursive: true });
  const meta = {
    name: 'Rede Rodoviária Nacional',
    publisher: 'Infraestruturas de Portugal, S.A.',
    license: 'CC-BY 4.0',
    source,
    sourceUpdated: updated,
    generated: new Date().toISOString(),
    crs: 'EPSG:4326 (convertido de PT-TM06/ETRS89, EPSG:3763)',
    simplificationToleranceDeg: TOLERANCE_DEG,
    containsPk: false,
  };
  writeFileSync(join(OUT_DIR, 'rrn.geojson'), JSON.stringify({ type: 'FeatureCollection', metadata: meta, features }));
  // rede da IP tal como foi publicada, ponto de partida de scripts/atualizar-tracados.mjs
  mkdirSync(join(ROOT, 'scripts/dados'), { recursive: true });
  writeFileSync(join(ROOT, 'scripts/dados/rrn-original.geojson.gz'), gzipSync(JSON.stringify({ type: 'FeatureCollection', metadata: meta, features }), { level: 9 }));
  writeFileSync(
    join(OUT_DIR, 'rrn-index.json'),
    JSON.stringify({ metadata: meta, roads: Object.values(index).map(({ _cats, ...r }) => r).sort((a, b) => a.ref.localeCompare(b.ref, 'pt', { numeric: true })) }),
  );
  console.log(`Troços: ${features.length}  vértices: ${points}  estradas indexadas: ${Object.keys(index).length}`);
  console.log('Categorias:', categories);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
