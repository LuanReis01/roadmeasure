/**
 * Sincronização de ponta a ponta: o motor real (Dexie em IndexedDB em memória) contra a base central
 * real (migrações db/migrations em PostgreSQL + PostGIS, PGlite), com RLS e utilizadores fictícios.
 * Simula outro dispositivo a escrever diretamente no servidor. Dados FICTÍCIOS.
 */
import './browser-env';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb, LOCAL_PROJECT_ID } from '../src/features/measure/db';
import { createMeasurement, measurementHistory, pendingOps, updateMeasurement } from '../src/features/measure/measureRepo';
import { setUserName } from '../src/features/pk/identity';
import { cleanEnvValue, type OpResult, type PullResult, type Remote, type RemoteProject, type ServerOp } from '../src/features/sync/remote';
import { conflicts, resolveKeepMine, resolveUseServer, syncCounts, syncOnce } from '../src/features/sync/syncEngine';

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
let db: PGlite;

/** Servidor = PGlite com as migrações reais, chamado como um utilizador autenticado. */
function pgRemote(uid: string): Remote {
  return {
    async push(ops: ServerOp[]) {
      await asUser(db, uid);
      const r = await db.query<{ r: OpResult[] }>('select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)]);
      return r.rows[0].r;
    },
    async pull(since: string, project: string | null = null) {
      await asUser(db, uid);
      const r = await db.query<{ r: PullResult }>('select rm.sync_pull($1, $2) r', [since, project]);
      return r.rows[0].r;
    },
    async myProjects() {
      await asUser(db, uid);
      const r = await db.query<{ r: RemoteProject[] }>('select rm.my_projects() r');
      return r.rows[0].r;
    },
  };
}
const remoteA = () => pgRemote(A);

/** Outro dispositivo do utilizador A a escrever diretamente no servidor. */
async function otherDevice(id: string, baseRev: number | null, data: Record<string, unknown>) {
  const [r] = await remoteA().push([{ op_id: crypto.randomUUID(), entity: 'measurement', id, base_rev: baseRev, data: { deviceId: 'outro-dispositivo', createdBy: 'Técnico A (tablet)', ...data } }]);
  return r;
}
async function server(id: string) {
  await asUser(db, A);
  const r = await db.query<{ j: Record<string, unknown> }>(`select rm.entity_json('measurement', $1) j`, [id]);
  return r.rows[0].j;
}

const LINE: [number, number][] = [[-8.61, 41.15], [-8.6, 41.155], [-8.59, 41.16]];
const AREA: [number, number][] = [[-8.61, 41.15], [-8.6, 41.15], [-8.6, 41.155], [-8.61, 41.155]];
const base = { origin: 'desenho' as const, width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null };

let lineId = '';
let areaId = '';
let projectRemote = '';

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Técnico A (teste)');
  await createUser(db, B, 'Técnico B (teste)');
  await asAdmin(db);
  setUserName('Técnico A (teste)');
  await measureDb.open();
}, 120000);

describe('configuração da base central', () => {
  it('limpa o valor colado com o nome da variável, aspas ou espaços (chave inválida → 401)', () => {
    const N = 'VITE_SUPABASE_ANON_KEY';
    expect(cleanEnvValue('sb_publishable_abc', N)).toBe('sb_publishable_abc');
    expect(cleanEnvValue(' VITE_SUPABASE_ANON_KEY=sb_publishable_abc \n', N)).toBe('sb_publishable_abc');
    expect(cleanEnvValue('"sb_publishable_abc"', N)).toBe('sb_publishable_abc');
    expect(cleanEnvValue("VITE_SUPABASE_ANON_KEY='sb_publishable_abc'", N)).toBe('sb_publishable_abc');
    expect(cleanEnvValue('', N)).toBeUndefined();
    expect(cleanEnvValue(undefined, N)).toBeUndefined();
    expect(cleanEnvValue('VITE_SUPABASE_URL=https://x.supabase.co', 'VITE_SUPABASE_URL')).toBe('https://x.supabase.co');
  });
});

describe('sincronização com a base central', () => {
  it('primeira sincronização: cria o projeto no servidor e envia as medições; só saem da fila depois de confirmadas', async () => {
    lineId = (await createMeasurement({ ...base, name: 'Linha L1', kind: 'linha', coords: LINE, width: 0.15 })).id;
    areaId = (await createMeasurement({ ...base, name: 'Zebrado Z1', kind: 'area', coords: AREA })).id;
    expect((await syncCounts()).pending).toBe(2);

    const r = await syncOnce(remoteA(), A);
    expect(r).toMatchObject({ sent: 2, applied: 2, conflicts: 0, refused: 0 });
    expect(await pendingOps()).toEqual([]);
    const p = await measureDb.projects.get(LOCAL_PROJECT_ID);
    expect(p?.remoteId).toBeTruthy();
    projectRemote = p!.remoteId!;
    expect((await measureDb.measurements.get(lineId))?.syncRev).toBe(1);

    const s = await server(lineId);
    expect(s).toMatchObject({ name: 'Linha L1', kind: 'linha', projectId: projectRemote, rev: 1, createdBy: 'Técnico A (teste)', coords: LINE });
    // comprimentos/áreas do RoadMeasure = PostGIS
    await asUser(db, A);
    const chk = await db.query<{ dl: number; da: number | null }>('select abs(postgis_length_m - length_m) dl, abs(postgis_area_m2 - area_m2) da from rm.measurement_checks');
    for (const c of chk.rows) {
      expect(c.dl).toBeLessThan(0.001);
      if (c.da !== null) expect(c.da).toBeLessThan(0.01);
    }
  });

  it('sem rede a alteração fica na fila; ao sincronizar passa à revisão seguinte no servidor', async () => {
    const failing: Remote = { push: () => Promise.reject(new Error('Sem rede')), pull: () => Promise.reject(new Error('Sem rede')), myProjects: () => Promise.reject(new Error('Sem rede')) };
    await updateMeasurement(lineId, { notes: 'eixo' });
    await expect(syncOnce(failing, A)).rejects.toThrow('Sem rede');
    expect((await pendingOps()).length).toBe(1);

    const r = await syncOnce(remoteA(), A);
    expect(r.applied).toBe(1);
    expect(await pendingOps()).toEqual([]);
    expect(await server(lineId)).toMatchObject({ notes: 'eixo', rev: 2 });
  });

  it('recebe medições novas e alterações feitas noutro dispositivo', async () => {
    const id = crypto.randomUUID();
    expect((await otherDevice(id, null, { projectId: projectRemote, kind: 'pontos', name: 'Sinais S1', origin: 'desenho', coords: [[-8.6, 41.15], [-8.601, 41.151]], calc: { count_un: 2, quantity: 2, unit: 'un' } })).status).toBe('aplicada');
    expect((await otherDevice(areaId, 1, { ...(await server(areaId)), name: 'Zebrado Z1 (corrigido)' })).status).toBe('aplicada');

    const r = await syncOnce(remoteA(), A);
    expect(r.received).toBe(2);
    const novo = await measureDb.measurements.get(id);
    expect(novo).toMatchObject({ name: 'Sinais S1', kind: 'pontos', projectId: LOCAL_PROJECT_ID, syncRev: 1, createdBy: 'Técnico A (tablet)' });
    const area = await measureDb.measurements.get(areaId);
    expect(area).toMatchObject({ name: 'Zebrado Z1 (corrigido)', syncRev: 2 });
    expect(area!.coords).toEqual(AREA);
    const h = await measurementHistory(areaId);
    expect(h.at(-1)).toMatchObject({ action: 'recebida', changes: { name: { from: 'Zebrado Z1', to: 'Zebrado Z1 (corrigido)' } } });
    // nada ficou por enviar e a repetição não traz nada de novo
    expect(await pendingOps()).toEqual([]);
    expect((await syncOnce(remoteA(), A)).received).toBe(0);
  });

  it('alteração simultânea: conflito, nada é sobreposto; "usar a do servidor" guarda a local no histórico', async () => {
    expect((await otherDevice(lineId, 2, { ...(await server(lineId)), name: 'Linha L1 (tablet)' })).status).toBe('aplicada');
    await updateMeasurement(lineId, { notes: 'eixo, pintura nova' });

    const r = await syncOnce(remoteA(), A);
    expect(r.conflicts).toBe(1);
    // servidor intacto, local intacto, operação na fila marcada como conflito
    expect(await server(lineId)).toMatchObject({ name: 'Linha L1 (tablet)', notes: 'eixo', rev: 3 });
    expect(await measureDb.measurements.get(lineId)).toMatchObject({ name: 'Linha L1', notes: 'eixo, pintura nova' });
    const c = await conflicts();
    expect(c).toHaveLength(1);
    expect(c[0].conflict).toMatchObject({ serverRev: 3 });
    expect(await syncCounts()).toMatchObject({ conflicts: 1, pending: 0 });
    // a receção também não sobrepõe a versão local
    await syncOnce(remoteA(), A);
    expect(await measureDb.measurements.get(lineId)).toMatchObject({ notes: 'eixo, pintura nova' });

    await resolveUseServer(c[0].seq!);
    expect(await measureDb.measurements.get(lineId)).toMatchObject({ name: 'Linha L1 (tablet)', notes: 'eixo', syncRev: 3 });
    const h = (await measurementHistory(lineId)).at(-1)!;
    expect(h.action).toBe('conflito');
    expect(h.changes.notes).toEqual({ from: 'eixo, pintura nova', to: 'eixo' });
    expect(await pendingOps()).toEqual([]);
  });

  it('"manter a minha" volta a enviar a partir da revisão do servidor; o servidor regista a substituição', async () => {
    expect((await otherDevice(lineId, 3, { ...(await server(lineId)), width: 0.2 })).status).toBe('aplicada');
    await updateMeasurement(lineId, { multiplier: 2 });
    expect((await syncOnce(remoteA(), A)).conflicts).toBe(1);

    const [c] = await conflicts();
    await resolveKeepMine(c.seq!);
    const r = await syncOnce(remoteA(), A);
    expect(r).toMatchObject({ applied: 1, conflicts: 0 });
    // a versão deste dispositivo (largura 0,15, ×2) substitui a do tablet (largura 0,2), com histórico no servidor
    expect(await server(lineId)).toMatchObject({ multiplier: 2, width: 0.15, rev: 5 });
    await asUser(db, A);
    const hist = await db.query<{ n: number }>(`select count(*)::int n from rm.history where entity_id = $1`, [lineId]);
    expect(hist.rows[0].n).toBe(5);
    expect(await pendingOps()).toEqual([]);
  });

  it('sem permissão no projeto: o servidor recusa e a medição fica na fila com o motivo', async () => {
    // o utilizador B (não é membro) tenta enviar uma medição para o projeto de A
    localStorage.setItem('roadmeasure.userName', 'Técnico B (teste)');
    const m = await createMeasurement({ ...base, name: 'Tentativa de B', kind: 'linha', coords: LINE });
    const r = await syncOnce(pgRemote(B), B);
    expect(r.refused).toBe(1);
    const op = (await pendingOps()).find((o) => o.entityId === m.id)!;
    expect(op.error).toMatchObject({ code: '42501' });
    expect(await syncCounts()).toMatchObject({ refused: 1 });
    await asUser(db, A);
    expect((await db.query(`select 1 from rm.measurements where id = $1`, [m.id])).rows).toHaveLength(0);
  });
});
