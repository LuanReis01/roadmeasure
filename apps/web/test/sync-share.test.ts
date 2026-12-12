/**
 * Sincronização — projetos partilhados, percursos GPS e referências PK. Motor real (Dexie em
 * memória) contra as migrações reais (PGlite). Este "dispositivo" é do utilizador B; o utilizador A
 * (dono dos projetos) e o validador V atuam diretamente no servidor. Dados FICTÍCIOS.
 */
import './browser-env';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { measureDb } from '../src/features/measure/db';
import { createMeasurement, listMeasurements, pendingOps } from '../src/features/measure/measureRepo';
import { activeProjectId, createProject, setActiveProjectId } from '../src/features/measure/projects';
import { pkDb } from '../src/features/pk/db';
import { setUserName } from '../src/features/pk/identity';
import { createReference, referenceHistory, resolveConflict, updateReference } from '../src/features/pk/refsDb';
import { allowOldRefs, refCounts } from '../src/features/sync/refSync';
import type { FileStore, OpResult, PullResult, Remote, RemoteProject, ServerOp } from '../src/features/sync/remote';
import { decodeRaw, encodeRaw, RAW_BUCKET } from '../src/features/track/rawFile';
import type { TrackRow } from '../src/features/measure/db';
import { TRACK_PRESETS } from '@roadmeasure/geo';
import { deleteProject, renameProject, restoreProject, syncOnce } from '../src/features/sync/syncEngine';
import { LOCAL_PROJECT_ID } from '../src/features/measure/db';
import { TrackSession } from '../src/features/track/trackDb';

const A = '00000000-0000-4000-8000-00000000a002';
const B = '00000000-0000-4000-8000-00000000b002';
const V = '00000000-0000-4000-8000-00000000c002'; // validador
let db: PGlite;

/** "Storage": o conteúdo fica em memória; a autorização é a das políticas reais em storage.objects. */
const blobs = new Map<string, Uint8Array>();
function pgFiles(uid: string): FileStore {
  return {
    async put(bucket, path, bytes) {
      await asUser(db, uid);
      await db.query(`insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3) on conflict (bucket_id, name) do update set updated_at = now()`, [bucket, path, uid]);
      blobs.set(`${bucket}/${path}`, bytes);
    },
    async get(bucket, path) {
      await asUser(db, uid);
      const r = await db.query(`select 1 from storage.objects where bucket_id = $1 and name = $2`, [bucket, path]);
      if (!r.rows.length || !blobs.has(`${bucket}/${path}`)) throw new Error('Ficheiro não encontrado');
      return blobs.get(`${bucket}/${path}`)!;
    },
  };
}

function pgRemote(uid: string): Remote {
  return {
    files: pgFiles(uid),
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
  };
}
const remoteB = () => pgRemote(B);
async function as<T>(uid: string, sql: string, params: unknown[] = []): Promise<T> {
  await asUser(db, uid);
  return (await db.query<{ r: T }>(sql, params)).rows[0]?.r as T;
}
const serverPush = (uid: string, ops: unknown[]) => as<OpResult[]>(uid, 'select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)]);
const serverRef = (id: string) => as<Record<string, unknown>>(A, `select rm.entity_json('pk_ref', $1) r`, [id]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const P = crypto.randomUUID(); // projeto do utilizador A
const M1 = crypto.randomUUID();
const ref = { road: 'A99', pk: 12_300, lon: -8.6, lat: 41.15, accuracy: 4, direction: 'crescente' as const, heading: null, coordSource: 'gps' as const, observedIn: 'marco' as const, user: 'Técnico B (teste)', notes: '', observedAt: '2026-12-12T09:00:00.000Z' };
let oldRefId = '';

beforeAll(async () => {
  db = await createDb();
  await createUser(db, A, 'Dono A (teste)', 'dono.a@teste.invalid');
  await createUser(db, B, 'Técnico B (teste)', 'tecnico.b@teste.invalid');
  await createUser(db, V, 'Validador V (teste)', 'validador.v@teste.invalid');
  await asAdmin(db);
  await db.query('update rm.profiles set validador = true where id = $1', [V]);
  setUserName('Técnico B (teste)');
  await measureDb.open();
  // referência registada neste dispositivo ANTES da primeira sessão (ex.: em testes)
  oldRefId = (await createReference({ ...ref, notes: 'antiga' })).id;
  await sleep(5);
  // o utilizador A cria um projeto com uma medição
  const r = await serverPush(A, [
    { op_id: crypto.randomUUID(), entity: 'project', id: P, base_rev: null, data: { name: 'Obra A99 (teste)', deviceId: 'a' } },
    { op_id: crypto.randomUUID(), entity: 'measurement', id: M1, base_rev: null, data: { projectId: P, kind: 'distancia', name: 'Distância A', origin: 'desenho', coords: [[-8.6, 41.15], [-8.59, 41.15]], calc: { length_m: 840, quantity: 840, unit: 'm' }, createdBy: 'Dono A (teste)', deviceId: 'a' } },
  ]);
  expect(r.map((x) => x.status)).toEqual(['aplicada', 'aplicada']);
}, 120000);

describe('referências PK na base central', () => {
  it('referências antigas esperam autorização; as novas são enviadas automaticamente', async () => {
    const r1 = await syncOnce(remoteB(), B);
    expect(r1.refs).toMatchObject({ sent: 0, waiting: 1 });
    expect(await serverRef(oldRefId)).toBeNull();

    const nova = await createReference({ ...ref, pk: 12_400, lon: -8.599, notes: 'nova' });
    const r2 = await syncOnce(remoteB(), B);
    expect(r2.refs).toMatchObject({ sent: 1, applied: 1, waiting: 1 });
    expect(await serverRef(nova.id)).toMatchObject({ road: 'A99', pk: 12400, user: 'Técnico B (teste)', userId: B, status: 'por-validar', classification: 'observado', rev: 1 });
    expect(await pkDb.refs.get(nova.id)).toMatchObject({ syncRev: 1, syncLocalRev: 1 });

    allowOldRefs(B);
    const r3 = await syncOnce(remoteB(), B);
    expect(r3.refs).toMatchObject({ applied: 1, waiting: 0 });
    expect(await serverRef(oldRefId)).toMatchObject({ notes: 'antiga' });
    expect(await refCounts(B)).toMatchObject({ pending: 0, waiting: 0 });
  });

  it('recebe referências de outros e a classificação "oficial" dada por um validador', async () => {
    const id = crypto.randomUUID();
    await serverPush(A, [{ op_id: crypto.randomUUID(), entity: 'pk_ref', id, base_rev: null, data: { ...ref, pk: 15_000, user: 'Dono A (teste)', deviceId: 'a' } }]);
    // o validador classifica a referência de B como oficial, com fonte
    const cur = await serverRef(oldRefId);
    const [v] = await serverPush(V, [{ op_id: crypto.randomUUID(), entity: 'pk_ref', id: oldRefId, base_rev: cur.rev, data: { ...cur, status: 'validada', classification: 'oficial', sourceEntity: 'Entidade fictícia (teste)', sourceReference: 'Ofício 0/2026 (teste)' } }]);
    expect(v.status).toBe('aplicada');

    const r = await syncOnce(remoteB(), B);
    expect(r.refs.received).toBe(2);
    expect(await pkDb.refs.get(id)).toMatchObject({ pk: 15000, user: 'Dono A (teste)', syncRev: 1 });
    const mine = await pkDb.refs.get(oldRefId);
    expect(mine).toMatchObject({ status: 'validada', classification: 'oficial', sourceEntity: 'Entidade fictícia (teste)', syncRev: 2 });
    expect((await referenceHistory(oldRefId)).at(-1)).toMatchObject({ action: 'recebida', changes: { status: { from: 'por-validar', to: 'validada' } } });

    // uma correção de B mantém a classificação oficial no servidor (não é rebaixada)
    await updateReference(oldRefId, { notes: 'antiga, marco pintado' }, 'Nota do terreno');
    expect((await syncOnce(remoteB(), B)).refs.applied).toBe(1);
    expect(await serverRef(oldRefId)).toMatchObject({ notes: 'antiga, marco pintado', classification: 'oficial', rev: 3 });
  });

  it('alteração simultânea: conflito sem sobreposição; "adotar a recebida" fica sincronizada', async () => {
    const cur = await serverRef(oldRefId);
    await serverPush(V, [{ op_id: crypto.randomUUID(), entity: 'pk_ref', id: oldRefId, base_rev: cur.rev, data: { ...cur, notes: 'corrigida pelo validador' } }]);
    await updateReference(oldRefId, { pk: 12_301 }, 'Releitura do marco');

    const r = await syncOnce(remoteB(), B);
    expect(r.refs.conflicts).toBe(1);
    expect(await serverRef(oldRefId)).toMatchObject({ pk: 12300, notes: 'corrigida pelo validador', rev: 4 });
    const local = await pkDb.refs.get(oldRefId);
    expect(local).toMatchObject({ pk: 12301, conflictServerRev: 4 });
    expect(local!.conflict).toMatchObject({ notes: 'corrigida pelo validador' });
    expect(await refCounts(B)).toMatchObject({ conflicts: 1, pending: 0 });

    await resolveConflict(oldRefId, 'recebida');
    expect(await pkDb.refs.get(oldRefId)).toMatchObject({ pk: 12300, notes: 'corrigida pelo validador', conflict: null, syncRev: 4, classification: 'oficial' });
    expect(await refCounts(B)).toMatchObject({ conflicts: 0, pending: 0 });
    expect((await syncOnce(remoteB(), B)).refs.sent).toBe(0);
  });

  it('sem permissão (alterar a referência de outro sem ser validador): recusada, com o motivo', async () => {
    const other = (await pkDb.refs.toArray()).find((r) => r.user === 'Dono A (teste)')!;
    await updateReference(other.id, { notes: 'tentativa de B' }, 'teste');
    const r = await syncOnce(remoteB(), B);
    expect(r.refs.refused).toBe(1);
    expect((await pkDb.refs.get(other.id))?.syncError).toMatchObject({ code: '42501' });
    expect(await refCounts(B)).toMatchObject({ refused: 1, pending: 0 });
    expect(await serverRef(other.id)).toMatchObject({ notes: '' });
  });
});

describe('projetos partilhados', () => {
  it('leitor: recebe o projeto inteiro e não pode alterar neste dispositivo', async () => {
    await as(A, 'select rm.add_member($1, $2, $3) r', [P, 'tecnico.b@teste.invalid', 'leitor']);
    const r = await syncOnce(remoteB(), B);
    expect(r.projectsAdded).toBe(1);
    expect(await measureDb.projects.get(P)).toMatchObject({ name: 'Obra A99 (teste)', role: 'leitor', remoteId: P });
    expect(await measureDb.measurements.get(M1)).toMatchObject({ name: 'Distância A', projectId: P, syncRev: 1 });

    setActiveProjectId(P);
    expect(activeProjectId()).toBe(P);
    expect((await listMeasurements({ projectId: P })).map((m) => m.id)).toEqual([M1]);
    await expect(createMeasurement({ name: 'x', kind: 'distancia', coords: [[-8.6, 41.15], [-8.59, 41.15]], origin: 'desenho', width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null })).rejects.toThrow(/só de leitura/);
  });

  it('editor: grava um percurso GPS; vão a medição e o resumo (contagens de pontos rejeitados)', async () => {
    await as(A, 'select rm.set_member_role($1, $2, $3) r', [P, B, 'editor']);
    await syncOnce(remoteB(), B);
    expect((await measureDb.projects.get(P))?.role).toBe('editor');

    const s = await TrackSession.start('pe', 'Percurso B (teste)');
    const t0 = Date.parse('2026-12-12T10:00:00Z');
    const fixes = [
      { t: t0, lon: -8.6, lat: 41.15, acc: 4 },
      { t: t0 + 5000, lon: -8.59995, lat: 41.15, acc: 4 },
      { t: t0 + 10000, lon: -8.5999, lat: 41.15, acc: 80 }, // impreciso
      { t: t0 + 15000, lon: -8.59985, lat: 41.15, acc: 4 },
      { t: t0 + 20000, lon: -8.5998, lat: 41.15, acc: 4 },
    ];
    for (const f of fixes) await s.add({ ...f, speed: null, heading: null, alt: null });
    const m = await s.finish();
    expect(m).toMatchObject({ projectId: P, kind: 'percurso' });

    const r = await syncOnce(remoteB(), B);
    expect(r).toMatchObject({ refused: 0, conflicts: 0 });
    expect(await pendingOps()).toEqual([]);
    const trk = await as<Record<string, unknown>>(B, `select rm.entity_json('track', $1) r`, [s.track.id]);
    expect(trk).toMatchObject({ projectId: P, measurementId: m!.id, status: 'terminado', pointsTotal: 5, mode: 'pe' });
    expect(trk.pointsUsed as number).toBeLessThan(5);
    expect(Object.values(trk.rejected as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(5 - (trk.pointsUsed as number));
    // posições brutas no ficheiro do servidor: todas, incluindo a rejeitada e o motivo
    const path = `${P}/${s.track.id}.json.gz`;
    expect(trk.rawFile).toBe(path);
    const f = await decodeRaw(await pgFiles(A).get(RAW_BUCKET, path));
    expect(f.points).toHaveLength(5);
    expect(f.points.find((p) => p.acc === 80)).toMatchObject({ status: 'rejeitado', reason: 'impreciso' });
    expect(f.track).toMatchObject({ id: s.track.id, createdBy: 'Técnico B (teste)', mode: 'pe' });
    expect(await measureDb.tracks.get(s.track.id)).toMatchObject({ rawPath: path, rawUploadedRev: (await measureDb.tracks.get(s.track.id))!.rev });
    // sem alterações, a sincronização seguinte não volta a enviar o ficheiro
    expect((await syncOnce(remoteB(), B)).rawUploaded).toBe(0);
  });

  it('sem armazenamento de ficheiros (ex.: 0005 por aplicar): o resto sincroniza e o ficheiro é enviado depois', async () => {
    const s = await TrackSession.start('pe', 'Percurso B2 (teste)');
    const t0 = Date.parse('2026-12-12T12:00:00Z');
    for (let k = 0; k < 3; k++) await s.add({ t: t0 + k * 5000, lon: -8.6 + k * 0.00005, lat: 41.16, acc: 4, speed: null, heading: null, alt: null });
    await s.finish();
    const broken: Remote = { ...remoteB(), files: { put: () => Promise.reject(new Error('Bucket not found')), get: () => Promise.reject(new Error('Bucket not found')) } };
    const r1 = await syncOnce(broken, B);
    expect(r1).toMatchObject({ rawFailed: 1, rawUploaded: 0, refused: 0, conflicts: 0 });
    expect(r1.rawError).toMatch(/Bucket not found/);
    expect(await pendingOps()).toEqual([]);
    expect(await as<Record<string, unknown>>(B, `select rm.entity_json('track', $1) r`, [s.track.id])).toMatchObject({ rawFile: null, status: 'terminado' });

    const r2 = await syncOnce(remoteB(), B);
    expect(r2).toMatchObject({ rawUploaded: 1, rawFailed: 0 });
    expect(await as<Record<string, unknown>>(B, `select rm.entity_json('track', $1) r`, [s.track.id])).toMatchObject({ rawFile: `${P}/${s.track.id}.json.gz`, rev: 2 });
  });

  it('recebe o percurso de um colega com todas as posições', async () => {
    const id = crypto.randomUUID();
    const t: TrackRow = { id, name: 'Percurso A (teste)', mode: 'carro', status: 'terminado', opts: { ...TRACK_PRESETS.carro }, includeGaps: false, part: 0, startedAt: '2026-12-12T11:00:00.000Z', endedAt: '2026-12-12T11:05:00.000Z', updatedAt: '2026-12-12T11:05:00.000Z', measurementId: null, projectId: P, deviceId: 'a', createdBy: 'Dono A (teste)', rev: 1 };
    const pts = [0, 1, 2].map((k) => ({ trackId: id, seq: k, part: 0, t: Date.parse(t.startedAt) + k * 1000, lon: -8.6 + k * 0.0002, lat: 41.15, acc: 5, speed: null, heading: null, alt: null, status: 'ok' as const, reason: null, gap: false, excluded: null, manual: null, orig: null }));
    const path = `${P}/${id}.json.gz`;
    await pgFiles(A).put(RAW_BUCKET, path, await encodeRaw(t, pts), 'application/gzip');
    const [r] = await serverPush(A, [{ op_id: crypto.randomUUID(), entity: 'track', id, base_rev: null, data: { projectId: P, name: t.name, mode: 'carro', status: 'terminado', opts: t.opts, startedAt: t.startedAt, endedAt: t.endedAt, pointsTotal: 3, pointsUsed: 3, rawFile: path, deviceId: 'a' } }]);
    expect(r.status).toBe('aplicada');

    const rep = await syncOnce(remoteB(), B);
    expect(rep).toMatchObject({ rawDownloaded: 1, rawFailed: 0 });
    expect(await measureDb.tracks.get(id)).toMatchObject({ name: 'Percurso A (teste)', projectId: P, createdBy: 'Dono A (teste)', rawPending: null, rawPath: path, syncRev: 1 });
    const local = await measureDb.trackPoints.where('trackId').equals(id).toArray();
    expect(local.map((p) => p.lon)).toEqual(pts.map((p) => p.lon));
    // nada é reenviado
    expect(rep.rawUploaded).toBe(0);
    expect((await pendingOps()).filter((o) => o.entityId === id)).toEqual([]);
  });

  it('projeto criado neste dispositivo vai para o servidor (mesmo vazio) com B como dono', async () => {
    const p = await createProject('Levantamento B (teste)');
    await syncOnce(remoteB(), B);
    expect(await measureDb.projects.get(p.id)).toMatchObject({ remoteId: p.id, role: 'dono' });
    expect(await as<{ role: string }[]>(B, 'select rm.my_projects() r')).toEqual(expect.arrayContaining([expect.objectContaining({ id: p.id, role: 'dono' })]));
  });

  it('eliminar projeto: só o dono; com alterações por enviar é recusado; nada é apagado e pode ser reposto', async () => {
    const meas = { kind: 'distancia' as const, coords: [[-8.6, 41.17], [-8.59, 41.17]] as [number, number][], origin: 'desenho' as const, width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null };
    // B é editor do projeto de A: não pode eliminá-lo
    await expect(deleteProject(remoteB(), P)).rejects.toThrow(/Só o dono/);
    expect(await as<Record<string, unknown>>(A, `select rm.entity_json('project', $1) r`, [P])).toMatchObject({ deletedAt: null });

    // projeto do próprio B, com uma medição por enviar
    const p = await createProject('A eliminar B (teste)');
    await syncOnce(remoteB(), B);
    setActiveProjectId(p.id);
    const m = await createMeasurement({ ...meas, name: 'Medição do projeto a eliminar' });
    await expect(deleteProject(remoteB(), p.id)).rejects.toThrow(/por enviar/);
    await syncOnce(remoteB(), B);
    await deleteProject(remoteB(), p.id);

    // eliminação lógica no servidor (registada no histórico como "apagada"); medição intacta
    expect((await as<Record<string, unknown>>(B, `select rm.entity_json('project', $1) r`, [p.id])).deletedAt).toBeTruthy();
    expect(await as<Record<string, unknown>>(B, `select rm.entity_json('measurement', $1) r`, [m.id])).toMatchObject({ name: 'Medição do projeto a eliminar', deletedAt: null });
    expect((await as<{ id: string; deletedAt: string | null }[]>(B, 'select rm.my_projects() r')).find((x) => x.id === p.id)?.deletedAt).toBeTruthy();
    expect((await measureDb.projects.get(p.id))?.deletedAt).toBeTruthy();
    expect(await measureDb.measurements.get(m.id)).toBeTruthy();
    // projeto eliminado não aceita alterações neste dispositivo
    await expect(createMeasurement({ ...meas, name: 'x' })).rejects.toThrow(/foi eliminado/);
    // a sincronização seguinte mantém o estado (vem do servidor)
    await syncOnce(remoteB(), B);
    expect((await measureDb.projects.get(p.id))?.deletedAt).toBeTruthy();

    await restoreProject(remoteB(), p.id);
    expect(await as<Record<string, unknown>>(B, `select rm.entity_json('project', $1) r`, [p.id])).toMatchObject({ deletedAt: null });
    await syncOnce(remoteB(), B);
    expect((await measureDb.projects.get(p.id))?.deletedAt).toBeNull();
    expect((await createMeasurement({ ...meas, name: 'Depois de repor' })).projectId).toBe(p.id);
    await syncOnce(remoteB(), B);
  });

  it('eliminar projeto só deste dispositivo: sai da fila de envio e volta a ela ao repor', async () => {
    const p = await createProject('Só local (teste)');
    setActiveProjectId(p.id);
    const m = await createMeasurement({ name: 'Local', kind: 'distancia', coords: [[-8.6, 41.18], [-8.59, 41.18]], origin: 'desenho', width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null });
    expect((await pendingOps()).some((o) => o.entityId === m.id)).toBe(true);
    await deleteProject(null, p.id);
    expect((await measureDb.projects.get(p.id))?.deletedAt).toBeTruthy();
    expect((await pendingOps()).some((o) => o.entityId === m.id)).toBe(false);
    expect(await measureDb.measurements.get(m.id)).toMatchObject({ name: 'Local' }); // os dados ficam
    // o "Projeto local" por omissão nunca é eliminado
    await expect(deleteProject(null, LOCAL_PROJECT_ID)).rejects.toThrow(/não pode ser eliminado/);
    await restoreProject(null, p.id);
    expect((await pendingOps()).some((o) => o.entityId === m.id)).toBe(true);
    // é enviado normalmente na sincronização seguinte
    await syncOnce(remoteB(), B);
    expect(await as<Record<string, unknown>>(B, `select rm.entity_json('measurement', $1) r`, [m.id])).toMatchObject({ name: 'Local', projectId: p.id });
    setActiveProjectId(P);
  });

  it('mudar o nome do projeto: só o dono; chega aos outros membros; projeto local muda logo', async () => {
    // B é editor do projeto de A: não pode mudar o nome
    await expect(renameProject(remoteB(), P, 'Outro nome')).rejects.toThrow(/Só o dono/);
    await expect(renameProject(null, LOCAL_PROJECT_ID, 'X')).rejects.toThrow(/não pode mudar de nome/);
    // projeto do próprio B, já na base central
    const p = await createProject('Nome antigo (teste)');
    await syncOnce(remoteB(), B);
    await expect(renameProject(remoteB(), p.id, '   ')).rejects.toThrow(/Indique o nome/);
    await expect(renameProject(null, p.id, 'Sem rede')).rejects.toThrow(/Entre na base central/);
    await renameProject(remoteB(), p.id, '  Nome novo (teste) ');
    expect(await as<Record<string, unknown>>(B, `select rm.entity_json('project', $1) r`, [p.id])).toMatchObject({ name: 'Nome novo (teste)', deletedAt: null });
    expect((await measureDb.projects.get(p.id))?.name).toBe('Nome novo (teste)');
    // a sincronização seguinte não o reverte
    await syncOnce(remoteB(), B);
    expect((await measureDb.projects.get(p.id))?.name).toBe('Nome novo (teste)');
    // projeto só deste dispositivo: muda logo e vai com o novo nome no primeiro envio
    const q = await createProject('Local antigo (teste)');
    await renameProject(null, q.id, 'Local novo (teste)');
    await syncOnce(remoteB(), B);
    expect(await as<Record<string, unknown>>(B, `select rm.entity_json('project', $1) r`, [q.id])).toMatchObject({ name: 'Local novo (teste)' });
  });

  it('removido do projeto: os dados ficam neste dispositivo, mas deixam de poder ser alterados', async () => {
    await as(A, 'select rm.remove_member($1, $2) r', [P, B]);
    await syncOnce(remoteB(), B);
    expect(await measureDb.projects.get(P)).toMatchObject({ revoked: true });
    expect(await measureDb.measurements.get(M1)).toBeTruthy();
    await expect(createMeasurement({ name: 'x', kind: 'distancia', coords: [[-8.6, 41.15], [-8.59, 41.15]], origin: 'desenho', width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null })).rejects.toThrow(/Deixou de ter acesso/);
  });
});
