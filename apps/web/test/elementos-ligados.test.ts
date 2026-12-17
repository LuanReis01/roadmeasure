/**
 * E9 + migração 0010: os membros de um levantamento ligado recebem o elemento (só leitura), mas só
 * quando a ligação foi feita por quem é dono/editor desse levantamento. Base central real (PGlite com as
 * migrações reais), antes e depois da 0010, e receção no aparelho do colega. Dados FICTÍCIOS.
 */
import './browser-env';
import Dexie from 'dexie';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb, type LocalProject } from '../src/features/measure/db';
import { LINKED_ONLY, listElements, updateElement } from '../src/features/elements/elementRepo';
import { elementToServer } from '../src/features/elements/elementSync';
import type { OpResult, PullResult, Remote, RemoteProject, ServerOp } from '../src/features/sync/remote';
import { syncOnce } from '../src/features/sync/syncEngine';

const A = '00000000-0000-4000-8000-00000000a010'; // dono de P (origem) e de S (ligado)
const B = '00000000-0000-4000-8000-00000000b010'; // leitor de S, não é membro de P
const C = '00000000-0000-4000-8000-00000000c010'; // editor de P, não é membro de S
const D = '00000000-0000-4000-8000-00000000d010'; // dono de T, sem relação com P/S
const P = crypto.randomUUID();
const S = crypto.randomUUID();
const T = crypto.randomUUID();

let db: PGlite;
const remote = (uid: string): Remote => ({
  async push(ops: ServerOp[]) {
    await asUser(db, uid);
    return (await db.query<{ r: OpResult[] }>('select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)])).rows[0].r;
  },
  async pull(since: string, project: string | null = null) {
    await asUser(db, uid);
    return (await db.query<{ r: PullResult }>('select rm.sync_pull($1, $2) r', [since, project])).rows[0].r;
  },
  async myProjects() {
    await asUser(db, uid);
    return (await db.query<{ r: RemoteProject[] }>('select rm.my_projects() r')).rows[0].r;
  },
});
const el = (project: string, surveys: string[], notes = '') => ({
  projectId: project, category: 'Sinalização vertical', type: 'Sinal de perigo', geomKind: 'ponto', coords: [[-8.4, 40.001]],
  road: 'EN1', sentido: 'crescente', pk: 111, pkEnd: null, pkSource: 'calculado', pkQuality: 'interpolado', state: 'bom',
  notes, accuracy: 4, origin: 'gps', surveys, createdBy: 'teste', updatedBy: 'teste', deviceId: 'd',
});
const pushEl = async (uid: string, id: string, base: number | null, data: Record<string, unknown>) =>
  (await remote(uid).push([{ op_id: crypto.randomUUID(), entity: 'element', id, base_rev: base, data }]))[0];
const sees = async (uid: string, id: string) => {
  await asUser(db, uid);
  return (await db.query(`select 1 from rm.elements where id = $1`, [id])).rows.length === 1;
};
const verified = async (id: string) => {
  await asAdmin(db);
  return (await db.query<{ v: string[] }>(`select surveys_verified v from rm.elements where id = $1`, [id])).rows[0].v;
};

const OLD = crypto.randomUUID(); // ligado antes da 0010 (A é dono de S: fica confirmado)
const OLD_BAD = crypto.randomUUID(); // ligado antes da 0010 por C (não é membro de S: não fica)
const NEW = crypto.randomUUID();

beforeAll(async () => {
  db = await createDb('0009');
  for (const [u, n] of [[A, 'Dono A'], [B, 'Leitor B'], [C, 'Editor C'], [D, 'Dono D']]) await createUser(db, u, `${n} 0010 (teste)`);
  for (const [u, id] of [[A, P], [A, S], [D, T]]) {
    const [r] = await remote(u).push([{ op_id: crypto.randomUUID(), entity: 'project', id, base_rev: null, data: { name: `Levantamento ${id.slice(0, 4)} (teste)`, deviceId: 'd' } }]);
    expect(r.status).toBe('aplicada');
  }
  await asUser(db, A);
  await db.query(`select rm.add_member($1, $2, 'leitor')`, [S, `${B}@teste.invalid`]);
  await db.query(`select rm.add_member($1, $2, 'editor')`, [P, `${C}@teste.invalid`]);
  expect((await pushEl(A, OLD, null, el(P, [S]))).status).toBe('aplicada');
  expect((await pushEl(C, OLD_BAD, null, el(P, [S]))).status).toBe('aplicada');
}, 120000);

describe('0010: elementos nos levantamentos ligados', () => {
  it('sem a 0010: o leitor de S não vê o elemento de P', async () => {
    expect(await sees(B, OLD)).toBe(false);
    expect((await remote(B).pull('0', S)).changes.some((c) => c.entity === 'element')).toBe(false);
  });

  it('aplicada (repetível): ligações antigas confirmadas só se o autor era dono/editor do levantamento ligado', async () => {
    await applyMigration(db, '0010_elementos_ligados.sql');
    await applyMigration(db, '0010_elementos_ligados.sql');
    expect(await verified(OLD)).toEqual([S]);
    expect(await verified(OLD_BAD)).toEqual([]);
    expect(await sees(B, OLD)).toBe(true);
    expect(await sees(B, OLD_BAD)).toBe(false);
    // revisão e histórico intactos
    await asAdmin(db);
    expect((await db.query<{ rev: number; surveys: string[] }>(`select rev, surveys from rm.elements where id = $1`, [OLD_BAD])).rows[0]).toEqual({ rev: 1, surveys: [S] });
    // anunciado no registo: o aparelho de B recebe-o pelo cursor normal; o projeto inteiro também o inclui
    expect((await remote(B).pull('0')).changes.filter((c) => c.entity === 'element').map((c) => c.id)).toEqual([OLD]);
    expect((await remote(B).pull('0', S)).changes.filter((c) => c.entity === 'element').map((c) => c.id)).toEqual([OLD]);
  });

  it('nova ligação: conta só se quem liga for dono/editor do levantamento ligado; o valor enviado é ignorado', async () => {
    expect((await pushEl(A, NEW, null, { ...el(P, [S, T]), surveysVerified: [T] })).status).toBe('aplicada');
    expect(await verified(NEW)).toEqual([S]); // T é de D: a ligação fica guardada, mas não dá leitura
    expect(await sees(B, NEW)).toBe(true);
    expect(await sees(D, NEW)).toBe(false);
    expect((await remote(D).pull('0')).changes.some((c) => c.entity === 'element')).toBe(false);
  });

  it('um editor que não é membro de S altera o elemento: a ligação a S mantém-se confirmada', async () => {
    const [r] = (await remote(C).pull('0')).changes.filter((c) => c.id === NEW);
    expect((await pushEl(C, NEW, r.rev, { ...r.data, notes: 'Alterado por C' })).status).toBe('aplicada');
    expect(await verified(NEW)).toEqual([S]);
    // C tenta acrescentar T (de D): não confirma
    const [r2] = (await remote(C).pull('0')).changes.filter((c) => c.id === NEW);
    await pushEl(C, NEW, r2.rev, { ...r2.data, surveys: [S, T] });
    expect(await verified(NEW)).toEqual([S]);
    // retirar a ligação retira a leitura
    const [r3] = (await remote(A).pull('0')).changes.filter((c) => c.id === NEW);
    await pushEl(A, NEW, r3.rev, { ...r3.data, surveys: [] });
    expect(await sees(B, NEW)).toBe(false);
    await pushEl(A, NEW, r3.rev + 1, { ...r3.data, surveys: [S] });
    expect(await sees(B, NEW)).toBe(true);
  });

  it('o leitor de S não altera o elemento nem o consegue ligar a outro levantamento', async () => {
    const [r] = (await remote(B).pull('0')).changes.filter((c) => c.id === OLD);
    expect((await pushEl(B, OLD, r.rev, { ...r.data, notes: 'B' })).status).toBe('recusada');
    expect((await pushEl(B, crypto.randomUUID(), null, el(P, [S]))).status).toBe('recusada');
  });

  it('no aparelho de B: aparece em S, só para consulta, sem criar o levantamento P', async () => {
    await Dexie.delete('roadmeasure-measure');
    await measureDb.open();
    await syncOnce(remote(B), B);
    expect(await measureDb.projects.get(P)).toBeUndefined();
    const list = await listElements([S]);
    expect(list.map((e) => e.id).sort()).toEqual([NEW, OLD].sort());
    expect(list.every((e) => e.projectId === P)).toBe(true);
    await expect(updateElement(OLD, { notes: 'B' })).rejects.toThrow(LINKED_ONLY);
    expect(await measureDb.outbox.count()).toBe(0);
  });

  it('ao enviar, ligações a levantamentos que não estão no aparelho mantêm-se (não se perdem em silêncio)', () => {
    const local = { id: 'loc-1', name: 'x', createdAt: '', remoteId: P, remoteRev: 1, role: 'editor' } as LocalProject;
    const semRemoto = { id: 'loc-2', name: 'y', createdAt: '', remoteId: null, remoteRev: null, role: null } as unknown as LocalProject;
    const projects = new Map([[local.id, local], [semRemoto.id, semRemoto]]);
    const e = { surveys: [S, 'loc-2', 'nao-e-uuid'] } as never;
    expect(elementToServer(e, P, projects).surveys).toEqual([S]);
  });
});
