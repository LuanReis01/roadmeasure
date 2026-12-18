/** Histórico das calibrações de PK: motor de sincronização real contra as migrações reais (PGlite). Dados FICTÍCIOS. */
import './browser-env';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb } from '../src/features/measure/db';
import { pkDb } from '../src/features/pk/db';
import type { CalibrationRecord } from '../src/features/pk/calibrations';
import { createReference, setReferenceStatus } from '../src/features/pk/refsDb';
import { calibFromServer, pendingCalibrations } from '../src/features/sync/calibSync';
import { RemoteError, type Remote } from '../src/features/sync/remote';
import { syncOnce } from '../src/features/sync/syncEngine';

const A = '00000000-0000-4000-8000-0000000014a1';
const B = '00000000-0000-4000-8000-0000000014b1';
let db: PGlite;

async function q<T>(uid: string, sql: string, p: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(sql, p)).rows[0].r;
}
const remote = (uid: string, calibrations = true): Remote => ({
  push: (ops) => q(uid, 'select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)]),
  pull: (since, project = null) => q(uid, 'select rm.sync_pull($1, $2) r', [since, project]),
  myProjects: () => q(uid, 'select rm.my_projects() r'),
  calibrations: calibrations
    ? { push: (i) => q(uid, 'select rm.pk_calib_push($1::jsonb) r', [JSON.stringify(i)]), pull: (s) => q(uid, 'select rm.pk_calib_pull($1) r', [s]) }
    : { push: () => Promise.reject(new RemoteError('Could not find the function', 404, 'PGRST202')), pull: () => Promise.reject(new RemoteError('Could not find the function', 404, 'PGRST202')) },
});
const record = (refId: string, o: Partial<CalibrationRecord> = {}): CalibrationRecord => ({
  id: crypto.randomUUID(), at: new Date().toISOString(), kind: 'confirmacao', refId, road: 'A9', pkConfirmed: 10500, pkBefore: 10450, pkAfter: 10500, diff: 50, source: 'Ensaio', scope: 'local',
  segment: { pkFrom: 10000, pkTo: 11000, length: 1000 }, refsUsed: ['a'], method: 'm', message: '', lon: -8.5, lat: 40, accuracy: 5, direction: null, result: 'aplicada', confidence: 'alta', reason: '', user: 'Ana', deviceId: 'd', syncedAt: null, ...o,
});
const newRef = () => createReference({ road: 'A9', pk: 10500, lon: -8.5, lat: 40, accuracy: 5, direction: null, heading: null, coordSource: 'gps', observedIn: 'marco', user: 'Ana', notes: '', observedAt: new Date().toISOString() });

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Técnico A (teste)');
  await createUser(db, B, 'Técnico B (teste)');
  await measureDb.open();
  await syncOnce(remote(A), A); // marca o início da sincronização desta conta
}, 120000);

describe('sincronização das calibrações', () => {
  it('sem a migração 0013: o resto sincroniza e o registo fica por enviar', async () => {
    const r = await newRef();
    await pkDb.calibrations.add(record(r.id));
    expect(await pendingCalibrations()).toHaveLength(0); // a referência ainda não está no servidor
    const rep = await syncOnce(remote(A, false), A);
    expect(rep.refs.applied).toBe(1);
    expect(rep.calibrations).toEqual({ sent: 0, received: 0, unavailable: true });
    expect(await pendingCalibrations()).toHaveLength(1);
  });

  it('com a 0013: envia uma vez, repetir não duplica', async () => {
    expect((await syncOnce(remote(A), A)).calibrations).toEqual({ sent: 1, received: 0, unavailable: false });
    expect((await syncOnce(remote(A), A)).calibrations).toEqual({ sent: 0, received: 0, unavailable: false });
    expect(await pkDb.calibrations.count()).toBe(1);
  });

  it('confirmar e reverter sem rede: os dois registos chegam ao outro aparelho, com a referência anulada', async () => {
    const r = await newRef();
    await pkDb.calibrations.add(record(r.id, { at: '2026-12-18T10:00:00.000Z' }));
    await setReferenceStatus(r.id, 'rejeitada', 'engano');
    await pkDb.calibrations.add(record(r.id, { at: '2026-12-18T10:01:00.000Z', kind: 'reversao', result: 'revertida' }));
    expect((await syncOnce(remote(A), A)).calibrations.sent).toBe(2);
    // outro aparelho, de um colega
    await pkDb.calibrations.clear();
    await pkDb.refs.clear();
    const rep = await syncOnce(remote(B), B);
    expect(rep.calibrations.received).toBe(3);
    expect((await pkDb.refs.get(r.id))?.status).toBe('rejeitada');
    const got = await pkDb.calibrations.where('refId').equals(r.id).sortBy('at');
    expect(got.map((c) => c.kind)).toEqual(['confirmacao', 'reversao']);
    expect(got[0]).toMatchObject({ pkBefore: 10450, segment: { pkFrom: 10000, pkTo: 11000 } });
    expect(got[0].syncedAt).toBeTruthy();
  });

  it('o nome de um conjunto importado não vai para o histórico da equipa', async () => {
    await pkDb.datasets.add({ id: 'x', name: 'Concessão reservada', classification: 'oficial', entity: '', reference: '', notes: '', fileName: '', importedAt: '', markerCount: 0, axisCount: 0, enabled: true });
    const r = await newRef();
    const c = record(r.id, { source: 'Concessão reservada' });
    await pkDb.calibrations.add(c);
    await syncOnce(remote(A), A);
    const all = await q<{ items: { id: string; source: string }[] }>(B, 'select rm.pk_calib_pull(0) r');
    expect(all.items.find((i) => i.id === c.id)?.source).toBe('Conjunto importado');
    expect((await pkDb.calibrations.get(c.id))?.source).toBe('Concessão reservada');
  });

  it('falha de rede não se confunde com função em falta', async () => {
    const bad = { ...remote(A), calibrations: { push: () => Promise.reject(new Error('Sem rede')), pull: () => Promise.reject(new Error('Sem rede')) } };
    await expect(syncOnce(bad, A)).rejects.toThrow('Sem rede');
  });

  it('registo recebido sem o mínimo é ignorado', () => {
    expect(calibFromServer({ id: 'x', refId: 'y', kind: 'confirmacao', result: 'aplicada' }, 'agora')).toBeNull();
    expect(calibFromServer({ ...record('y'), segment: { pkFrom: 'a' }, confidence: 'total' }, 'agora')).toMatchObject({ segment: null, confidence: null });
  });
});
