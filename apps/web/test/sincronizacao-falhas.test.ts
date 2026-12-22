/**
 * v0.46.0, sincronização quando a rede falha a meio: motor real (IndexedDB em memória) contra as
 * migrações reais (PGlite), com RLS. Dados FICTÍCIOS.
 */
import './browser-env';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { LOCAL_PROJECT_ID, measureDb } from '../src/features/measure/db';
import { createMeasurement } from '../src/features/measure/measureRepo';
import { createProject } from '../src/features/measure/projects';
import { setUserName } from '../src/features/pk/identity';
import { RemoteError, type Remote, type ServerOp } from '../src/features/sync/remote';
import { RECEIVING, SyncIncomplete, syncOnce } from '../src/features/sync/syncEngine';

const [A, B] = ['a1', 'b1'].map((x) => `00000000-0000-4000-8000-0000000046${x}`);
let db: PGlite;
/** Respostas a perder DEPOIS de o servidor gravar (criação de projetos). */
let lose = 0;

async function q<T>(uid: string, sql: string, p: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(sql, p)).rows[0]?.r as T;
}
const remote = (uid: string, more: Partial<Remote> = {}): Remote => ({
  async push(ops: ServerOp[]) {
    const r = await q<never>(uid, 'select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)]);
    if (lose > 0 && ops.some((o) => o.entity === 'project')) {
      lose--;
      throw new TypeError('Failed to fetch');
    }
    return r;
  },
  pull: (since, p = null) => q(uid, 'select rm.sync_pull($1, $2) r', [since, p]),
  myProjects: () => q(uid, 'select rm.my_projects() r'),
  ...more,
});
const line = (name: string, projectId?: string) =>
  createMeasurement({
    name, kind: 'linha', origin: 'desenho', coords: [[-8.2, 39.48], [-8.199, 39.481]], width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null, ...(projectId ? { projectId } : {}),
  } as Parameters<typeof createMeasurement>[0]);
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error('devia falhar'); }, (e: SyncIncomplete) => e);
async function onServer(sql: string): Promise<Record<string, unknown>[]> {
  await asAdmin(db);
  return (await db.query<Record<string, unknown>>(sql)).rows;
}

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Ana', 'ana@teste.invalid');
  await createUser(db, B, 'Bruno', 'bruno@teste.invalid');
  setUserName('Ana');
  await measureDb.open();
}, 120000);
beforeEach(async () => {
  lose = 0;
  localStorage.clear();
  setUserName('Ana');
  await measureDb.transaction('rw', measureDb.tables, () => Promise.all(measureDb.tables.map((t) => t.clear())));
  await measureDb.projects.put({ id: LOCAL_PROJECT_ID, name: 'Projeto local', createdAt: '2026-12-22T10:00:00Z' });
  await asAdmin(db);
  await db.query('truncate rm.projects cascade');
});

describe('a resposta do servidor perde-se ao criar um projeto', () => {
  it('a sincronização seguinte reconhece-o: um só projeto e a medição chega', async () => {
    const p = await createProject('Obra nova');
    await line('M1', p.id);
    lose = 1;
    await failure(syncOnce(remote(A), A));
    expect(await syncOnce(remote(A), A)).toMatchObject({ refused: 0, conflicts: 0 });
    expect(await measureDb.outbox.count()).toBe(0);
    expect(await onServer('select nome from rm.projects')).toEqual([{ nome: 'Obra nova' }]);
    expect(await onServer('select name as nome from rm.measurements')).toEqual([{ nome: 'M1' }]);
    expect(await measureDb.projects.get(p.id)).toMatchObject({ remoteId: p.id, role: 'dono', creating: null });
  });

  it('medições avulsas: por mais respostas que se percam, há um só "Projeto local"', async () => {
    await line('Avulsa');
    lose = 3;
    for (let i = 0; i < 3; i++) await syncOnce(remote(A), A).catch(() => undefined);
    await syncOnce(remote(A), A);
    expect(await onServer('select nome from rm.projects')).toEqual([{ nome: 'Projeto local' }]);
    expect(await measureDb.outbox.count()).toBe(0);
    // no aparelho também não aparece repetido
    expect(await measureDb.projects.count()).toBe(1);
  });

  it('o nome mudado antes de se saber que o projeto já lá estava também chega', async () => {
    const p = await createProject('Nome antigo');
    lose = 1;
    // sem receção: não se fica a saber que o projeto chegou
    await failure(syncOnce(remote(A, { myProjects: () => Promise.reject(new TypeError('Failed to fetch')) }), A));
    await measureDb.projects.update(p.id, { name: 'Nome novo' });
    await syncOnce(remote(A), A);
    expect(await onServer('select nome from rm.projects')).toEqual([{ nome: 'Nome novo' }]);
    expect((await measureDb.projects.get(p.id))!.name).toBe('Nome novo');
  });
});

describe('uma falha não trava o resto', () => {
  it('calibrações com erro: as Pinturas sincronizam na mesma e o erro é comunicado', async () => {
    await line('Avulsa');
    const asked: string[] = [];
    const production = new Proxy({}, {
      get: (_t, k: string) => async () => {
        asked.push(k);
        return { cursor: 0, manager: false, items: [], docs: [], settings: { data: {}, rev: 0, funcs: {} } };
      },
    }) as Remote['production'];
    const e = await failure(syncOnce(remote(A, { production, calibrations: { push: () => Promise.reject(new Error('x')), pull: () => Promise.reject(new Error('erro nas calibrações')) } }), A));
    expect(e).toBeInstanceOf(SyncIncomplete);
    expect(e.failures).toEqual([{ part: 'Calibrações de PK', message: 'erro nas calibrações' }]);
    expect(e.stopped).toBe(false);
    expect(e.report.applied).toBe(1);
    expect(asked).toContain('catalogPull');
    expect(asked).toContain('pull');
  });

  it('um projeto que o servidor recusa não impede as medições dos outros', async () => {
    const bad = await createProject('Recusado');
    const good = await createProject('Bom');
    await line('Do recusado', bad.id);
    await line('Do bom', good.id);
    const r = remote(A);
    const e = await failure(syncOnce({ ...r, push: (ops) => (ops.some((o) => o.id === bad.id) ? Promise.resolve([{ op_id: ops[0].op_id, status: 'recusada', error: 'recusado (ensaio)' }] as never) : r.push(ops)) }, A));
    expect(e.failures).toHaveLength(1);
    expect(e.failures[0].part).toContain('Recusado');
    expect(await onServer('select name as nome from rm.measurements')).toEqual([{ nome: 'Do bom' }]);
    expect(await measureDb.outbox.count()).toBe(1); // a do recusado continua à espera
  });

  it('sem ligação pára à segunda falha; sem sessão, à primeira', async () => {
    await line('Avulsa');
    let calls = 0;
    const down = (err: () => Error) => {
      calls = 0;
      const f = () => { calls++; return Promise.reject(err()); };
      return remote(A, { push: f, pull: f, myProjects: f });
    };
    const lost = await failure(syncOnce(down(() => new TypeError('Failed to fetch')), A));
    expect(lost).toMatchObject({ stopped: true });
    expect(lost.failures.map((f) => f.part)).toContain(RECEIVING);
    expect(calls).toBe(2);
    expect(await failure(syncOnce(down(() => new RemoteError('A sessão expirou.', 401)), A))).toMatchObject({ stopped: true });
    expect(calls).toBe(1);
    expect(await measureDb.outbox.count()).toBe(1);
  });
});

describe('aparelho já usado por duas contas antes desta versão', () => {
  it('o "Projeto local" da outra conta fica à parte, intacto, e nesta volta a poder medir-se', async () => {
    const mine = await line('Da Ana');
    await syncOnce(remote(A), A);
    const old = (await measureDb.projects.get(LOCAL_PROJECT_ID))!.remoteId!;
    await syncOnce(remote(B), B);
    expect(await measureDb.projects.get(old)).toMatchObject({ revoked: true });
    expect((await measureDb.measurements.get(mine.id))!.projectId).toBe(old);
    const own = await line('Do Bruno');
    expect(own.projectId).toBe(LOCAL_PROJECT_ID);
    await syncOnce(remote(B), B);
    const rows = await onServer("select me.name as nome, f.nome as dono from rm.measurements me join rm.project_members m on m.project_id = me.project_id and m.role = 'dono' join rm.profiles f on f.id = m.user_id order by 1");
    expect(rows).toEqual([{ nome: 'Da Ana', dono: 'Ana' }, { nome: 'Do Bruno', dono: 'Bruno' }]);
  });
});
