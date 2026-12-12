/**
 * Base central (migrações reais de db/migrations) em PostgreSQL + PostGIS local (PGlite):
 * permissões entre utilizadores (RLS), sync_push idempotente, conflitos por revisão, sync_pull por
 * cursor, "oficial exige fonte", sem eliminação física, histórico e geometria sem perdas.
 * Utilizadores, projetos e medições FICTÍCIOS (estrada "A99" inventada).
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { measure, type LonLat, type MeasureKind } from '../../packages/geo/src';
import { asAdmin, asAnon, asUser, createDb, createUser } from './pg';

const A = '00000000-0000-4000-8000-00000000000a'; // dono
const B = '00000000-0000-4000-8000-00000000000b'; // editor
const C = '00000000-0000-4000-8000-00000000000c'; // leitor
const D = '00000000-0000-4000-8000-00000000000d'; // fora do projeto
const P = randomUUID();
const M = randomUUID();

let db: PGlite;

type OpResult = { op_id: string; status: string; rev?: number; server?: Record<string, unknown>; error?: string; code?: string; duplicada?: boolean };

async function push(uid: string, ops: unknown[]): Promise<OpResult[]> {
  await asUser(db, uid);
  const r = await db.query<{ r: OpResult[] }>('select rm.sync_push($1) r', [JSON.stringify(ops)]);
  return r.rows[0].r;
}
async function pull(uid: string, since = '0', project: string | null = null) {
  await asUser(db, uid);
  const r = await db.query<{ r: { cursor: string; changes: { entity: string; id: string; rev: number; data: Record<string, unknown> }[] } }>(
    'select rm.sync_pull($1, $2) r',
    [since, project],
  );
  return r.rows[0].r;
}
async function q<T>(uid: string | null, sql: string, params: unknown[] = []) {
  if (uid) await asUser(db, uid);
  else await asAdmin(db);
  return (await db.query<T>(sql, params)).rows;
}

/** Medição no formato do cliente (IndexedDB) + valores calculados pelo motor @roadmeasure/geo. */
function clientMeasurement(id: string, kind: MeasureKind, coords: LonLat[], extra: Record<string, unknown> = {}) {
  const breaks = (extra.breaks as number[] | undefined) ?? [];
  const r = measure(kind, coords, breaks);
  return {
    id,
    projectId: P,
    name: `Medição ${kind}`,
    kind,
    coords,
    breaks: kind === 'percurso' ? breaks : null,
    origin: 'desenho',
    width: null,
    multiplier: 1,
    notes: '',
    road: null,
    pkStart: null,
    pkEnd: null,
    pkQuality: null,
    pkSource: null,
    gpsAccuracy: null,
    trackId: null,
    calcVersion: 1,
    createdBy: 'Utilizador A (teste)',
    deviceId: 'dispositivo-teste',
    createdAt: '2026-12-12T09:00:00.000Z',
    updatedAt: '2026-12-12T09:00:00.000Z',
    deletedAt: null,
    calc: { length_m: r.length, area_m2: r.area, count_un: kind === 'pontos' ? r.vertices : null, quantity: kind === 'area' ? r.area : r.length, unit: kind === 'area' ? 'm2' : 'm' },
    ...extra,
  };
}
const LINE: LonLat[] = [[-8.43, 40.2], [-8.42, 40.2], [-8.42, 40.21]];

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Utilizador A (teste)');
  await createUser(db, B, 'Utilizador B (teste)');
  await createUser(db, C, 'Utilizador C (teste)');
  await createUser(db, D, 'Utilizador D (teste)');
}, 120000);

describe('esquema', () => {
  it('PostGIS ativo e perfis criados automaticamente para cada utilizador', async () => {
    const v = await q<{ v: string }>(null, 'select extensions.postgis_lib_version() v');
    expect(v[0].v).toMatch(/^3\./);
    const p = await q<{ nome: string }>(null, 'select nome from rm.profiles order by nome');
    expect(p.map((x) => x.nome)).toEqual(['Utilizador A (teste)', 'Utilizador B (teste)', 'Utilizador C (teste)', 'Utilizador D (teste)']);
  });
  it('sem sessão (anon) não há acesso a nada', async () => {
    await asAnon(db);
    await expect(db.query('select * from rm.measurements')).rejects.toThrow(/permission denied/);
    await expect(db.query(`select rm.sync_pull('0')`)).rejects.toThrow(/permission denied/);
  });
});

describe('projetos e permissões', () => {
  it('quem cria o projeto fica dono; o dono adiciona editor e leitor', async () => {
    const [r] = await push(A, [{ op_id: randomUUID(), entity: 'project', id: P, base_rev: null, data: { name: 'Projeto teste', deviceId: 'd' } }]);
    expect(r.status).toBe('aplicada');
    await asUser(db, A);
    await db.query(`insert into rm.project_members (project_id, user_id, role) values ($1, $2, 'editor'), ($1, $3, 'leitor')`, [P, B, C]);
    const m = await q<{ user_id: string; role: string }>(A, 'select user_id, role from rm.project_members order by role');
    expect(m).toEqual([
      { user_id: A, role: 'dono' },
      { user_id: B, role: 'editor' },
      { user_id: C, role: 'leitor' },
    ]);
  });
  it('um editor não pode adicionar membros', async () => {
    await asUser(db, B);
    await expect(db.query(`insert into rm.project_members (project_id, user_id, role) values ($1, $2, 'editor')`, [P, D])).rejects.toThrow(/row-level security/);
  });
  it('o dono cria uma medição; a cópia na base fica igual à do cliente', async () => {
    const [r] = await push(A, [{ op_id: randomUUID(), entity: 'measurement', id: M, base_rev: null, data: clientMeasurement(M, 'linha', LINE) }]);
    expect(r).toMatchObject({ status: 'aplicada', rev: 1 });
  });
  it('quem não é membro não vê nem altera a medição', async () => {
    expect(await q(D, 'select id from rm.measurements')).toEqual([]);
    expect(await q(D, 'select id from rm.projects')).toEqual([]);
    expect((await pull(D)).changes.filter((c) => c.entity !== 'pk_ref')).toEqual([]);
    const [r] = await push(D, [{ op_id: randomUUID(), entity: 'measurement', id: M, base_rev: 1, data: clientMeasurement(M, 'linha', LINE, { name: 'intruso' }) }]);
    expect(r.status).toBe('recusada');
    const [r2] = await push(D, [{ op_id: randomUUID(), entity: 'measurement', id: randomUUID(), base_rev: null, data: clientMeasurement(randomUUID(), 'linha', LINE) }]);
    expect(r2).toMatchObject({ status: 'recusada', code: '42501' });
    expect((await q<{ name: string }>(null, 'select name from rm.measurements where id = $1', [M]))[0].name).toBe('Medição linha');
  });
  it('o leitor vê mas não altera', async () => {
    expect((await q<{ id: string }>(C, 'select id from rm.measurements')).map((x) => x.id)).toEqual([M]);
    const [r] = await push(C, [{ op_id: randomUUID(), entity: 'measurement', id: M, base_rev: 1, data: clientMeasurement(M, 'linha', LINE, { name: 'leitor' }) }]);
    expect(r).toMatchObject({ status: 'recusada', code: '42501' });
  });
});

describe('sync_push: idempotência e conflitos', () => {
  it('a mesma operação enviada duas vezes só é aplicada uma vez', async () => {
    const op = { op_id: randomUUID(), entity: 'measurement', id: M, base_rev: 1, data: clientMeasurement(M, 'linha', LINE, { name: 'Editada por B' }), reason: 'correção do nome' };
    const [a] = await push(B, [op]);
    const [b] = await push(B, [op]);
    expect(a).toMatchObject({ status: 'aplicada', rev: 2 });
    expect(b).toMatchObject({ status: 'aplicada', rev: 2, duplicada: true });
    const h = await q<{ action: string; rev: number; reason: string; user_id: string }>(A, `select action, rev, reason, user_id from rm.history where entity_id = $1 order by id`, [M]);
    expect(h).toEqual([
      { action: 'criada', rev: 1, reason: '', user_id: A },
      { action: 'editada', rev: 2, reason: 'correção do nome', user_id: B },
    ]);
  });
  it('alteração a partir de uma revisão antiga é um conflito e não sobrepõe', async () => {
    const [r] = await push(A, [{ op_id: randomUUID(), entity: 'measurement', id: M, base_rev: 1, data: clientMeasurement(M, 'linha', LINE, { name: 'Editada por A (offline)' }) }]);
    expect(r.status).toBe('conflito');
    expect(r.rev).toBe(2);
    expect(r.server).toMatchObject({ name: 'Editada por B', rev: 2 });
    expect((await q<{ name: string; rev: number }>(null, 'select name, rev from rm.measurements where id = $1', [M]))[0]).toEqual({ name: 'Editada por B', rev: 2 });
  });
  it('uma operação recusada não impede as outras do mesmo envio', async () => {
    const ok = randomUUID();
    const res = await push(B, [
      { op_id: randomUUID(), entity: 'measurement', id: randomUUID(), base_rev: null, data: { ...clientMeasurement(randomUUID(), 'distancia', [[0, 0], [1, 0], [2, 0]]) } },
      { op_id: randomUUID(), entity: 'measurement', id: ok, base_rev: null, data: clientMeasurement(ok, 'distancia', [[-8.4, 40.2], [-8.39, 40.2]]) },
    ]);
    expect(res.map((x) => x.status)).toEqual(['recusada', 'aplicada']); // distância exige exatamente 2 pontos
  });
  it('escrita direta sem passar pela revisão é recusada; eliminação física é impossível', async () => {
    await asUser(db, A);
    await expect(db.query(`update rm.measurements set name = 'x' where id = $1`, [M])).rejects.toThrow(/Revisão inválida/);
    await expect(db.query(`delete from rm.measurements where id = $1`, [M])).rejects.toThrow(/permission denied/);
    await asAdmin(db);
    await expect(db.query(`delete from rm.measurements where id = $1`, [M])).rejects.toThrow(/Eliminação física não permitida/);
    await expect(db.query(`delete from rm.history`)).rejects.toThrow(/Eliminação física não permitida/);
  });
  it('apagar = eliminação lógica, com histórico; pode ser reposta', async () => {
    const del = await push(A, [{ op_id: randomUUID(), entity: 'measurement', id: M, base_rev: 2, data: clientMeasurement(M, 'linha', LINE, { name: 'Editada por B', deletedAt: '2026-12-12T10:00:00.000Z' }) }]);
    expect(del[0]).toMatchObject({ status: 'aplicada', rev: 3 });
    const rep = await push(A, [{ op_id: randomUUID(), entity: 'measurement', id: M, base_rev: 3, data: clientMeasurement(M, 'linha', LINE, { name: 'Editada por B' }) }]);
    expect(rep[0]).toMatchObject({ status: 'aplicada', rev: 4 });
    const h = await q<{ action: string }>(A, `select action from rm.history where entity_id = $1 order by id`, [M]);
    expect(h.map((x) => x.action)).toEqual(['criada', 'editada', 'apagada', 'reposta']);
  });
  it('não é possível mudar o autor nem o projeto de uma medição', async () => {
    await asUser(db, A);
    await expect(db.query(`update rm.measurements set created_by = $2, rev = rev + 1 where id = $1`, [M, B])).rejects.toThrow(/não pode ser alterado/);
  });
});

describe('referências PK', () => {
  const R = randomUUID();
  const ref = (extra: Record<string, unknown> = {}) => ({
    id: R,
    road: 'A99',
    pk: 12350,
    lon: -8.4,
    lat: 40.2,
    accuracy: 4,
    direction: 'crescente',
    heading: null,
    coordSource: 'gps',
    observedIn: 'IPKm',
    user: 'Utilizador A (teste)',
    notes: '',
    status: 'por-validar',
    observedAt: '2026-12-12T09:00:00.000Z',
    deviceId: 'dispositivo-teste',
    ...extra,
  });
  it('observada: criada pelo autor, visível para toda a equipa (incluindo fora do projeto)', async () => {
    const [r] = await push(A, [{ op_id: randomUUID(), entity: 'pk_ref', id: R, base_rev: null, data: ref() }]);
    expect(r).toMatchObject({ status: 'aplicada', rev: 1 });
    expect((await q<{ id: string }>(D, 'select id from rm.pk_refs')).map((x) => x.id)).toEqual([R]);
  });
  it('só o autor ou um validador a altera', async () => {
    const [r] = await push(B, [{ op_id: randomUUID(), entity: 'pk_ref', id: R, base_rev: 1, data: ref({ status: 'validada' }) }]);
    expect(r).toMatchObject({ status: 'recusada', code: '42501' });
  });
  it('"oficial" exige validador e fonte institucional/documental identificada', async () => {
    let [r] = await push(A, [{ op_id: randomUUID(), entity: 'pk_ref', id: R, base_rev: 1, data: ref({ classification: 'oficial' }) }]);
    expect(r).toMatchObject({ status: 'recusada' });
    expect(r.error).toMatch(/validador/);
    await q(null, 'update rm.profiles set validador = true where id = $1', [A]);
    [r] = await push(A, [{ op_id: randomUUID(), entity: 'pk_ref', id: R, base_rev: 1, data: ref({ classification: 'oficial' }) }]);
    expect(r.status).toBe('recusada');
    expect(r.error).toMatch(/pk_oficial_exige_fonte/);
    [r] = await push(A, [{ op_id: randomUUID(), entity: 'pk_ref', id: R, base_rev: 1, data: ref({ classification: 'oficial', sourceEntity: 'Entidade (teste)', sourceReference: 'Documento n.º 0 (teste)' }) }]);
    expect(r).toMatchObject({ status: 'aplicada', rev: 2 });
  });
  it('um utilizador não se pode promover a validador', async () => {
    await asUser(db, B);
    await expect(db.query('update rm.profiles set validador = true where id = $1', [B])).rejects.toThrow(/permission denied/);
  });
});

describe('sync_pull', () => {
  let cursor = '';
  it('receção completa: estado atual (última revisão) de tudo o que o utilizador pode ver', async () => {
    const r = await pull(B);
    cursor = r.cursor;
    const m = r.changes.find((c) => c.id === M)!;
    expect(m.rev).toBe(4);
    expect(m.data).toMatchObject({ name: 'Editada por B', kind: 'linha', projectId: P, coords: LINE });
    expect(r.changes.some((c) => c.entity === 'project' && c.id === P)).toBe(true);
    expect(r.changes.some((c) => c.entity === 'pk_ref')).toBe(true);
  });
  it('receção incremental: só o que mudou desde o cursor', async () => {
    expect((await pull(B, cursor)).changes).toEqual([]);
    await push(A, [{ op_id: randomUUID(), entity: 'measurement', id: M, base_rev: 4, data: clientMeasurement(M, 'linha', LINE, { name: 'Nova versão' }) }]);
    const r = await pull(B, cursor);
    expect(r.changes.map((c) => [c.id, c.rev])).toEqual([[M, 5]]);
    expect(BigInt(r.cursor)).toBeGreaterThan(BigInt(cursor));
  });
  it('receção de um projeto inteiro (ex.: novo membro)', async () => {
    await asUser(db, A);
    await db.query(`insert into rm.project_members (project_id, user_id, role) values ($1, $2, 'leitor')`, [P, D]);
    const r = await pull(D, '0', P);
    expect(r.changes.map((c) => c.entity).sort()).toContain('measurement');
  });
});

describe('geometria e cálculos', () => {
  it('área, pontos e percurso (com quebras) ficam iguais ao cliente após ida e volta', async () => {
    const area: LonLat[] = [[-8.43, 40.2], [-8.42, 40.2], [-8.42, 40.21], [-8.43, 40.21]];
    const pts: LonLat[] = [[-8.4, 40.1], [-8.41, 40.11]];
    const perc: LonLat[] = [[-8.4, 40.2], [-8.399, 40.2], [-8.398, 40.201], [-8.39, 40.205], [-8.389, 40.205]];
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const res = await push(A, [
      { op_id: randomUUID(), entity: 'measurement', id: ids[0], base_rev: null, data: clientMeasurement(ids[0], 'area', area) },
      { op_id: randomUUID(), entity: 'measurement', id: ids[1], base_rev: null, data: clientMeasurement(ids[1], 'pontos', pts) },
      { op_id: randomUUID(), entity: 'measurement', id: ids[2], base_rev: null, data: clientMeasurement(ids[2], 'percurso', perc, { breaks: [3], origin: 'gps' }) },
    ]);
    expect(res.map((r) => r.status)).toEqual(['aplicada', 'aplicada', 'aplicada']);
    const back = await q<{ j: { coords: LonLat[]; breaks: number[] | null } }>(B, 'select rm.entity_json($1, id) j from rm.measurements where id = any($2) order by kind', ['measurement', ids]);
    expect(back.map((b) => b.j.coords)).toEqual([area, pts, perc]);
    expect(back[2].j.breaks).toEqual([3]);
  });
  it('comprimento e área do RoadMeasure coincidem com o PostGIS (geografia WGS84) a menos de 1 mm', async () => {
    const rows = await q<{ kind: string; length_m: number; postgis_length_m: number | null; area_m2: number; postgis_area_m2: number | null }>(A, 'select * from rm.measurement_checks');
    const checked = rows.filter((r) => r.postgis_length_m !== null);
    expect(checked.length).toBeGreaterThanOrEqual(2);
    for (const r of checked) expect(Math.abs(r.length_m - r.postgis_length_m!)).toBeLessThan(0.001);
    for (const r of rows.filter((x) => x.postgis_area_m2 !== null)) expect(Math.abs(r.area_m2 - r.postgis_area_m2!) / r.area_m2).toBeLessThan(1e-6);
  });
});
