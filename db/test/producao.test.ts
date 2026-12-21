/** Migração 0015 (catálogo, folhas, diários e validação) contra as migrações reais em PGlite. Dados FICTÍCIOS. */
import { createHash, randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../../apps/web/src/features/producao/catalogSeed';
import { FUNCS, newLine, type CatalogItem, type DocData, type ProdLine } from '../../apps/web/src/features/producao/model';
import { placeholderPng } from '../../apps/web/src/features/producao/placeholderPng';
import type { ServerDoc, ServerHistory, ServerSettings } from '../../apps/web/src/features/producao/types';
import { applyMigration, asAdmin, asAnon, asUser, createDb, createUser } from './pg';

const id = (n: string) => `00000000-0000-4000-8000-0000000015${n}`;
const [DONO, CHEFE, ENC, OBRA, DIR, LEITOR, FORA] = ['a0', 'b0', 'c0', 'd0', 'e0', 'f0', 'f9'].map(id);
const FILE = '0015_producao.sql';
let db: PGlite;
let proj = '';

async function call<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(`select ${sql} r`, params)).rows[0]?.r as T;
}
const err = (p: Promise<unknown>) => p.then(() => Promise.reject(new Error('devia ter falhado')), (e: Error) => e.message);
const item = (k: string) => CATALOG_SEED.find((c) => c.id === k)!;
const line = (k: string, qty: number, o: Partial<ProdLine> = {}) => ({ ...newLine(item(k), { qty, by: 'X' }), ...o });
const data = (o: Partial<DocData> = {}): DocData => ({
  number: '', date: '2026-12-18', cliente: '', local: '', centroCusto: '', chefe: 'Chefe', responsavel: '', notes: '', lines: [], photos: [], folhas: [], equipa: [], meios: [], materiais: [], textos: {}, ...o,
});
type Saved = { status: string; duplicada?: boolean; doc: ServerDoc };
const save = (uid: string, doc: { id: string; kind?: string; data: DocData; deletedAt?: string | null; projectId?: string }, base: number | null, op = randomUUID(), reason = '') =>
  call<Saved>(uid, 'rm.prod_save($1::jsonb, $2, $3, $4)', [JSON.stringify({ projectId: proj, kind: 'folha', deletedAt: null, ...doc }), base, op, reason]);
const move = async (uid: string, d: ServerDoc, action: string, reason = '', notes = '') => (await call<Saved>(uid, 'rm.prod_transition($1, $2, $3, $4, $5)', [d.id, action, d.rev, notes, reason])).doc;
const folha = async (uid: string, lines: ProdLine[]) => (await save(uid, { id: randomUUID(), data: data({ lines }) }, null)).doc;

beforeAll(async () => {
  db = await createDb('0014');
  for (const [u, n] of [[DONO, 'Dono'], [CHEFE, 'Chefe'], [ENC, 'Encarregado'], [OBRA, 'Obra'], [DIR, 'Direção'], [LEITOR, 'Fiscal'], [FORA, 'De fora']]) await createUser(db, u, n);
  proj = randomUUID();
  await call(DONO, 'rm.sync_push($1::jsonb)', [JSON.stringify([{ op_id: randomUUID(), entity: 'project', id: proj, base_rev: null, data: { name: 'Empreitada fictícia' } }])]);
  for (const [u, role] of [[CHEFE, 'editor'], [ENC, 'editor'], [OBRA, 'editor'], [DIR, 'editor'], [LEITOR, 'leitor']]) await call(DONO, 'rm.add_member($1, $2, $3)', [proj, `${u}@teste.invalid`, role]);
  await applyMigration(db, FILE);
  await applyMigration(db, FILE); // pode repetir-se
  for (const [u, f] of [[CHEFE, 'chefe_equipa'], [ENC, 'encarregado'], [OBRA, 'responsavel_obra'], [DIR, 'direcao_producao'], [LEITOR, 'fiscalizacao']]) await call(DONO, 'rm.prod_set_functions($1, $2, $3)', [proj, u, [f]]);
}, 120000);

describe('0015: catálogo', () => {
  it('tem exatamente o catálogo da aplicação, com uma versão inicial', async () => {
    const r = await call<{ items: CatalogItem[]; manager: boolean }>(CHEFE, 'rm.paint_catalog_pull(0)');
    expect(r.manager).toBe(false);
    expect(r.items.map(({ updatedAt: _a, updatedBy: _b, ...c }) => c).sort((a, b) => a.order! - b.order!)).toEqual(CATALOG_SEED);
  });

  it('só um gestor altera; o fator novo é outra versão e pede motivo', async () => {
    const c = item('lbc-010');
    const put = (uid: string, o: object, base: number | null, reason = '') => call<{ version: number }>(uid, 'rm.paint_catalog_save($1::jsonb, $2, $3)', [JSON.stringify({ ...c, ...o }), base, reason]);
    expect(await err(put(DONO, { factor: 0.11 }, 1, 'ensaio'))).toMatch(/permissão/);
    expect(await err(call(DONO, 'rm.set_catalog_manager($1)', [`${DONO}@teste.invalid`]))).toMatch(/gestor/);
    await asAdmin(db);
    await db.query('select rm.set_catalog_manager($1)', [`${DONO}@teste.invalid`]);
    expect(await err(put(DONO, { factor: 0.11 }, 1))).toMatch(/motivo/);
    expect(await err(put(DONO, { factor: 0 }, 1, 'ensaio'))).toMatch(/maior do que zero/);
    expect(await put(DONO, { factor: 0.11 }, 1, 'ensaio')).toEqual({ id: 'lbc-010', version: 2 });
    expect(await err(put(DONO, { factor: 0.12 }, 1, 'ensaio'))).toMatch(/entretanto/);
    const h = await call<{ version: number; factor: number; reason: string }[]>(CHEFE, 'rm.paint_catalog_history($1)', ['lbc-010']);
    expect(h.map((x) => [x.version, x.factor, x.reason])).toEqual([[2, 0.11, 'ensaio'], [1, 0.1, 'Catálogo inicial']]);
    // repetir a migração não desfaz a alteração
    await applyMigration(db, FILE);
    expect((await call<{ items: CatalogItem[] }>(CHEFE, 'rm.paint_catalog_pull(0)')).items.find((x) => x.id === 'lbc-010')).toMatchObject({ version: 2, factor: 0.11 });
  });

  it('imagens: conteúdo conferido, SVG com programas recusado, nunca substituídas', async () => {
    const png = Buffer.from(placeholderPng());
    const put = (uid: string, raw: Buffer, mime: string, hash = createHash('sha256').update(raw).digest('hex')) =>
      call<string>(uid, 'rm.paint_image_put($1,$2,$3,$4,160,120,$5,$6)', [hash, mime, raw.toString('base64'), png.toString('base64'), 'empresa', 'Desenho de ensaio']);
    expect(await err(put(CHEFE, png, 'image/png'))).toMatch(/permissão/);
    expect(await err(put(DONO, png, 'image/png', 'a'.repeat(64)))).toMatch(/incompleta/);
    expect(await err(put(DONO, Buffer.from('<svg><script>1</script></svg>'), 'image/svg+xml'))).toMatch(/desenho simples/);
    expect(await err(put(DONO, Buffer.from('<svg onload="x()"></svg>'), 'image/svg+xml'))).toMatch(/desenho simples/);
    expect(await err(put(DONO, Buffer.from('<svg><image href="https://x.pt/a.png"/></svg>'), 'image/svg+xml'))).toMatch(/desenho simples/);
    const h = await put(DONO, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h9"/></svg>'), 'image/svg+xml');
    const c = item('man-bus');
    await call(DONO, 'rm.paint_catalog_save($1::jsonb, 1, $2)', [JSON.stringify({ ...c, images: [{ label: '', hash: h }] }), 'imagem']);
    expect((await call<{ mime: string }>(CHEFE, 'rm.paint_image_get($1)', [h])).mime).toBe('image/svg+xml');
    expect(await err(call(DONO, 'rm.paint_catalog_save($1::jsonb, 2, $2)', [JSON.stringify({ ...c, images: [{ label: '', hash: 'b'.repeat(64) }] }), 'x']))).toMatch(/Falta enviar/);
    await asAdmin(db);
    expect(await err(db.query('delete from rm.paint_images'))).toMatch(/não se altera/);
  });
});

describe('0015: gravar sem duplicar nem sobrepor', () => {
  it('numera, calcula a área e repetir o envio não duplica', async () => {
    const did = randomUUID();
    const op = randomUUID();
    const lines = [line('lbt-010-2-5', 100), line('man-seta6-simples', 2), line('man-deficiencia', 3)];
    const a = await save(CHEFE, { id: did, data: data({ lines }) }, null, op);
    expect(a).toMatchObject({ status: 'aplicada', doc: { status: 'rascunho', rev: 1, op } });
    expect(await save(CHEFE, { id: did, data: data({ lines }) }, null, op)).toMatchObject({ duplicada: true, doc: { rev: 1 } });
    await asAdmin(db);
    const r = await db.query<{ a: string }>('select area_m2::text a from rm.prod_lines where doc_id = $1', [did]);
    expect(r.rows.map((x) => Number(x.a)).sort()).toEqual([1.152, 2.8, 2.9]);
    const b = await folha(CHEFE, []);
    expect(b.no).toBe(a.doc.no + 1);
  });

  it('alteração simultânea responde conflito, sem gravar', async () => {
    const d = await folha(CHEFE, []);
    expect((await save(ENC, { id: d.id, data: data({ local: 'EN1' }) }, 1)).status).toBe('aplicada');
    const c = await save(CHEFE, { id: d.id, data: data({ local: 'EN2' }) }, 1);
    expect(c).toMatchObject({ status: 'conflito', doc: { rev: 2, data: { local: 'EN1' } } });
  });

  it('fator ou designação trocados, quantidade zero e linha de outro registo são recusados', async () => {
    const bad = (o: Partial<ProdLine>) => err(folha(CHEFE, [line('lbc-012', 10, o)]));
    expect(await bad({ factor: 0.5 })).toMatch(/não corresponde/);
    expect(await bad({ name: 'Outra' })).toMatch(/não corresponde/);
    expect(await bad({ catalogVersion: 9 })).toMatch(/não existe no catálogo/);
    expect(await bad({ imageHash: 'c'.repeat(64) })).toMatch(/imagem/);
    expect(await bad({ qty: 0 })).toMatch(/check/);
    const l = line('lbc-012', 10);
    await folha(CHEFE, [l]);
    expect(await err(folha(CHEFE, [l]))).toMatch(/já pertence a outro registo/);
  });

  it('medição feita com a versão antiga do catálogo continua válida', async () => {
    expect((await folha(CHEFE, [line('lbc-010', 100)])).data.lines[0]).toMatchObject({ factor: 0.1, catalogVersion: 1 });
  });

  it('quem não é membro não lê nem escreve; o leitor não escreve; sem sessão nada', async () => {
    const d = await folha(CHEFE, []);
    expect(await err(call(FORA, 'rm.prod_pull($1)', [proj]))).toMatch(/Sem acesso/);
    expect(await err(call(FORA, 'rm.prod_history($1)', [d.id]))).toMatch(/Sem acesso/);
    expect(await err(save(FORA, { id: d.id, data: data() }, 1))).toMatch(/Sem acesso/);
    expect(await err(save(LEITOR, { id: d.id, data: data() }, 1))).toMatch(/leitura/);
    expect(await err(call(CHEFE, 'rm.prod_json(null)'))).toMatch(/permission denied/);
    await asUser(db, CHEFE);
    for (const t of ['prod_docs', 'prod_lines', 'prod_events', 'paint_catalog', 'catalog_managers']) expect(await err(db.query(`select * from rm.${t}`))).toMatch(/permission denied/);
    await asAnon(db);
    expect(await err(db.query('select rm.prod_pull($1)', [proj]))).toMatch(/permission denied/);
  });
});

describe('0015: validação', () => {
  it('percorre os passos da empreitada, só com a função de cada um, e fecha', async () => {
    let d = await folha(CHEFE, [line('lbc-012', 100)]);
    expect(await err(move(LEITOR, d, 'submeter'))).toMatch(/permissão/);
    d = await move(CHEFE, d, 'submeter', '', 'tudo feito');
    expect(d).toMatchObject({ status: 'submetido', step: 0, workflow: ['encarregado', 'responsavel_obra', 'direcao_producao'] });
    for (const u of [CHEFE, DONO, DIR]) expect(await err(move(u, d, 'validar'))).toMatch(/função/);
    expect(await err(save(CHEFE, { id: d.id, data: data() }, d.rev))).toMatch(/já foi submetido/);
    const old = d;
    d = await move(ENC, d, 'validar');
    expect(d.status).toBe('em-validacao');
    expect(await err(move(ENC, old, 'validar'))).toMatch(/alterado entretanto/);
    d = await move(OBRA, d, 'validar');
    expect(d.status).toBe('validado');
    d = await move(DIR, d, 'validar', '', 'ok');
    expect(d).toMatchObject({ status: 'aprovado', step: null });
    expect(d.events.map((e) => [e.action, e.from, e.to, e.func])).toEqual([
      ['criar', null, 'rascunho', 'chefe_equipa'],
      ['submeter', 'rascunho', 'submetido', 'chefe_equipa'],
      ['validar', 'submetido', 'em-validacao', 'encarregado'],
      ['validar', 'em-validacao', 'validado', 'responsavel_obra'],
      ['aprovar', 'validado', 'aprovado', 'direcao_producao'],
    ]);
    for (const u of [CHEFE, OBRA, DIR, DONO]) expect(await err(save(u, { id: d.id, data: data() }, d.rev, randomUUID(), 'motivo'))).toMatch(/Abra uma revisão/);
    // revisão rastreável: a versão aprovada fica guardada
    expect(await err(move(CHEFE, d, 'revisao', 'engano'))).toMatch(/responsável de obra/);
    expect(await err(move(OBRA, d, 'revisao'))).toMatch(/motivo/);
    d = await move(OBRA, d, 'revisao', 'quantidade errada');
    expect(d).toMatchObject({ status: 'rascunho', version: 2 });
    d = (await save(CHEFE, { id: d.id, data: data({ lines: [{ ...d.data.lines[0], qty: 90 }] }) }, d.rev)).doc;
    expect(await err(save(CHEFE, { id: d.id, data: d.data, deletedAt: '2026-12-18T10:00:00Z' }, d.rev))).toMatch(/cancele-o/);
    const h = await call<ServerHistory>(CHEFE, 'rm.prod_history($1)', [d.id]);
    expect(h.approvals).toHaveLength(1);
    expect(h.approvals[0].snapshot.data.lines[0].qty).toBe(100);
    expect(h.revisions[0].data.lines[0].qty).toBe(90);
    await asAdmin(db);
    for (const t of ['prod_events', 'prod_approvals', 'prod_revisions']) expect(await err(db.query(`update rm.${t} set at = now()`))).toMatch(/não se altera/);
  });

  it('devolver e rejeitar pedem motivo; o histórico mantém-se', async () => {
    let d = await move(CHEFE, await folha(CHEFE, [line('lbc-012', 1)]), 'submeter');
    expect(await err(move(ENC, d, 'devolver'))).toMatch(/motivo/);
    d = await move(ENC, d, 'devolver', 'falta a zona');
    expect(d.status).toBe('devolvido');
    d = (await save(CHEFE, { id: d.id, data: { ...d.data, local: 'km 3' } }, d.rev)).doc;
    d = await move(CHEFE, d, 'submeter');
    d = await move(ENC, d, 'rejeitar', 'não foi executado');
    expect(d.status).toBe('rejeitado');
    expect(d.events.map((e) => e.reason).filter(Boolean)).toEqual(['falta a zona', 'não foi executado']);
  });

  it('correção pelo escritório: exige função e motivo, e volta ao primeiro passo', async () => {
    let d = await move(CHEFE, await folha(CHEFE, [line('lbc-012', 1)]), 'submeter');
    d = await move(ENC, d, 'validar');
    expect(await err(save(OBRA, { id: d.id, data: d.data }, d.rev))).toMatch(/motivo/);
    expect(await err(save(ENC, { id: d.id, data: d.data }, d.rev, randomUUID(), 'motivo'))).toMatch(/já foi submetido/);
    d = (await save(OBRA, { id: d.id, data: { ...d.data, local: 'km 4' } }, d.rev, randomUUID(), 'local trocado')).doc;
    expect(d).toMatchObject({ status: 'submetido', step: 0 });
    expect(d.events.at(-1)).toMatchObject({ action: 'corrigir', from: 'em-validacao', reason: 'local trocado', func: 'responsavel_obra' });
  });

  it('passos configuráveis: só o dono, e só valem para o que se submeter depois', async () => {
    const before = await move(CHEFE, await folha(CHEFE, [line('lbc-012', 1)]), 'submeter');
    const set = (uid: string, w: string[]) => call<ServerSettings>(uid, 'rm.prod_settings_save($1, $2::jsonb)', [proj, JSON.stringify({ workflow: w, cliente: 'Cliente fictício' })]);
    expect(await err(set(OBRA, ['fiscalizacao']))).toMatch(/dono/);
    expect(await err(set(DONO, []))).toMatch(/pelo menos um/);
    expect((await set(DONO, ['fiscalizacao', 'encarregado', 'inventado'])).workflow).toEqual(['encarregado', 'fiscalizacao']);
    expect(await err(call(OBRA, 'rm.prod_set_functions($1, $2, $3)', [proj, OBRA, ['direcao_producao']]))).toMatch(/dono/);
    expect(before.workflow).toHaveLength(3);
    let d = await move(CHEFE, await folha(CHEFE, [line('lbc-012', 1)]), 'submeter');
    d = await move(ENC, d, 'validar');
    expect(d.status).toBe('validado');
    expect((await move(LEITOR, d, 'validar')).status).toBe('aprovado'); // fiscalização com acesso só de leitura
    await set(DONO, ['encarregado']);
  });

  it('o dono assume todas as funções (só ele) e então decide os passos; fica no histórico do projeto', async () => {
    const set = (w: string[]) => call<ServerSettings>(DONO, 'rm.prod_settings_save($1, $2::jsonb)', [proj, JSON.stringify({ workflow: w, cliente: 'Cliente fictício' })]);
    await set(['encarregado', 'responsavel_obra', 'direcao_producao']);
    let d = await move(CHEFE, await folha(CHEFE, [line('lbc-012', 2)]), 'submeter');
    expect(await err(move(DONO, d, 'validar'))).toMatch(/função/);
    expect(await err(call(CHEFE, 'rm.prod_set_functions($1, $2, $3)', [proj, CHEFE, FUNCS]))).toMatch(/dono/);
    const s = await call<ServerSettings>(DONO, 'rm.prod_set_functions($1, $2, $3)', [proj, DONO, FUNCS]);
    expect([...s.mine].sort()).toEqual([...FUNCS].sort());
    for (const st of ['em-validacao', 'validado', 'aprovado']) {
      d = await move(DONO, d, 'validar');
      expect(d.status).toBe(st);
    }
    expect(d.events.slice(-3).map((e) => [e.action, e.func])).toEqual([['validar', 'encarregado'], ['validar', 'responsavel_obra'], ['aprovar', 'direcao_producao']]);
    await asAdmin(db);
    const h = await db.query<{ n: number }>("select count(*)::int n from rm.history where project_id = $1 and action = 'produção: funções' and changes ->> 'membro' = $2", [proj, DONO]);
    expect(h.rows[0].n).toBe(1);
    await call(DONO, 'rm.prod_set_functions($1, $2, $3)', [proj, DONO, []]);
    await set(['encarregado']);
  });

  it('fator por confirmar: guarda-se, mas não se submete', async () => {
    const c = { ...item('lbc-012'), id: 'ensaio-sem-fator', name: 'Ensaio', factor: null, source: 'ensaio' };
    await call(DONO, 'rm.paint_catalog_save($1::jsonb, null)', [JSON.stringify(c)]);
    const d = await folha(CHEFE, [newLine({ ...c, version: 1 }, { qty: 5, by: 'X' })]);
    expect(await err(move(CHEFE, d, 'submeter'))).toMatch(/fator por confirmar/);
  });
});

describe('0015: folhas e diários', () => {
  it('uma folha em dois diários não duplica linhas; o diário só se aprova com ela aprovada', async () => {
    let f = await folha(CHEFE, [line('lbc-012', 100)]);
    const diario = async (folhas: string[]) => (await save(CHEFE, { id: randomUUID(), kind: 'diario', data: data({ folhas }) }, null)).doc;
    expect(await err(diario([randomUUID()]))).toMatch(/ainda não está/);
    let a = await diario([f.id]);
    await diario([f.id]);
    await asAdmin(db);
    expect((await db.query<{ n: number }>('select count(*)::int n from rm.prod_links where folha_id = $1', [f.id])).rows[0].n).toBe(2);
    expect((await db.query<{ n: number }>('select count(*)::int n from rm.prod_lines where doc_id = $1', [f.id])).rows[0].n).toBe(1);
    a = await move(CHEFE, a, 'submeter');
    expect(await err(move(ENC, a, 'validar'))).toMatch(/folhas de medições associadas/);
    f = await move(ENC, await move(CHEFE, f, 'submeter'), 'validar');
    expect(f.status).toBe('aprovado');
    a = await move(ENC, a, 'validar');
    const h = await call<ServerHistory>(CHEFE, 'rm.prod_history($1)', [a.id]);
    expect(h.approvals[0].snapshot.linked[0].data.lines[0].qty).toBe(100);
  });

  it('receção incremental por empreitada, com as funções da pessoa', async () => {
    const p = await call<{ cursor: number; docs: ServerDoc[]; settings: ServerSettings }>(CHEFE, 'rm.prod_pull($1, 0, 200)', [proj]);
    expect(p.docs.length).toBeGreaterThan(5);
    expect(p.settings.mine).toEqual(['chefe_equipa']);
    expect(p.settings.people).toHaveLength(6);
    const d = await folha(CHEFE, []);
    const q = await call<{ cursor: number; docs: ServerDoc[] }>(CHEFE, 'rm.prod_pull($1, $2)', [proj, p.cursor]);
    expect(q.docs.map((x) => x.id)).toEqual([d.id]);
  });

  it('cancelar: o autor no rascunho, o responsável de obra depois; quem sai do projeto perde as funções', async () => {
    const d = await folha(CHEFE, [line('lbc-012', 1)]);
    expect(await err(move(ENC, d, 'cancelar', 'repetida'))).toMatch(/permissão/);
    expect((await move(CHEFE, d, 'cancelar', 'repetida')).status).toBe('cancelado');
    const e = await move(CHEFE, await folha(CHEFE, [line('lbc-012', 1)]), 'submeter');
    expect(await err(move(CHEFE, e, 'cancelar', 'repetida'))).toMatch(/permissão/);
    await call(DONO, 'rm.remove_member($1, $2)', [proj, ENC]);
    expect(await err(move(ENC, e, 'validar'))).toMatch(/Sem acesso/);
    expect((await move(OBRA, e, 'cancelar', 'repetida')).status).toBe('cancelado');
  });
});
