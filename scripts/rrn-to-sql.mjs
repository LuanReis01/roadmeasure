#!/usr/bin/env node
/**
 * Gera o SQL de importação da Rede Rodoviária Nacional (geometria pública da IP, CC-BY 4.0) para a
 * base central: rm.roads + rm.road_axes. NÃO contém PK (a geometria da RRN não tem PK oficiais).
 *
 *   node scripts/rrn-to-sql.mjs [entrada.geojson] [pasta-de-saida]
 *   (por omissão: scripts/dados/rrn-original.geojson.gz → db/seed/out/rrn-001.sql, rrn-002.sql, …)
 *   Cada parte tem ≤ ~1 MB (cabe no editor SQL do Supabase), é uma transação própria e pode ser
 *   repetida; correr por ordem (a 1.ª cria as estradas).
 *
 * Correr o SQL gerado como administrador (Supabase: SQL Editor ou psql com a ligação da base).
 * Uma versão nova da RRN substitui só os eixos da versão anterior (dados de referência; nenhum dado
 * de utilizador é tocado). Os ids são determinísticos (versão + índice), por isso repetir é seguro.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

export const FONTE = 'IP — Rede Rodoviária Nacional';
export const LICENCA = 'CC-BY 4.0 © Infraestruturas de Portugal, S.A.';

const lit = (v) => (v === null || v === undefined || v === '' ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

function uuidFrom(text) {
  const h = createHash('md5').update(text).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Converte a FeatureCollection da RRN em SQL. Devolve também contagens para verificação. */
export function rrnToSql(fc, batch = 50) {
  const versao = fc.metadata?.sourceUpdated ?? fc.metadata?.generated ?? 'desconhecida';
  const roads = new Map();
  const axes = [];
  fc.features.forEach((f, i) => {
    const p = f.properties ?? {};
    const code = String(p.ref ?? '').trim();
    if (!code || !f.geometry || p.sit === 'osm') return; // só linhas da IP
    const g = f.geometry.type === 'LineString' ? { type: 'MultiLineString', coordinates: [f.geometry.coordinates] } : f.geometry;
    if (g.type !== 'MultiLineString') return;
    const r = roads.get(code);
    // a classe da estrada é a do primeiro troço que não seja ramo de ligação
    if (!r || (r.classe === 'RAMO' && p.cls !== 'RAMO')) roads.set(code, { classe: p.cls ?? null, categoria: p.cat ?? null });
    axes.push({ id: uuidFrom(`rrn:${versao}:${i}`), code, g, p });
  });

  const out = [
    `-- Gerado por scripts/rrn-to-sql.mjs em ${new Date().toISOString()}`,
    `-- Fonte: ${FONTE} · ${LICENCA} · versão ${versao} · ${axes.length} troços, ${roads.size} estradas`,
    'begin;',
  ];
  const roadRows = [...roads].map(([code, r]) => `(${lit(code)}, ${lit(r.classe)}, ${lit(r.categoria)}, ${lit(FONTE)}, ${lit(LICENCA)})`);
  for (let k = 0; k < roadRows.length; k += batch)
    out.push(
      `insert into rm.roads (code, classe, categoria, fonte, licenca) values\n${roadRows.slice(k, k + batch).join(',\n')}\n` +
        'on conflict (code) do update set classe = excluded.classe, categoria = excluded.categoria, fonte = excluded.fonte, licenca = excluded.licenca;',
    );
  out.push(`delete from rm.road_axes where fonte = ${lit(FONTE)} and versao_fonte <> ${lit(versao)};`);
  for (let k = 0; k < axes.length; k += batch) {
    const rows = axes.slice(k, k + batch).map(
      (a) =>
        `(${lit(a.id)}, ${lit(a.code)}, extensions.ST_SetSRID(extensions.ST_GeomFromGeoJSON(${lit(JSON.stringify(a.g))}), 4326), ` +
        `${lit(a.p.cls)}, ${lit(a.p.cat)}, ${lit(a.p.distrito)}, ${lit(a.p.gestao)}, ${lit(a.p.estado)}, ${lit(a.p.n_vias)}, ${lit(FONTE)}, ${lit(versao)})`,
    );
    out.push(
      `insert into rm.road_axes (id, road_code, geom, classe, categoria, distrito, gestao, estado, n_vias, fonte, versao_fonte) values\n${rows.join(',\n')}\non conflict (id) do nothing;`,
    );
  }
  out.push('commit;', '');
  return { sql: out.join('\n'), statements: out.slice(3, -2), header: out.slice(0, 2), roads: roads.size, axes: axes.length, versao };
}

/** Divide em partes de até `maxBytes`, cada uma numa transação. */
export function splitParts(r, maxBytes = 1_000_000) {
  const parts = [];
  let cur = [];
  let size = 0;
  for (const s of r.statements) {
    if (cur.length && size + s.length > maxBytes) {
      parts.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(s);
    size += s.length;
  }
  if (cur.length) parts.push(cur);
  return parts.map((p, i) => [...r.header, `-- parte ${i + 1} de ${parts.length}`, 'begin;', ...p, 'commit;', ''].join('\n'));
}

// execução direta
if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/rrn-to-sql.mjs')) {
  const input = process.argv[2] ?? 'scripts/dados/rrn-original.geojson.gz';
  const outDir = process.argv[3] ?? 'db/seed/out';
  const raw = readFileSync(input);
  const r = rrnToSql(JSON.parse((input.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8')));
  const parts = splitParts(r);
  mkdirSync(outDir, { recursive: true });
  parts.forEach((p, i) => writeFileSync(join(outDir, `rrn-${String(i + 1).padStart(3, '0')}.sql`), p));
  console.log(`${outDir}: ${parts.length} partes · ${r.roads} estradas, ${r.axes} troços (versão ${r.versao}), ${(r.sql.length / 1e6).toFixed(1)} MB`);
}