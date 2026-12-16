/**
 * E9: inventário de elementos — validação, PK com proveniência, histórico, arquivo, catálogo,
 * levantamentos ligados, migração Dexie v5 → v6 e base central real (PGlite com as migrações
 * reais) antes e depois da 0009: envio, receção por um colega, permissões e conflitos. Dados FICTÍCIOS.
 */
import './browser-env';
import Dexie from 'dexie';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asUser, createDb, createUser } from '../../../db/test/pg';
import { MeasureDb, measureDb } from '../src/features/measure/db';
import { createProject } from '../src/features/measure/projects';
import { addCategory, addType, catalog, categoryColor } from '../src/features/elements/catalog';
import { archiveElement, createElement, elementHistory, listElements, normalizeElement, restoreElement, updateElement, type ElementInput } from '../src/features/elements/elementRepo';
import { setUserName } from '../src/features/pk/identity';
import type { OpResult, PullResult, Remote, RemoteProject, ServerOp } from '../src/features/sync/remote';
import { conflicts, publishProject, resolveKeepMine, syncOnce } from '../src/features/sync/syncEngine';

const findPlace = (ll: [number, number]) => ({ road: 'EN1', pk: Math.round((ll[1] - 40) * 111_000), increasingBearing: 0, quality: 'interpolado' });
const sign: ElementInput = { category: 'Sinalização vertical', type: 'Sinal de perigo', geomKind: 'ponto', coords: [[-8.4, 40.001]], state: 'bom', notes: '', origin: 'gps', accuracy: 4, sentido: 'crescente' };

describe('E9: elementos na base local', () => {
  let P = '';
  beforeAll(async () => {
    setUserName('Técnico E9 (teste)');
    await measureDb.open();
    P = (await createProject('Inventário E9 (teste)')).id;
  });

  it('valida geometria, estado, sentido, PK e textos', () => {
    expect(() => normalizeElement({ ...sign, coords: [] })).toThrow(/exatamente uma/);
    expect(() => normalizeElement({ ...sign, geomKind: 'linha' })).toThrow(/pelo menos 2/);
    expect(() => normalizeElement({ ...sign, coords: [[200, 40]] })).toThrow(/Coordenadas/);
    expect(() => normalizeElement({ ...sign, state: 'novo' as never })).toThrow(/Estado/);
    expect(() => normalizeElement({ ...sign, sentido: 'norte' as never })).toThrow(/Sentido/);
    expect(() => normalizeElement({ ...sign, pk: -1 })).toThrow(/PK/);
    expect(() => normalizeElement({ ...sign, type: '  ' })).toThrow(/tipo/);
    expect(normalizeElement({ ...sign, type: '  Sinal  ', surveys: ['a', 'a'] })).toMatchObject({ type: 'Sinal', surveys: ['a'] });
  });

  it('PK calculado (estimado) vs manual; recalcula ao mover só se não for manual', async () => {
    const e = await createElement(P, sign, findPlace);
    expect(e).toMatchObject({ road: 'EN1', pk: 111, pkSource: 'calculado', pkQuality: 'interpolado', accuracy: 4, rev: 1 });
    const moved = await updateElement(e.id, { coords: [[-8.4, 40.002]], origin: 'mapa' }, findPlace);
    expect(moved).toMatchObject({ pk: 222, pkSource: 'calculado', accuracy: null, origin: 'mapa', rev: 2 });
    const manual = await updateElement(e.id, { pk: 5000, pkSource: 'manual' }, findPlace);
    expect(manual).toMatchObject({ pk: 5000, pkSource: 'manual', pkQuality: null });
    const moved2 = await updateElement(e.id, { coords: [[-8.4, 40.003]] }, findPlace);
    expect(moved2.pk).toBe(5000); // manual nunca é recalculado sozinho
    expect((await updateElement(e.id, { pkSource: 'calculado' }, findPlace)).pk).toBe(333);
    // linha: PK no início e no fim
    const l = await createElement(P, { ...sign, category: 'Marcas rodoviárias', type: 'Linha contínua', geomKind: 'linha', coords: [[-8.4, 40.001], [-8.4, 40.005]] }, findPlace);
    expect(l).toMatchObject({ pk: 111, pkEnd: 555 });
  });

  it('histórico antes → depois; arquivar em vez de apagar; repor', async () => {
    const e = await createElement(P, sign, findPlace);
    await updateElement(e.id, { state: 'mau', notes: 'Torto' });
    await expect(updateElement(e.id, { state: 'mau', notes: 'Torto' })).resolves.toMatchObject({ rev: 2 }); // sem alterações: nada muda
    const a = await archiveElement(e.id, 'Retirado pela câmara');
    expect(a.archivedAt).toBeTruthy();
    await expect(updateElement(e.id, { notes: 'x' })).rejects.toThrow(/Reponha/);
    expect((await restoreElement(e.id)).archivedAt).toBeNull();
    const h = await elementHistory(e.id);
    expect(h.map((x) => x.action)).toEqual(['criado', 'editado', 'arquivado', 'reposto']);
    expect(h[1].changes).toEqual({ state: { from: 'bom', to: 'mau' }, notes: { from: '', to: 'Torto' } });
    expect(h[2].reason).toBe('Retirado pela câmara');
    expect(await measureDb.elements.get(e.id)).toBeDefined();
  });

  it('ligado a outro levantamento sem duplicar', async () => {
    const Q = (await createProject('Outro levantamento E9 (teste)')).id;
    const e = await createElement(P, { ...sign, surveys: [Q, P] }, findPlace);
    expect(e.surveys).toEqual([Q]);
    expect((await listElements([Q])).map((x) => x.id)).toContain(e.id);
    expect(await measureDb.elements.where('id').equals(e.id).count()).toBe(1);
  });

  it('projeto só de leitura recusa', async () => {
    const ro = await createProject('Só leitura E9 (teste)');
    await measureDb.projects.update(ro.id, { remoteId: ro.id, role: 'leitor' });
    await expect(createElement(ro.id, sign)).rejects.toThrow(/só de leitura/);
  });

  it('catálogo genérico configurável (D4)', () => {
    expect(catalog().map((c) => c.name)).toContain('Sinalização vertical');
    addType('Sinalização vertical', 'Sinal de STOP');
    expect(catalog().find((c) => c.name === 'Sinalização vertical')!.types).toContain('Sinal de STOP');
    expect(catalog().find((c) => c.name === 'Sinalização vertical')!.types.at(-1)).toBe('Outro');
    addCategory('Mobiliário urbano', 'ponto');
    expect(() => addCategory('mobiliário urbano', 'ponto')).toThrow(/já existe/);
    expect(categoryColor('Mobiliário urbano')).not.toBe('#94a3b8');
    expect(categoryColor('Categoria de outro aparelho')).toBe('#94a3b8');
  });
});

describe('E9: migração Dexie v5 → v6', () => {
  it('só acrescenta tabelas e um índice; fotografias e medições intactas', async () => {
    const name = 'rm-migracao-v6';
    const old = new Dexie(name);
    old.version(5).stores({
      measurements: 'id, kind, origin, road, updatedAt, projectId, trackId',
      history: 'id, measurementId, at',
      outbox: '++seq, &opId, entityId',
      projects: 'id',
      backups: 'id, at',
      tracks: 'id, status, updatedAt',
      trackPoints: '++id, trackId, [trackId+seq]',
      trackEdits: 'id, trackId, [trackId+seq], at',
      photos: 'id, projectId, takenAt, measurementId, refId, trackId',
      photoFiles: 'id, photoId',
    });
    await old.open();
    await old.table('photos').add({ id: 'f1', projectId: 'local', takenAt: '2026-01-01', sha256: 'x' });
    await old.table('measurements').add({ id: 'm1', name: 'Antiga', projectId: 'local', updatedAt: '2026-01-01' });
    old.close();
    const v6 = new MeasureDb(name);
    await v6.open();
    expect(v6.verno).toBe(6);
    expect(await v6.photos.get('f1')).toEqual({ id: 'f1', projectId: 'local', takenAt: '2026-01-01', sha256: 'x' });
    expect(await v6.measurements.get('m1')).toMatchObject({ name: 'Antiga' });
    expect(await v6.elements.count()).toBe(0);
    v6.close();
  });
});

describe('E9: base central (migração 0009)', () => {
  const A = '00000000-0000-4000-8000-0000000000e1';
  const B = '00000000-0000-4000-8000-0000000000e2';
  let db: PGlite;
  let P = '';
  let rp = '';
  let el = '';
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
  const server = async (id: string) => {
    await asUser(db, A);
    return (await db.query<{ r: Record<string, unknown> }>(`select rm.entity_json('element', $1) r`, [id])).rows[0].r;
  };

  beforeAll(async () => {
    db = await createDb('0008'); // ainda sem a 0009
    await createUser(db, A, 'Técnico A E9 (teste)');
    await createUser(db, B, 'Colega B E9 (teste)');
    await Dexie.delete('roadmeasure-measure');
    await measureDb.open();
    setUserName('Técnico A E9 (teste)');
    P = (await createProject('Inventário central E9 (teste)')).id;
    rp = await publishProject(remote(A), P);
    await asUser(db, A);
    await db.query(`select rm.add_member($1, $2, 'leitor')`, [rp, `${B}@teste.invalid`]);
    el = (await createElement(P, sign, findPlace)).id;
  }, 120000);

  it('sem a 0009: recusa explicada, o elemento fica na fila e no aparelho', async () => {
    const r = await syncOnce(remote(A), A);
    expect(r.refused).toBe(1);
    const op = await measureDb.outbox.where('entityId').equals(el).first();
    expect(op?.error?.message).toMatch(/migração 0009/);
    expect(await measureDb.elements.get(el)).toBeDefined();
  });

  it('com a 0009 (repetível): é reenviado sozinho e fica igual no servidor', async () => {
    await applyMigration(db, '0009_elementos.sql');
    await applyMigration(db, '0009_elementos.sql');
    const r = await syncOnce(remote(A), A);
    expect(r.applied).toBe(1);
    expect(await measureDb.outbox.where('entityId').equals(el).count()).toBe(0);
    expect(await server(el)).toMatchObject({ projectId: rp, type: 'Sinal de perigo', pk: 111, pkSource: 'calculado', state: 'bom', accuracy: 4, rev: 1 });
    expect((await measureDb.elements.get(el))!.syncRev).toBe(1);
  });

  it('arquivar chega ao servidor como "arquivado" (nada é apagado; DELETE impossível)', async () => {
    await archiveElement(el, 'Retirado');
    await syncOnce(remote(A), A);
    expect((await server(el)).archivedAt).toBeTruthy();
    await asUser(db, A);
    const h = await db.query<{ action: string; reason: string }>(`select action, reason from rm.history where entity = 'element' and entity_id = $1 order by id`, [el]);
    expect(h.rows.map((x) => x.action)).toEqual(['criada', 'arquivado']);
    expect(h.rows[1].reason).toBe('Retirado');
    await expect(db.query(`delete from rm.elements where id = $1`, [el])).rejects.toThrow();
    await restoreElement(el);
    await syncOnce(remote(A), A);
  });

  it('um colega (leitor) recebe o elemento e não o pode alterar; quem está fora não o vê', async () => {
    const r = await remote(B).pull('0');
    const ch = r.changes.find((c) => c.entity === 'element' && c.id === el);
    expect(ch?.data).toMatchObject({ type: 'Sinal de perigo', archivedAt: null });
    const [res] = await remote(B).push([{ op_id: crypto.randomUUID(), entity: 'element', id: el, base_rev: ch!.rev, data: { ...ch!.data, notes: 'B' } }]);
    expect(res.status).toBe('recusada');
    const C = '00000000-0000-4000-8000-0000000000e3';
    await createUser(db, C, 'Fora E9 (teste)');
    expect((await remote(C).pull('0')).changes.some((c) => c.entity === 'element')).toBe(false);
  });

  it('valida no servidor (coordenadas de um ponto, estado)', async () => {
    const bad = { ...(await server(el)), coords: [[-8, 40], [-8.1, 40]] };
    const [r] = await remote(A).push([{ op_id: crypto.randomUUID(), entity: 'element', id: crypto.randomUUID(), base_rev: null, data: bad }]);
    expect(r).toMatchObject({ status: 'recusada', code: '23514' });
    const [r2] = await remote(A).push([{ op_id: crypto.randomUUID(), entity: 'element', id: crypto.randomUUID(), base_rev: null, data: { ...(await server(el)), state: 'novo' } }]);
    expect(r2.status).toBe('recusada');
  });

  it('alteração simultânea: conflito, nada é sobreposto; "manter a minha" reenvia', async () => {
    const srv = await server(el);
    await remote(A).push([{ op_id: crypto.randomUUID(), entity: 'element', id: el, base_rev: Number(srv.rev), data: { ...srv, notes: 'Noutro aparelho', deviceId: 'outro' } }]);
    await updateElement(el, { notes: 'Neste aparelho' });
    const r = await syncOnce(remote(A), A);
    expect(r.conflicts).toBe(1);
    expect((await measureDb.elements.get(el))!.notes).toBe('Neste aparelho');
    const [c] = await conflicts();
    expect(c.element?.id).toBe(el);
    await resolveKeepMine(c.seq!);
    await syncOnce(remote(A), A);
    expect((await server(el)).notes).toBe('Neste aparelho');
    expect((await elementHistory(el)).some((h) => h.action === 'conflito')).toBe(true);
  });
});
