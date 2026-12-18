#!/usr/bin/env node
/**
 * Estradas e ruas de Portugal alteradas no OpenStreetMap depois da versão semanal do mapa base.
 *
 * Entrada (stdin): formato OPL do osmium só com vias (highway=*) e os seus nós:
 *   osmium tags-filter portugal.osm.pbf w/highway -o vias.osm.pbf
 *   osmium cat vias.osm.pbf -f opl | node scripts/osm-recente.mjs --base 20261214_190122_pt \
 *       --osm 2026-12-17T21:20:51Z --out recentes.json
 *
 * Corre no GitHub Actions (.github/workflows/pages.yml), uma vez por dia, a partir do extrato do
 * Geofabrik atualizado por diffs. Os telemóveis só descarregam o ficheiro final (nunca a Overpass).
 * Dados © contribuidores OpenStreetMap, ODbL 1.0.
 */
import { createInterface } from 'node:readline';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DAY = 86_400_000;

/**
 * Data dos dados OSM de uma versão do OpenFreeMap. A compilação usa a cópia do planeta de segunda-feira
 * já publicada, o que demora alguns dias: conta-se a última segunda-feira pelo menos 3 dias antes.
 * (docs/tilegen_release_cadence.md do OpenFreeMap). Igual a snapshotDate em apps/web/src/map/cartography.ts.
 */
export function snapshotDate(version) {
  const m = /^(\d{4})(\d{2})(\d{2})_/.exec(version);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) - 3 * DAY);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Texto OPL: %xx% é um carácter Unicode em hexadecimal. */
export const unescapeOpl = (s) => s.replace(/%([0-9a-fA-F]+)%/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));

/** Campos de uma linha OPL (o primeiro carácter de cada campo diz o que é). */
export function fields(line) {
  const out = {};
  for (const f of line.split(' ')) if (f) out[f[0]] ??= f.slice(1);
  return out;
}

const MAIN = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'pedestrian', 'road',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
/** Vias mostradas: rede viária; serviço e caminhos agrícolas só com nome. */
export const keepHighway = (t) => t.area !== 'yes' && (MAIN.has(t.highway) || ((t.highway === 'service' || t.highway === 'track') && !!(t.name || t.ref)));

/** Coleção de nós compacta (milhões de nós): ids crescentes e coordenadas inteiras (1e-7 graus). */
export class Nodes {
  n = 0;
  cap = 1 << 20;
  ids = new Float64Array(this.cap);
  x = new Int32Array(this.cap);
  y = new Int32Array(this.cap);
  moved = new Uint8Array(this.cap);
  sorted = true;
  add(id, lon, lat, moved) {
    if (this.n === this.cap) {
      this.cap *= 2;
      for (const k of ['ids', 'x', 'y', 'moved']) {
        const a = new this[k].constructor(this.cap);
        a.set(this[k]);
        this[k] = a;
      }
    }
    if (this.n && id <= this.ids[this.n - 1]) throw new Error('Nós fora de ordem: usar "osmium sort" antes.');
    this.ids[this.n] = id;
    this.x[this.n] = Math.round(lon * 1e7);
    this.y[this.n] = Math.round(lat * 1e7);
    this.moved[this.n++] = moved ? 1 : 0;
  }
  find(id) {
    let a = 0;
    let b = this.n - 1;
    while (a <= b) {
      const m = (a + b) >> 1;
      if (this.ids[m] === id) return m;
      if (this.ids[m] < id) a = m + 1;
      else b = m - 1;
    }
    return -1;
  }
}

/** Lê as linhas OPL e devolve as vias alteradas desde `since` (ISO). */
export async function recentRoads(lines, since) {
  const nodes = new Nodes();
  const features = [];
  const counts = { vias: 0, novas: 0, alteradas: 0 };
  for await (const line of lines) {
    if (line[0] === 'n') {
      const f = fields(line);
      if (f.x && f.y) nodes.add(Number(f.n), Number(f.x), Number(f.y), Number(f.v) > 1 && f.t >= since);
      continue;
    }
    if (line[0] !== 'w') continue;
    counts.vias++;
    const f = fields(line);
    if (f.d === 'D' || !f.T || !f.N) continue;
    const tags = Object.fromEntries(f.T.split(',').map((p) => p.split('=').map(unescapeOpl)));
    if (!keepHighway(tags)) continue;
    const idx = f.N.split(',').map((r) => nodes.find(Number(r.slice(1).split('x')[0]))).filter((i) => i >= 0);
    const changed = f.t >= since;
    if (idx.length < 2 || (!changed && !idx.some((i) => nodes.moved[i]))) continue;
    const isNew = changed && f.v === '1';
    counts[isNew ? 'novas' : 'alteradas']++;
    features.push({
      type: 'Feature',
      properties: { id: Number(f.w), hw: tags.highway, name: tags['name:pt'] || tags.name || '', ref: tags.ref || '', tipo: isNew ? 'nova' : 'alterada', em: f.t.slice(0, 10) },
      geometry: { type: 'LineString', coordinates: idx.map((i) => [Math.round(nodes.x[i] / 10) / 1e6, Math.round(nodes.y[i] / 10) / 1e6]) },
    });
  }
  return { features, counts };
}

async function main() {
  const arg = (k) => process.argv[process.argv.indexOf(`--${k}`) + 1];
  const [base, osm, out] = ['base', 'osm', 'out'].map(arg);
  const snap = snapshotDate(base);
  if (!snap || Number.isNaN(Date.parse(osm)) || !out) throw new Error('Uso: --base VERSAO --osm DATA_ISO --out FICHEIRO');
  // 1 dia de margem: repetir uma via já incluída no mapa não tem efeito; faltar uma tem
  const since = new Date(Date.parse(snap) - DAY).toISOString().slice(0, 19) + 'Z';
  const { features, counts } = await recentRoads(createInterface({ input: process.stdin, crlfDelay: Infinity }), since);
  // proteção: sem vias lidas (ficheiro vazio ou formato inesperado) não se publica um ficheiro "sem novidades"
  if (counts.vias < 100_000) throw new Error(`Só ${counts.vias} vias lidas: extrato incompleto.`);
  const doc = {
    type: 'FeatureCollection',
    metadata: {
      fonte: 'OpenStreetMap (extrato de Portugal do Geofabrik)',
      licenca: 'ODbL 1.0', atribuicao: '© contribuidores OpenStreetMap',
      osmTimestamp: new Date(osm).toISOString(), baseVersion: base, since, generatedAt: new Date().toISOString(), counts,
    },
    features,
  };
  writeFileSync(out, JSON.stringify(doc));
  console.log(`recentes: ${counts.novas} novas e ${counts.alteradas} alteradas desde ${since} (de ${counts.vias} vias; OSM ${osm})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
