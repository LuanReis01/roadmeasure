/** Migração 0021 (aviso de registo à espera de validação) contra as migrações reais em PGlite. Dados FICTÍCIOS. */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../../apps/web/src/features/producao/catalogSeed';
import { newLine, type DocData } from '../../apps/web/src/features/producao/model';
import type { ServerDoc } from '../../apps/web/src/features/producao/types';
import { applyMigration, asAdmin, asUser, createDb, createUser } from './pg';

const id = (n: string) => `00000000-0000-4000-8000-0000000021${n}`;
const [DONO, CHEFE, ENC, OBRA, LEITOR, FORA] = ['a0', 'b0', 'c0', 'd0', 'e0', 'f0'].map(id);
let db: PGlite;
let proj = '';

interface Notif { id: string; kind: string; projectId: string | null; projectName: string | null; actorName: string | null; docId: string | null; docLabel: string | null; readAt: string | null }
async function call<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(`select ${sql} r`, params)).rows[0]?.r as T;
}
const mine = async (uid: string) => (await call<Notif[]>(uid, 'rm.my_notifications()')).filter((n) => n.kind === 'registo-para-validar');
const unread = async (uid: string) => (await mine(uid)).filter((n) => !n.readAt);
const data = (o: Partial<DocData> = {}): DocData => ({
  number: '', date: '2026-12-21', cliente: '', local: '', centroCusto: '', chefe: 'Chefe', responsavel: '', notes: '', lines: [], photos: [], folhas: [], equipa: [], meios: [], materiais: [], textos: {}, ...o,
});
const item = CATALOG_SEED.find((c) => c.id === 'lbc-012')!;
async function doc(uid = CHEFE, o: Partial<DocData> = {}): Promise<ServerDoc> {
  const lines = [{ ...newLine(item, { qty: 3, by: 'X' }) }];
  const r = await call<{ doc: ServerDoc }>(uid, 'rm.prod_save($1::jsonb, null, $2, $3)', [JSON.stringify({ id: randomUUID(), projectId: proj, kind: 'diario', deletedAt: null, data: data({ lines, ...o }) }), randomUUID(), '']);
  return r.doc;
}
const move = async (uid: string, d: ServerDoc, action: string, reason = '') => (await call<{ doc: ServerDoc }>(uid, 'rm.prod_transition($1, $2, $3, $4, $5)', [d.id, action, d.rev, '', reason])).doc;
const funcs = (uid: string, f: string[]) => call(DONO, 'rm.prod_set_functions($1, $2, $3)', [proj, uid, f]);

beforeAll(async () => {
  db = await createDb();
  for (const [u, n] of [[DONO, 'Dono (teste)'], [CHEFE, 'Chefe (teste)'], [ENC, 'Encarregado (teste)'], [OBRA, 'Obra (teste)'], [LEITOR, 'Fiscal (teste)'], [FORA, 'De fora (teste)']]) await createUser(db, u, n);
  proj = randomUUID();
  await call(DONO, 'rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id: proj, base_rev: null, data: { name: 'Empreitada fictícia' } }])]);
  for (const [u, role] of [[CHEFE, 'editor'], [ENC, 'editor'], [OBRA, 'editor'], [LEITOR, 'leitor']]) await call(DONO, 'rm.add_member($1, $2, $3)', [proj, `${u}@teste.invalid`, role]);
  await applyMigration(db, '0021_avisos_registos.sql'); // pode repetir-se
  await funcs(CHEFE, ['chefe_equipa']);
}, 120000);

describe('0021: aviso de registo à espera', () => {
  it('ninguém com a função do passo: o aviso vai para o dono, com o número e a empreitada', async () => {
    const d = await move(CHEFE, await doc(), 'submeter');
    const [n] = await unread(DONO);
    expect(n).toMatchObject({ projectId: proj, projectName: 'Empreitada fictícia', actorName: 'Chefe (teste)', docId: d.id, docLabel: `Registo diário DP-${String(d.no).padStart(4, '0')}` });
    for (const u of [CHEFE, ENC, OBRA, LEITOR, FORA]) expect(await mine(u)).toEqual([]);
  });

  it('com funções atribuídas: só quem tem a função do passo, passo a passo; o dono deixa de ser avisado', async () => {
    await funcs(ENC, ['encarregado']);
    await funcs(OBRA, ['responsavel_obra']);
    await funcs(LEITOR, ['direcao_producao']); // decide mesmo com acesso só de leitura
    await call(DONO, 'rm.mark_notifications_read()');
    let d = await move(CHEFE, await doc(CHEFE, { number: 'Frente norte 12' }), 'submeter');
    expect((await unread(ENC)).map((n) => [n.docId, n.docLabel])).toEqual([[d.id, 'Registo diário Frente norte 12']]);
    for (const u of [DONO, CHEFE, OBRA, LEITOR, FORA]) expect(await unread(u)).toEqual([]);
    d = await move(ENC, d, 'validar');
    expect(await unread(ENC)).toEqual([]); // decidido: o aviso dele deixa de estar por ler
    expect((await unread(OBRA)).map((n) => n.docId)).toEqual([d.id]);
    d = await move(OBRA, d, 'validar');
    expect((await unread(LEITOR)).map((n) => n.docId)).toEqual([d.id]);
    d = await move(LEITOR, d, 'validar');
    expect(d.status).toBe('aprovado');
    for (const u of [DONO, CHEFE, ENC, OBRA, LEITOR, FORA]) expect(await unread(u)).toEqual([]);
  });

  it('devolver tira o aviso; submeter de novo volta a avisar; quem decide não é avisado de si próprio', async () => {
    let d = await move(CHEFE, await doc(), 'submeter');
    d = await move(ENC, d, 'devolver', 'falta a zona');
    expect(await unread(ENC)).toEqual([]);
    d = await move(CHEFE, d, 'submeter');
    expect(await unread(ENC)).toHaveLength(1);
    // quem tem as funções de dois passos: avisado ao submeter, não depois de validar o primeiro
    await funcs(ENC, ['encarregado', 'responsavel_obra']);
    d = await move(ENC, d, 'validar');
    expect((await unread(ENC))).toEqual([]);
    expect((await unread(OBRA)).map((n) => n.docId)).toEqual([d.id]);
    await funcs(ENC, ['encarregado']);
  });

  it('o dono que submete o próprio registo e decide é avisado (como no ensaio de uma só pessoa)', async () => {
    await funcs(ENC, []);
    await call(DONO, 'rm.mark_notifications_read()');
    const d = await move(DONO, await doc(DONO), 'submeter');
    expect((await unread(DONO)).map((n) => n.docId)).toEqual([d.id]);
    await funcs(ENC, ['encarregado']);
  });

  it('um só aviso por ler por pessoa e empreitada: fica o do registo mais recente', async () => {
    await call(ENC, 'rm.mark_notifications_read()');
    const a = await move(CHEFE, await doc(), 'submeter');
    const b = await move(CHEFE, await doc(), 'submeter');
    expect((await unread(ENC)).map((n) => n.docId)).toEqual([b.id]);
    expect((await mine(ENC)).some((n) => n.docId === a.id)).toBe(true);
  });

  it('quem sai da empreitada deixa de ser avisado e o aviso antigo não revela nada', async () => {
    const n = (await mine(ENC))[0];
    await call(DONO, 'rm.remove_member($1, $2)', [proj, ENC]);
    const old = (await call<Notif[]>(ENC, 'rm.my_notifications()')).find((x) => x.id === n.id)!;
    expect(old).toMatchObject({ projectId: null, projectName: null, docId: null, docLabel: null });
    await move(CHEFE, await doc(), 'submeter');
    expect(await unread(ENC)).toEqual([]);
    expect((await unread(DONO)).length).toBe(1); // ninguém tem a função: o dono
  });

  it('ninguém cria avisos pela API; o envio falhado ou por configurar nunca impede submeter', async () => {
    await asUser(db, CHEFE);
    await expect(db.query(`insert into rm.notifications (user_id, kind, project_id) values ($1, 'registo-para-validar', $2)`, [CHEFE, proj])).rejects.toThrow(/permission denied/);
    await expect(db.query('select rm.prod_waiting_for($1, $2)', [proj, 'encarregado'])).rejects.toThrow(/permission denied/);
    await asAdmin(db);
    await db.exec(`create schema if not exists net; create or replace function rm.push_send(p_user uuid, p_payload jsonb) returns text language plpgsql as 'begin raise exception ''avariado''; end';`);
    const d = await move(CHEFE, await doc(), 'submeter');
    expect(d.status).toBe('submetido');
    // repõe o envio verdadeiro: as duas migrações podem repetir-se, por esta ordem
    await applyMigration(db, '0012_notificacoes.sql');
    await applyMigration(db, '0021_avisos_registos.sql');
  });

  it('os avisos de partilha continuam iguais', async () => {
    await call(DONO, 'rm.add_member($1, $2, $3)', [proj, `${FORA}@teste.invalid`, 'editor']);
    const all = await call<Notif[]>(FORA, 'rm.my_notifications()');
    expect(all.find((n) => n.kind === 'projeto-partilhado')).toMatchObject({ projectId: proj, actorName: 'Dono (teste)', docId: null, docLabel: null });
  });
});
