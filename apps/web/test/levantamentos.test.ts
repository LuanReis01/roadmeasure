/**
 * E8: levantamentos (o projeto é o levantamento — D6): validação dos dados, projeto local, e base
 * central real (PGlite com as migrações reais) antes e depois da migração 0007. Dados FICTÍCIOS.
 */
import './browser-env';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb } from '../src/features/measure/db';
import { createProject, normalizeSurvey, surveySummary } from '../src/features/measure/projects';
import { setUserName } from '../src/features/pk/identity';
import type { OpResult, PullResult, Remote, RemoteProject, ServerOp } from '../src/features/sync/remote';
import { publishProject, renameProject, updateSurvey } from '../src/features/sync/syncEngine';

describe('E8: dados do levantamento', () => {
  it('limpa, valida e retira os campos vazios', () => {
    expect(normalizeSurvey({ tipo: '  Inventário ', estrada: '', equipa: [' Ana', 'Rui', 'Ana', ''], inicio: '2027-03-01', fim: '2027-03-31', estado: 'em-curso' })).toEqual({
      tipo: 'Inventário',
      equipa: ['Ana', 'Rui'],
      inicio: '2027-03-01',
      fim: '2027-03-31',
      estado: 'em-curso',
    });
    expect(normalizeSurvey({})).toEqual({});
    expect(() => normalizeSurvey({ inicio: '2027-02-30' })).toThrow(/início inválida/);
    expect(() => normalizeSurvey({ inicio: '01/03/2027' })).toThrow(/AAAA-MM-DD/);
    expect(() => normalizeSurvey({ inicio: '2027-03-10', fim: '2027-03-01' })).toThrow(/anterior/);
    expect(() => normalizeSurvey({ estado: 'feito' as never })).toThrow(/Estado/);
    expect(() => normalizeSurvey({ tipo: 'x'.repeat(121) })).toThrow(/120/);
    expect(() => normalizeSurvey({ equipa: Array.from({ length: 31 }, (_, k) => `P${k}`) })).toThrow(/30/);
  });

  it('resumo de uma linha', () => {
    expect(surveySummary({ survey: { estado: 'planeado', tipo: 'Inspeção', estrada: 'EN1', inicio: '2027-01-02' } })).toBe('Planeado · Inspeção · EN1 · 2027-01-02 a …');
    expect(surveySummary({ survey: null })).toBe('');
  });

  it('projeto só deste dispositivo: altera logo, sem rede', async () => {
    await measureDb.open();
    const p = await createProject('Levantamento local');
    await updateSurvey(null, p.id, { description: ' EN1 inteira ', survey: { estrada: 'EN1', estado: 'planeado' } });
    expect(await measureDb.projects.get(p.id)).toMatchObject({ description: 'EN1 inteira', survey: { estrada: 'EN1', estado: 'planeado' } });
    await expect(updateSurvey(null, p.id, { survey: { fim: 'ontem' } })).rejects.toThrow(/inválida/);
    expect((await measureDb.projects.get(p.id))!.survey).toEqual({ estrada: 'EN1', estado: 'planeado' });
  });
});

describe('E8: base central (migração 0007)', () => {
  const A = '00000000-0000-4000-8000-0000000000e8';
  const B = '00000000-0000-4000-8000-0000000000e9';
  let db: PGlite;
  let localId = '';
  let remoteId = '';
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
  const serverProject = async (uid = A) => (await remote(uid).myProjects()).find((x) => x.id === remoteId)!;

  beforeAll(async () => {
    db = await createDb('0006'); // base central ainda sem a 0007
    await createUser(db, A, 'Técnico E8 (teste)');
    await createUser(db, B, 'Colega E8 (teste)');
    setUserName('Técnico E8 (teste)');
    await measureDb.open();
    const p = await createProject('EN1 — inventário 2027');
    localId = p.id;
    remoteId = await publishProject(remote(A), p.id);
    await asUser(db, A);
    await db.query(`select rm.add_member($1, $2, 'editor')`, [remoteId, `${B}@teste.invalid`]);
  }, 120000);

  it('sem a 0007: o servidor não guardaria os dados → erro claro e nada muda no aparelho', async () => {
    await expect(updateSurvey(remote(A), localId, { survey: { estrada: 'EN1', estado: 'em-curso' } })).rejects.toThrow(/migração 0007/);
    expect((await measureDb.projects.get(localId))!.survey ?? null).toBeNull();
    // a revisão local acompanha a do servidor (a operação foi aplicada, só sem os campos novos)
    expect((await measureDb.projects.get(localId))!.remoteRev).toBe((await serverProject()).rev);
  });

  it('a 0007 não altera os projetos existentes (levantamento vazio) e pode ser repetida', async () => {
    await applyMigration(db, '0007_levantamentos.sql');
    const before = await serverProject();
    expect(before.survey).toEqual({});
    expect(before.name).toBe('EN1 — inventário 2027');
    await applyMigration(db, '0007_levantamentos.sql');
    expect((await serverProject()).rev).toBe(before.rev);
  });

  it('com a 0007: o dono guarda; o servidor confirma; os membros recebem', async () => {
    const survey = { tipo: 'Inventário de sinalização', estrada: 'EN1', zona: 'PK 190 a 205', inicio: '2027-03-01', fim: '2027-03-31', responsavel: 'Ana', equipa: ['Ana', 'Rui'], estado: 'em-curso' as const };
    await updateSurvey(remote(A), localId, { description: 'Inventário completo', survey });
    expect(await measureDb.projects.get(localId)).toMatchObject({ description: 'Inventário completo', survey });
    expect(await serverProject(B)).toMatchObject({ description: 'Inventário completo', survey });
  });

  it('mudar o nome (como um cliente antigo, sem os campos) já não apaga a descrição nem o levantamento', async () => {
    const cur = await serverProject();
    const [r] = await remote(A).push([{ op_id: crypto.randomUUID(), entity: 'project', id: remoteId, base_rev: cur.rev, data: { name: 'EN1 — inventário', deviceId: 'antigo' } }]);
    expect(r.status).toBe('aplicada');
    const after = await serverProject();
    expect(after).toMatchObject({ name: 'EN1 — inventário', description: 'Inventário completo', survey: { estrada: 'EN1' } });
    // e pelo motor atual
    await measureDb.projects.update(localId, { remoteRev: after.rev });
    await renameProject(remote(A), localId, 'EN1 — inventário de sinalização');
    expect(await serverProject()).toMatchObject({ name: 'EN1 — inventário de sinalização', survey: { estado: 'em-curso' } });
  });

  it('um editor não altera o levantamento (o servidor recusa) e um estado desconhecido é recusado', async () => {
    const cur = await serverProject(B);
    const [r] = await remote(B).push([{ op_id: crypto.randomUUID(), entity: 'project', id: remoteId, base_rev: cur.rev, data: { name: cur.name, deviceId: 'b', survey: { estado: 'concluido' } } }]);
    expect(r.status).toBe('recusada');
    const [bad] = await remote(A).push([{ op_id: crypto.randomUUID(), entity: 'project', id: remoteId, base_rev: cur.rev, data: { name: cur.name, deviceId: 'a', survey: { estado: 'feito' } } }]);
    expect(bad).toMatchObject({ status: 'recusada', code: '23514' });
    expect((await serverProject()).survey).toMatchObject({ estado: 'em-curso' });
  });
});
