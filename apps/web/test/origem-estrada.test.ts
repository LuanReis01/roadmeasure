/**
 * E5: origem "estrada" (medição por seguimento da estrada), separada de desenho, GPS e PK.
 *  - Dexie v3 → v4: as medições antigas calculadas pela estrada mudam só de origem (cópia prévia,
 *    histórico, sem reenvio); as outras ficam intactas;
 *  - metadados do cálculo; editar a geometria torna-a "desenho";
 *  - base central (PGlite com as migrações reais): sem a 0006 a origem nova é recusada e fica na fila
 *    com uma mensagem clara; com a 0006 é aceite (reenvio automático), as medições antigas do servidor
 *    são convertidas com revisão e histórico, e a migração pode ser repetida sem efeito.
 * Dados FICTÍCIOS.
 */
import './browser-env';
import Dexie from 'dexie';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asUser, createDb, createUser } from '../../../db/test/pg';
import { MeasureDb, ROAD_NOTE_PREFIX, isLegacyRoadMeasurement, measureDb, quantities, type Measurement } from '../src/features/measure/db';
import { createMeasurement, measurementHistory, pendingOps } from '../src/features/measure/measureRepo';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { planTwoPointMeasurement } from '../src/features/measure/roadMeasure';
import { setUserName } from '../src/features/pk/identity';
import type { OpResult, PullResult, Remote, RemoteProject, ServerOp } from '../src/features/sync/remote';
import { refusalText, syncOnce } from '../src/features/sync/syncEngine';

const LINE: [number, number][] = [
  [-8.61, 41.15],
  [-8.6, 41.155],
  [-8.59, 41.16],
];
const ROAD_NOTES = `${ROAD_NOTE_PREFIX} (IP) (A1). Pontos encaixados no eixo (afastamento 3.2 m e 1.0 m).`;

describe('E5: regra das medições antigas pela estrada', () => {
  it('só linhas com a nota gerada, origem desenho/GPS e geometria nunca alterada', () => {
    const m = { kind: 'linha' as const, origin: 'desenho' as const, notes: ROAD_NOTES };
    expect(isLegacyRoadMeasurement(m, [])).toBe(true);
    expect(isLegacyRoadMeasurement({ ...m, origin: 'gps' }, [])).toBe(true);
    expect(isLegacyRoadMeasurement({ ...m, origin: 'pk' }, [])).toBe(false);
    expect(isLegacyRoadMeasurement({ ...m, kind: 'distancia' }, [])).toBe(false);
    expect(isLegacyRoadMeasurement({ ...m, notes: 'Linha desenhada' }, [])).toBe(false);
    expect(isLegacyRoadMeasurement(m, [{ changes: { name: { from: 'a', to: 'b' } } }])).toBe(true);
    expect(isLegacyRoadMeasurement(m, [{ changes: { coords: { from: [], to: [] } } }])).toBe(false);
  });
});

describe('E5: migração Dexie v3 → v4', () => {
  it('converte só as medições antigas pela estrada; cópia prévia; histórico; quantidades, revisão e fila iguais', async () => {
    const name = 'rm-migracao-v4';
    const v3 = new Dexie(name);
    v3.version(1).stores({ measurements: 'id, kind, origin, road, updatedAt' });
    v3.version(2).stores({
      measurements: 'id, kind, origin, road, updatedAt, projectId, trackId',
      history: 'id, measurementId, at',
      outbox: '++seq, &opId, entityId',
      projects: 'id',
      backups: 'id, at',
      tracks: 'id, status, updatedAt',
      trackPoints: '++id, trackId, [trackId+seq]',
    });
    v3.version(3).stores({ trackEdits: 'id, trackId, [trackId+seq], at' });
    await v3.open();
    const common = { kind: 'linha', coords: LINE, width: null, multiplier: 1, road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null, projectId: 'local', rev: 2, deviceId: 'd', createdBy: 'T', updatedBy: 'T', deletedAt: null, calcVersion: 1, breaks: null, trackId: null, createdAt: '2026-01-01', updatedAt: '2026-01-02' };
    await v3.table('measurements').bulkAdd([
      { ...common, id: 'estrada-1', name: 'Pela estrada 1 (A1)', origin: 'desenho', notes: ROAD_NOTES },
      { ...common, id: 'estrada-gps', name: 'Pela estrada 2', origin: 'gps', notes: ROAD_NOTES, gpsAccuracy: 6 },
      { ...common, id: 'estrada-editada', name: 'Pela estrada 3', origin: 'desenho', notes: ROAD_NOTES },
      { ...common, id: 'desenhada', name: 'Linha 1', origin: 'desenho', notes: '' },
      { ...common, id: 'entre-pk', name: 'PK', origin: 'pk', notes: '' },
    ]);
    await v3.table('history').add({ id: 'h1', measurementId: 'estrada-editada', at: '2026-01-02', user: 'T', deviceId: 'd', action: 'editada', rev: 2, changes: { coords: { from: [], to: LINE } } });
    v3.close();

    const v4 = new MeasureDb(name);
    await v4.open();
    expect(v4.verno).toBe(8); // + v5 (E7) e v6 (E9): só tabelas novas
    const all = new Map((await v4.measurements.toArray()).map((m) => [m.id, m]));
    expect(all.get('estrada-1')).toMatchObject({ origin: 'estrada', route: { metodo: 'rrn-caminho-mais-curto', legado: true, origemAnterior: 'desenho' }, rev: 2, coords: LINE, notes: ROAD_NOTES });
    expect(all.get('estrada-gps')).toMatchObject({ origin: 'estrada', route: { origemAnterior: 'gps' }, gpsAccuracy: 6 });
    expect(all.get('estrada-editada')!.origin).toBe('desenho'); // geometria alterada: já não é a calculada
    expect(all.get('desenhada')!.origin).toBe('desenho');
    expect(all.get('entre-pk')!.origin).toBe('pk');
    expect(quantities(all.get('estrada-1')!).main.value).toBeCloseTo(quantities({ ...all.get('estrada-1')!, origin: 'desenho' } as Measurement).main.value, 9);
    const backups = await v4.backups.toArray();
    expect(backups).toHaveLength(1);
    expect(JSON.parse(backups[0].json).measurements.map((m: Measurement) => [m.id, m.origin])).toEqual([
      ['estrada-1', 'desenho'],
      ['estrada-gps', 'gps'],
    ]);
    const h = await v4.history.where('measurementId').equals('estrada-1').toArray();
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ action: 'migrada', rev: 2, changes: { origin: { from: 'desenho', to: 'estrada' } } });
    expect(await v4.outbox.count()).toBe(0); // não é reenviada: a base central aplica a mesma regra (0006)
    v4.close();
  });
});

describe('E5: medição pela estrada no aparelho', () => {
  beforeAll(async () => {
    setUserName('Técnico E5 (teste)');
    await measureDb.open();
  });

  it('o plano de 2 pontos guarda os metadados do cálculo; em linha reta não há metadados', () => {
    const ok = planTwoPointMeasurement(LINE[0], LINE[2], { coords: LINE, length: 1500, snapStart: 3.21, snapEnd: 0.96, refs: ['A1', 'IC2'] }, () => 0);
    expect(ok.route).toMatchObject({ metodo: 'rrn-caminho-mais-curto', estradas: ['A1', 'IC2'], inicio: LINE[0], fim: LINE[2], encaixeInicio: 3.2, encaixeFim: 1 });
    expect(ok.route!.rede).toMatch(/Rede Rodoviária Nacional/);
    expect(ok.notes.startsWith(ROAD_NOTE_PREFIX)).toBe(true);
    expect(planTwoPointMeasurement(LINE[0], LINE[2], 'sem-ligacao', () => 0).route).toBeNull();
  });

  it('abrir e guardar sem alterar a geometria mantém a origem; alterar a geometria torna-a "desenho" (com histórico)', async () => {
    const m = await createMeasurement({ ...baseFields(), name: 'Pela estrada 9', origin: 'estrada', route: { metodo: 'rrn-caminho-mais-curto', estradas: ['A1'] }, notes: ROAD_NOTES });
    const st = useMeasureStore.getState();
    await st.load();
    st.editGeometry(m.id);
    await useMeasureStore.getState().finish();
    expect((await measureDb.measurements.get(m.id))!).toMatchObject({ origin: 'estrada', rev: 1 });

    useMeasureStore.getState().editGeometry(m.id);
    useMeasureStore.getState().setCoords([LINE[0], [-8.6, 41.156], LINE[2]]);
    await useMeasureStore.getState().finish();
    const after = (await measureDb.measurements.get(m.id))!;
    expect(after).toMatchObject({ origin: 'desenho', route: null, rev: 2 });
    const h = await measurementHistory(m.id);
    expect(h[h.length - 1].changes).toMatchObject({ origin: { from: 'estrada', to: 'desenho' }, route: { from: { metodo: 'rrn-caminho-mais-curto' }, to: null } });
  });
});

function baseFields() {
  return { kind: 'linha' as const, coords: LINE, width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null };
}

describe('E5: base central (migração 0006)', () => {
  const A = '00000000-0000-4000-8000-0000000000e5';
  let db: PGlite;
  const remote = (): Remote => ({
    async push(ops: ServerOp[]) {
      await asUser(db, A);
      return (await db.query<{ r: OpResult[] }>('select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)])).rows[0].r;
    },
    async pull(since: string, project: string | null = null) {
      await asUser(db, A);
      return (await db.query<{ r: PullResult }>('select rm.sync_pull($1, $2) r', [since, project])).rows[0].r;
    },
    async myProjects() {
      await asUser(db, A);
      return (await db.query<{ r: RemoteProject[] }>('select rm.my_projects() r')).rows[0].r;
    },
  });
  const P = '00000000-0000-4000-8000-00000000e5e5';
  const op = (entity: string, id: string, base: number | null, data: Record<string, unknown>): ServerOp => ({ op_id: crypto.randomUUID(), entity: entity as ServerOp['entity'], id, base_rev: base, data: { deviceId: 'outro', ...data } });
  const srvLine = (name: string, notes: string, coords = LINE) => ({ projectId: P, kind: 'linha', name, coords, origin: 'desenho', notes, calcVersion: 1, calc: { length_m: 1, quantity: 1, unit: 'm' } });
  const ids = { legado: crypto.randomUUID(), editado: crypto.randomUUID(), normal: crypto.randomUUID() };
  const row = async (id: string) => {
    await asUser(db, A);
    return (await db.query<{ j: Record<string, unknown> }>(`select rm.entity_json('measurement', $1) j`, [id])).rows[0].j;
  };

  beforeAll(async () => {
    db = await createDb('0005'); // base central ainda sem a 0006
    await createUser(db, A, 'Técnico E5 (teste)');
    const r = await remote().push([
      op('project', P, null, { name: 'Projeto E5' }),
      op('measurement', ids.legado, null, srvLine('Pela estrada 1', ROAD_NOTES)),
      op('measurement', ids.editado, null, srvLine('Pela estrada 2', ROAD_NOTES)),
      op('measurement', ids.normal, null, srvLine('Linha', 'desenhada à mão')),
    ]);
    expect(r.map((x) => x.status)).toEqual(['aplicada', 'aplicada', 'aplicada', 'aplicada']);
    // a 2.ª foi editada depois (geometria alterada) → já não é a calculada
    const [e] = await remote().push([op('measurement', ids.editado, 1, srvLine('Pela estrada 2', ROAD_NOTES, [LINE[0], [-8.6, 41.157], LINE[2]]))]);
    expect(e.status).toBe('aplicada');
  }, 120000);

  it('sem a 0006: a origem "estrada" é recusada e fica na fila com uma mensagem clara (não é dada como sincronizada)', async () => {
    const m = await createMeasurement({ ...baseFields(), name: 'Pela estrada local', origin: 'estrada', route: { metodo: 'rrn-caminho-mais-curto', estradas: ['A1'], encaixeInicio: 2 }, notes: ROAD_NOTES });
    const rep = await syncOnce(remote(), A);
    expect(rep.refused).toBeGreaterThanOrEqual(1);
    const ops = await pendingOps();
    const mine = ops.find((o) => o.entityId === m.id)!;
    expect(mine.error!.code).toBe('23514');
    expect(mine.error!.message).toMatch(/migração 0006/);
    expect((await measureDb.measurements.get(m.id))!.syncRev ?? null).toBeNull();
    expect(refusalText({ code: '42501', error: 'Sem permissão.' })).toBe('Sem permissão.');
    (globalThis as { __e5Local?: string }).__e5Local = m.id;
  });

  it('com a 0006: converte só a medição antiga pela estrada (revisão + histórico), sem mudar geometria nem comprimento', async () => {
    const before = await row(ids.legado);
    await applyMigration(db, '0006_origem_estrada.sql');
    const after = await row(ids.legado);
    expect(after).toMatchObject({ origin: 'estrada', rev: Number(before.rev) + 1, route: { metodo: 'rrn-caminho-mais-curto', legado: true, origemAnterior: 'desenho' } });
    expect(after.coords).toEqual(before.coords);
    expect(after.calc).toEqual(before.calc);
    expect((await row(ids.editado)).origin).toBe('desenho');
    expect((await row(ids.normal)).origin).toBe('desenho');
    await asUser(db, A);
    const h = await db.query<{ action: string; reason: string; changes: Record<string, unknown> }>(`select action, reason, changes from rm.history where entity_id = $1 order by id desc limit 1`, [ids.legado]);
    expect(h.rows[0].action).toBe('editada');
    expect(h.rows[0].reason).toMatch(/Migração 0006/);
    expect(h.rows[0].changes).toHaveProperty('origin');
    // repetir a migração não muda nada
    await applyMigration(db, '0006_origem_estrada.sql');
    expect((await row(ids.legado)).rev).toBe(after.rev);
  });

  it('com a 0006: a medição recusada é reenviada sozinha, com a origem e os metadados do cálculo', async () => {
    const id = (globalThis as { __e5Local?: string }).__e5Local!;
    const rep = await syncOnce(remote(), A);
    expect(rep.refused).toBe(0);
    expect((await pendingOps()).find((o) => o.entityId === id)).toBeUndefined();
    const s = await row(id);
    expect(s).toMatchObject({ origin: 'estrada', route: { metodo: 'rrn-caminho-mais-curto', estradas: ['A1'], encaixeInicio: 2 } });
    // a medição antiga convertida no servidor chega a este dispositivo com a origem nova
    const recv = await measureDb.measurements.get(ids.legado);
    expect(recv).toMatchObject({ origin: 'estrada', route: { legado: true } });
  });

  it('com a 0006: as outras origens continuam aceites e uma origem desconhecida continua recusada', async () => {
    const [ok] = await remote().push([op('measurement', crypto.randomUUID(), null, { ...srvLine('GPS', ''), origin: 'gps' })]);
    expect(ok.status).toBe('aplicada');
    const [bad] = await remote().push([op('measurement', crypto.randomUUID(), null, { ...srvLine('X', ''), origin: 'inventada' })]);
    expect(bad).toMatchObject({ status: 'recusada', code: '23514' });
  });
});
