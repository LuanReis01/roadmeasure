#!/usr/bin/env node
/**
 * Traçados desatualizados da Rede Rodoviária Nacional (IP), corrigidos com o OpenStreetMap.
 *
 * Onde a estrada foi refeita (nó novo, variante, rotunda), a rede da IP pode ainda ter o traçado antigo.
 * Este passo compara cada estrada com as vias do OSM que têm o MESMO número e, só onde há prova, acrescenta
 * o traçado atual. Nada é apagado: os troços antigos ficam no ficheiro com `sit: 'antigo'`.
 *
 *   sit ausente   linha original da IP, em vigor
 *   sit 'antigo'  linha original da IP que já não corresponde à estrada (não se desenha nem serve para medir)
 *   sit 'osm'     traçado atual, do OpenStreetMap (ODbL); `ref` é o nome da IP e `osmRef` o do OSM
 *
 * A calibração de PK usa sempre as linhas originais (todas menos as 'osm').
 *
 * Entrada (stdin): OPL do osmium com as vias (highway=*) e os seus nós, como em osm-recente.mjs:
 *   osmium cat vias.osm.pbf -f opl | node scripts/atualizar-tracados.mjs --osm 2026-12-17T21:20:51Z --out PASTA
 *
 * Corre no GitHub Actions (scripts/atualizar-osm.sh), sempre a partir da rede original da IP guardada em
 * scripts/dados/rrn-original.geojson.gz. O resultado fica em mapa/ no site do GitHub Pages; a aplicação só o usa
 * depois de revisto e copiado para apps/web/public/data/rrn.geojson (ver docs/INTEGRACOES.md §5.1).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fields, Nodes, unescapeOpl } from './osm-recente.mjs';

const ORIGINAL = join(dirname(fileURLToPath(import.meta.url)), 'dados/rrn-original.geojson.gz');

/** Afastamento (m) a partir do qual um ponto deixa de coincidir com a estrada atual. */
export const OFF = 8;
/** Afastamento máximo mínimo (m) de um troço para ser considerado refeito (erros de desenho ficam abaixo). */
export const MIN_SHIFT = 15;
/** Nas autoestradas as faixas são largas: só conta um afastamento maior. */
export const MIN_SHIFT_A = 25;
/** Afastamento (m) acima do qual já não se assume que é a mesma estrada. */
export const MAX_SHIFT = 400;
const STEP = 5;
/** Até onde (m) se seguem as vias novas a partir do troço antigo. */
const GROW = 300;
const SNAP = 14;

/** EN, ER e EM com o mesmo número são a mesma estrada (reclassificações). */
export function roadKey(ref) {
  const m = String(ref ?? '').toUpperCase().replace(/[\sª]/g, '').match(/^(A|IP|IC|EN|N|ER|R|EM|M)(\d.*)$/);
  return !m ? null : /^(EN|N|ER|R|EM|M)$/.test(m[1]) ? 'N' + m[2] : m[1] + m[2];
}
const keysOf = (w) => new Set(String(w.tags.ref ?? '').split(';').map(roadKey).filter(Boolean));
const DRIVE = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)(_link)?$/;
const isLink = (w) => /_link$/.test(w.tags.highway);

const KY = 111_100;
const kx = (lat) => 111_320 * Math.cos((lat * Math.PI) / 180);
const dist = (a, b) => Math.hypot((b[0] - a[0]) * kx(a[1]), (b[1] - a[1]) * KY);
const lengthOf = (c) => c.reduce((s, p, i) => (i ? s + dist(c[i - 1], p) : 0), 0);
const round = (p) => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6];

/** Segmentos numa grelha de ~500 m. */
class Index {
  cells = new Map();
  add(coords, data) {
    for (let i = 1; i < coords.length; i++) {
      const s = { a: coords[i - 1], b: coords[i], data };
      const [x0, x1] = [s.a[0], s.b[0]].sort((p, q) => p - q);
      const [y0, y1] = [s.a[1], s.b[1]].sort((p, q) => p - q);
      for (let x = Math.floor(x0 * 200); x <= Math.floor(x1 * 200); x++)
        for (let y = Math.floor(y0 * 200); y <= Math.floor(y1 * 200); y++) {
          const k = x + ',' + y;
          if (!this.cells.has(k)) this.cells.set(k, []);
          this.cells.get(k).push(s);
        }
    }
    return this;
  }
  /** Ponto mais próximo até `max` metros; `dir` (rumo) limita às linhas quase paralelas. */
  nearest(p, max, accept, dir) {
    const rx = Math.ceil((max / kx(p[1])) * 200);
    const ry = Math.ceil((max / KY) * 200);
    const X = Math.floor(p[0] * 200);
    const Y = Math.floor(p[1] * 200);
    const k = kx(p[1]);
    let best = null;
    for (let x = X - rx; x <= X + rx; x++)
      for (let y = Y - ry; y <= Y + ry; y++)
        for (const s of this.cells.get(x + ',' + y) ?? []) {
          const ax = (s.a[0] - p[0]) * k;
          const ay = (s.a[1] - p[1]) * KY;
          const dx = (s.b[0] - s.a[0]) * k;
          const dy = (s.b[1] - s.a[1]) * KY;
          const l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
          const d = Math.hypot(ax + t * dx, ay + t * dy);
          if (d > (best ? best.d : max)) continue;
          if (dir !== undefined && Math.abs(Math.sin(Math.atan2(dy, dx) - dir)) > 0.5) continue;
          if (accept && !accept(s.data)) continue;
          best = { d, data: s.data, point: [s.a[0] + t * (s.b[0] - s.a[0]), s.a[1] + t * (s.b[1] - s.a[1])] };
        }
    return best;
  }
}

/** Linha com pontos de STEP em STEP, sem perder os vértices originais. */
function densify(c) {
  const out = [{ p: c[0], v: true }];
  for (let i = 1; i < c.length; i++) {
    const n = Math.max(1, Math.ceil(dist(c[i - 1], c[i]) / STEP));
    for (let k = 1; k <= n; k++) out.push(k === n ? { p: c[i], v: true } : { p: [c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * k) / n, c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * k) / n], v: false });
  }
  return out;
}
/** Coordenadas entre duas amostras: extremos e vértices originais. */
const slice = (pts, i, j) => pts.slice(i, j + 1).filter((q, k) => k === 0 || k === j - i || q.v).map((q) => round(q.p));

const partsOf = (f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates);
const geometryOf = (parts) => (parts.length === 1 ? { type: 'LineString', coordinates: parts[0] } : { type: 'MultiLineString', coordinates: parts });

/**
 * @param features linhas originais da IP
 * @param ways vias OSM { id, tags, coords, nodes }
 * @returns {{ features, report }}
 */
export function updateRoads(features, ways) {
  const drive = ways.filter((w) => DRIVE.test(w.tags.highway) && w.coords.length > 1 && w.tags.area !== 'yes');
  const byKey = new Map();
  const all = new Index();
  for (const w of drive) {
    w.keys = keysOf(w);
    all.add(w.coords, w);
    for (const k of w.keys) {
      if (!byKey.has(k)) byKey.set(k, { index: new Index(), ways: [] });
      byKey.get(k).index.add(w.coords, w);
      byKey.get(k).ways.push(w);
    }
  }

  // 1) troços da IP afastados da estrada atual com o mesmo número
  const runs = [];
  const plan = new Map(); // "fi,pi" → amostras
  features.forEach((f, fi) => {
    if (f.properties.cls === 'RAMO' || (f.properties.estado && f.properties.estado !== 'Construído')) return;
    const key = roadKey(f.properties.ref);
    const osm = key && byKey.get(key);
    if (!osm) return;
    partsOf(f).forEach((c, pi) => {
      if (c.length < 2) return;
      const pts = densify(c);
      const d = pts.map(({ p }) => osm.index.nearest(p, MAX_SHIFT)?.d ?? Infinity);
      plan.set(fi + ',' + pi, pts);
      for (let i = 0; i < d.length; ) {
        if (d[i] <= OFF) {
          i++;
          continue;
        }
        let j = i;
        while (j + 1 < d.length && d[j + 1] > OFF) j++;
        const max = Math.max(...d.slice(i, j + 1));
        if (max >= (f.properties.cls === 'A' ? MIN_SHIFT_A : MIN_SHIFT) && max < Infinity) {
          // ainda há lá uma estrada? (ramos de acesso não contam: é no que um traçado antigo se costuma tornar)
          let there = 0;
          for (let k = i; k <= j; k++) {
            const q = pts[Math.min(k + 1, pts.length - 1)].p;
            const r = pts[Math.max(k - 1, 0)].p;
            const dir = Math.atan2((q[1] - r[1]) * KY, (q[0] - r[0]) * kx(q[1]));
            if (all.nearest(pts[k].p, 10, (w) => !isLink(w) && !w.keys.has(key), dir)) there++;
          }
          // o corte recua até ao ponto em que a linha da IP toca na estrada atual
          let a = Math.max(0, i - 1);
          let b = Math.min(d.length - 1, j + 1);
          while (a > 0 && i - a < 12 && d[a - 1] < d[a]) a--;
          while (b < d.length - 1 && b - j < 12 && d[b + 1] < d[b]) b++;
          if (there / (j - i + 1) < 0.3) runs.push({ fi, pi, key, ref: f.properties.ref, i: a, j: b, max, startsOn: i > 0, endsOn: j < d.length - 1, pts });
        }
        i = j + 1;
      }
    });
  });

  // 2) troços antigos da mesma estrada próximos uns dos outros tratam-se em conjunto
  const groups = [];
  const left = new Set(runs);
  for (const r of runs) {
    if (!left.delete(r)) continue;
    const g = [r];
    for (let n = 0; n < g.length; n++)
      for (const o of left) {
        if (o.key !== r.key) continue;
        const A = g[n].pts.slice(g[n].i, g[n].j + 1);
        const B = o.pts.slice(o.i, o.j + 1);
        if (A.some((a, x) => (x % 4 === 0 || x === A.length - 1) && B.some((b, y) => (y % 4 === 0 || y === B.length - 1) && dist(a.p, b.p) < 60))) {
          left.delete(o);
          g.push(o);
        }
      }
    groups.push(g);
  }

  const cut = new Map(); // "fi,pi" → [[i, j], …]
  const report = { aceites: [], recusados: [] };
  const added = [];
  const usedLinks = new Set();
  const isCut = (fi, pi, k) => (cut.get(fi + ',' + pi) ?? []).some(([a, b]) => k > a && k <= b);

  // duas voltas: a 1.ª decide que troços são antigos; a 2.ª desenha os novos já sem nenhum dos antigos no caminho
  const step = (g, draw) => {
    const { key, ref } = g[0];
    const pad = 0.012;
    const gp = g.flatMap((r) => r.pts.slice(r.i, r.j + 1).map((q) => q.p));
    const box = [Math.min(...gp.map((p) => p[0])) - pad, Math.min(...gp.map((p) => p[1])) - pad, Math.max(...gp.map((p) => p[0])) + pad, Math.max(...gp.map((p) => p[1])) + pad];
    const inBox = (c) => c.some((p) => p[0] > box[0] && p[0] < box[2] && p[1] > box[1] && p[1] < box[3]);
    // linhas da IP com este número que continuam em vigor, e todas as outras linhas da IP
    const same = new Index();
    const others = new Index();
    features.forEach((f, fi) => {
      partsOf(f).forEach((c, pi) => {
        if (c.length < 2 || !inBox(c)) return;
        const mine = g.filter((r) => r.fi === fi && r.pi === pi);
        const pts = mine.length || cut.has(fi + ',' + pi) ? plan.get(fi + ',' + pi) : null;
        const keep = !pts ? [c] : [];
        if (pts) {
          let cur = [pts[0].p];
          for (let k = 1; k < pts.length; k++) {
            if (mine.some((r) => k > r.i && k <= r.j) || isCut(fi, pi, k)) {
              if (cur.length > 1) keep.push(cur);
              cur = [pts[k].p];
            } else cur.push(pts[k].p);
          }
          if (cur.length > 1) keep.push(cur);
        }
        const idx = f.properties.cls !== 'RAMO' && roadKey(f.properties.ref) === key ? same : others;
        for (const s of keep) idx.add(s, { fi });
      });
    });
    for (const a of added) if (inBox(a.geometry.coordinates)) (a.properties.cls !== 'RAMO' && roadKey(a.properties.ref) === key ? same : others).add(a.geometry.coordinates, { fi: -1 });
    const old = new Index();
    for (const r of g) old.add(r.pts.slice(r.i, r.j + 1).map((q) => q.p), r);

    const reach = Math.max(...g.map((r) => r.max)) + 20;

    /** Partes de uma via OSM que a rede em vigor ainda não tem. */
    const uncovered = (w, idx, off) => {
      const pts = densify(w.coords);
      const free = pts.map(({ p }, k) => {
        const a = pts[Math.max(0, k - 1)].p;
        const b = pts[Math.min(pts.length - 1, k + 1)].p;
        // só conta como já existente uma linha no mesmo rumo (e não uma que apenas cruza ou acaba ali)
        const dir = Math.atan2((b[1] - a[1]) * KY, (b[0] - a[0]) * kx(p[1]));
        return !idx.some((x) => x.nearest(p, off, null, dir)) && !!old.nearest(p, GROW + reach);
      });
      const out = [];
      for (let i = 0; i < free.length; ) {
        if (!free[i]) {
          i++;
          continue;
        }
        let j = i;
        while (j + 1 < free.length && free[j + 1]) j++;
        const a = Math.max(0, i - 1);
        const b = Math.min(free.length - 1, j + 1);
        const coords = slice(pts, a, b);
        if (lengthOf(coords) > OFF) out.push({ w, coords });
        i = j + 1;
      }
      return out;
    };
    const touch = (a, b) => [a.coords[0], a.coords.at(-1)].some((p) => b.coords.some((q) => dist(p, q) < 1.5)) || [b.coords[0], b.coords.at(-1)].some((p) => a.coords.some((q) => dist(p, q) < 1.5));
    const pool = byKey.get(key).ways.filter((w) => inBox(w.coords)).flatMap((w) => uncovered(w, [same], OFF));
    const chosen = pool.filter((s) => s.coords.some((p) => old.nearest(p, reach)));
    const rest = new Set(pool.filter((s) => !chosen.includes(s)));
    for (let n = 0; n < chosen.length; n++)
      for (const s of rest) if (s.coords.some((p) => old.nearest(p, GROW)) && touch(chosen[n], s)) (rest.delete(s), chosen.push(s));

    // 3) prova: o traçado novo tem de ligar as duas pontas do troço antigo à estrada em vigor
    const parent = chosen.map((_, i) => i);
    const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
    for (let a = 0; a < chosen.length; a++) for (let b = a + 1; b < chosen.length; b++) if (touch(chosen[a], chosen[b])) parent[root(a)] = root(b);
    const at = (p) => new Set(chosen.flatMap((s, i) => (s.coords.some((q) => dist(p, q) < SNAP) ? [root(i)] : [])));
    const ok = chosen.length > 0 && g.every((r) => {
      const A = r.startsOn ? at(r.pts[r.i].p) : null;
      const B = r.endsOn ? at(r.pts[r.j].p) : null;
      if (A && B) return [...A].some((x) => B.has(x));
      return (A ?? B)?.size !== 0;
    });
    const oldLen = g.reduce((s, r) => s + lengthOf(r.pts.slice(r.i, r.j + 1).map((q) => q.p)), 0);
    const newLen = chosen.reduce((s, c) => s + lengthOf(c.coords), 0);
    const mid = round(g[0].pts[(g[0].i + g[0].j) >> 1].p);
    const entry = { ref, mid, afastamento: Math.round(Math.max(...g.map((r) => r.max))), antigo: Math.round(oldLen), novo: Math.round(newLen), vias: [...new Set(chosen.map((s) => s.w.id))] };
    if (!draw) {
      if (!ok || newLen < oldLen * 0.4) {
        report.recusados.push(entry);
        return false;
      }
      for (const r of g) {
        const k = r.fi + ',' + r.pi;
        cut.set(k, [...(cut.get(k) ?? []), [r.i, r.j]]);
      }
      return true;
    }
    report.aceites.push(entry);
    // pontas encostadas à estrada em vigor, para a medição pela estrada não ter falhas
    const snap = (s) => {
      const c = s.coords;
      const a = same.nearest(c[0], SNAP);
      const b = same.nearest(c.at(-1), SNAP);
      return [...(a && a.d > 0.5 && a.d <= SNAP ? [round(a.point)] : []), ...c, ...(b && b.d > 0.5 && b.d <= SNAP ? [round(b.point)] : [])];
    };
    const base = features[g[0].fi].properties;
    const made = chosen.map((s) => ({ ...s, out: snap(s) }));
    for (const s of made) added.push({ type: 'Feature', properties: { ...base, n_vias: s.w.tags.lanes ?? null, sit: 'osm', osmRef: s.w.tags.ref ?? '', osmId: s.w.id }, geometry: { type: 'LineString', coordinates: s.out } });

    // 4) ramos de acesso do nó novo
    const links = [];
    const near = [...made];
    const cand = drive.filter((w) => isLink(w) && !w.keys.has(key) && inBox(w.coords) && !usedLinks.has(w.id) && w.coords.some((p) => old.nearest(p, GROW)));
    for (let n = 0; n < near.length; n++)
      for (const w of cand) {
        if (usedLinks.has(w.id) || !touch(near[n], w)) continue;
        usedLinks.add(w.id);
        for (const s of uncovered(w, [same, others], 4)) {
          links.push(s);
          near.push(s);
        }
      }
    for (const s of links)
      added.push({ type: 'Feature', properties: { ref: 'Acessos', cat: 'Ramos de Ligação', cls: 'RAMO', distrito: base.distrito, gestao: null, estado: 'Construído', n_vias: s.w.tags.lanes ?? null, sit: 'osm', osmRef: s.w.tags.ref ?? '', osmId: s.w.id }, geometry: { type: 'LineString', coordinates: snap(s) } });
  };
  const accepted = groups.filter((g) => step(g, false));
  for (const g of accepted) step(g, true);

  // 5) separar os troços antigos sem os apagar
  const out = [];
  features.forEach((f, fi) => {
    const parts = partsOf(f);
    if (!parts.some((_, pi) => cut.has(fi + ',' + pi))) return void out.push(f);
    const keep = [];
    const old = [];
    parts.forEach((c, pi) => {
      const cuts = cut.get(fi + ',' + pi);
      if (!cuts) return void keep.push(c);
      const pts = plan.get(fi + ',' + pi);
      let from = 0;
      for (const [i, j] of [...cuts].sort((a, b) => a[0] - b[0])) {
        if (i > from) keep.push(slice(pts, from, i));
        old.push(slice(pts, Math.max(i, from), j));
        from = j;
      }
      if (from < pts.length - 1) keep.push(slice(pts, from, pts.length - 1));
    });
    if (keep.length) out.push({ ...f, geometry: geometryOf(keep) });
    out.push({ ...f, properties: { ...f.properties, sit: 'antigo' }, geometry: geometryOf(old) });
  });
  return { features: [...out, ...added], report };
}

/** Vias OSM úteis: as que têm número, as principais, os ramos e as rotundas; das outras, só as que passam junto à rede da IP. */
async function readOpl(lines, features) {
  const G = 500;
  const near = new Set();
  for (const f of features)
    for (const c of partsOf(f))
      for (const { p } of densify(c)) {
        const [x, y] = [Math.floor(p[0] * G), Math.floor(p[1] * G)];
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) near.add(x + i + ',' + (y + j));
      }
  const nodes = new Nodes();
  const ways = [];
  let total = 0;
  for await (const line of lines) {
    const f = line[0] === 'n' || line[0] === 'w' ? fields(line) : null;
    if (!f) continue;
    if (line[0] === 'n') {
      if (f.x && f.y) nodes.add(Number(f.n), Number(f.x), Number(f.y), false);
      continue;
    }
    total++;
    if (f.d === 'D' || !f.T || !f.N) continue;
    const tags = Object.fromEntries(f.T.split(',').map((p) => p.split('=').map(unescapeOpl)));
    if (!DRIVE.test(tags.highway)) continue;
    const coords = f.N.split(',').map((r) => nodes.find(Number(r.slice(1).split('x')[0]))).filter((i) => i >= 0).map((i) => [nodes.x[i] / 1e7, nodes.y[i] / 1e7]);
    if (coords.length < 2 || !coords.some((p) => near.has(Math.floor(p[0] * G) + ',' + Math.floor(p[1] * G)))) continue;
    ways.push({ id: Number(f.w), tags, coords });
  }
  if (total < 100_000) throw new Error(`Só ${total} vias lidas: extrato incompleto.`);
  return ways;
}

async function main() {
  const arg = (k) => process.argv[process.argv.indexOf(`--${k}`) + 1];
  const [osm, out] = ['osm', 'out'].map(arg);
  if (Number.isNaN(Date.parse(osm)) || !out) throw new Error('Uso: --osm DATA_ISO --out PASTA');
  const doc = JSON.parse(gunzipSync(readFileSync(ORIGINAL)).toString('utf8'));
  const ways = await readOpl(createInterface({ input: process.stdin, crlfDelay: Infinity }), doc.features);
  const { features, report } = updateRoads(doc.features, ways);
  const km = (sit) => Math.round(features.filter((f) => f.properties.sit === sit).reduce((s, f) => s + partsOf(f).reduce((t, c) => t + lengthOf(c), 0), 0) / 100) / 10;
  doc.metadata.tracados = {
    fonte: 'OpenStreetMap', licenca: 'ODbL 1.0', atribuicao: '© contribuidores OpenStreetMap', osmTimestamp: new Date(osm).toISOString(), gerado: new Date().toISOString(),
    zonas: report.aceites.length, porConfirmar: report.recusados.length, kmAntigos: km('antigo'), kmNovos: km('osm'),
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'rrn-atual.geojson'), JSON.stringify({ ...doc, features }));
  writeFileSync(join(out, 'rrn-relatorio.json'), JSON.stringify({ ...doc.metadata.tracados, ...report }));
  console.log(ways.length, 'vias OSM', doc.metadata.tracados);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
