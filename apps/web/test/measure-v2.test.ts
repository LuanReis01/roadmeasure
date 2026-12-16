/**
 * Base local de medições v2: migração v1 → v2 sem perdas, histórico, fila de envio idempotente,
 * eliminação lógica, cópia de segurança e percursos GPS (gravação, pausa, recuperação, revisão).
 * Corre sobre o código real (Dexie) com IndexedDB em memória. Dados e posições FICTÍCIOS.
 */
import './browser-env';
import Dexie from 'dexie';
import { beforeAll, describe, expect, it } from 'vitest';
import { geodesicDestination, noFixPeriods, type LonLat, type RawFix } from '@roadmeasure/geo';
import { measureDb, quantities, type Measurement } from '../src/features/measure/db';
import {
  createMeasurement,
  deleteMeasurement,
  exportBackup,
  importBackup,
  listMeasurements,
  measurementHistory,
  pendingOps,
  restoreMeasurement,
  updateMeasurement,
} from '../src/features/measure/measureRepo';
import { setUserName } from '../src/features/pk/identity';
import { TrackSession, finishTrack, insertPoint, movePoint, refilter, togglePoint, trackPoints, unfinishedTracks } from '../src/features/track/trackDb';

const V1_ROWS = [
  {
    id: 'v1-linha',
    name: 'Linha antiga',
    kind: 'linha',
    coords: [[-8.43, 40.2], [-8.42, 40.2], [-8.42, 40.21]],
    origin: 'desenho',
    width: 0.15,
    multiplier: 2,
    notes: 'nota',
    road: null,
    pkStart: null,
    pkEnd: null,
    pkQuality: null,
    pkSource: null,
    gpsAccuracy: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'v1-area',
    name: 'Área antiga',
    kind: 'area',
    coords: [[-8.43, 40.2], [-8.42, 40.2], [-8.42, 40.21], [-8.43, 40.21]],
    origin: 'gps',
    width: null,
    multiplier: 1,
    notes: '',
    road: null,
    pkStart: null,
    pkEnd: null,
    pkQuality: null,
    pkSource: null,
    gpsAccuracy: 6,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
  },
];

beforeAll(async () => {
  setUserName('Utilizador A (teste)');
  const v1 = new Dexie('roadmeasure-measure');
  v1.version(1).stores({ measurements: 'id, kind, origin, road, updatedAt' });
  await v1.table('measurements').bulkAdd(V1_ROWS);
  v1.close();
});

describe('migração v1 → v2', () => {
  it('mantém todas as medições, campos e quantidades; acrescenta os campos novos', async () => {
    const all = await measureDb.measurements.toArray();
    expect(all).toHaveLength(2);
    for (const old of V1_ROWS) {
      const m = all.find((x) => x.id === old.id)!;
      expect(m).toMatchObject(old);
      expect(m).toMatchObject({ projectId: 'local', rev: 1, deletedAt: null, calcVersion: 1, breaks: null, trackId: null });
      expect(quantities(m).main.value).toBeCloseTo(quantities(old as unknown as Measurement).main.value, 9);
    }
    expect(measureDb.verno).toBe(6); // v1 → v2 (campos novos) → v3 (E4: tabela trackEdits) → v4 (E5: origem «estrada») → v5 (E7: fotografias) → v6 (E9: elementos)
  });
  it('guarda uma cópia JSON integral antes de migrar', async () => {
    const b = await measureDb.backups.toArray();
    expect(b).toHaveLength(1);
    const byId = (a: { id: string }, c: { id: string }) => a.id.localeCompare(c.id);
    expect([...JSON.parse(b[0].json).measurements].sort(byId)).toEqual([...V1_ROWS].sort(byId));
  });
  it('regista a migração no histórico, cria o projeto local e põe as medições na fila de envio', async () => {
    expect((await measurementHistory('v1-linha')).map((h) => h.action)).toEqual(['migrada']);
    expect(await measureDb.projects.get('local')).toBeTruthy();
    expect((await pendingOps()).map((o) => o.entityId).sort()).toEqual(['v1-area', 'v1-linha']);
  });
});

describe('histórico, fila de envio e eliminação lógica', () => {
  it('cada alteração aumenta a revisão e fica no histórico; a fila tem uma só operação por medição', async () => {
    const m = await createMeasurement({ name: 'D1', kind: 'distancia', coords: [[0, 0], [1, 0]], origin: 'desenho', width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null });
    expect(m).toMatchObject({ rev: 1, createdBy: 'Utilizador A (teste)', projectId: 'local' });
    const m2 = await updateMeasurement(m.id, { name: 'D1 corrigida' });
    const m3 = await updateMeasurement(m.id, { coords: [[0, 0], [0, 1]] });
    expect(m2!.rev).toBe(2);
    expect(m3!.rev).toBe(3);
    // alteração sem diferenças não cria revisão
    expect((await updateMeasurement(m.id, { name: 'D1 corrigida' }))!.rev).toBe(3);
    const h = await measurementHistory(m.id);
    expect(h.map((x) => x.action)).toEqual(['criada', 'editada', 'editada']);
    expect(h[1].changes.name).toEqual({ from: 'D1', to: 'D1 corrigida' });
    const ops = (await pendingOps()).filter((o) => o.entityId === m.id);
    expect(ops).toHaveLength(1);
    expect(ops[0].rev).toBe(3);
    expect(new Set((await pendingOps()).map((o) => o.opId)).size).toBe((await pendingOps()).length);
  });
  it('apagar não elimina: sai da lista, fica nas apagadas e pode ser reposta', async () => {
    await deleteMeasurement('v1-area');
    expect((await listMeasurements()).some((m) => m.id === 'v1-area')).toBe(false);
    expect((await listMeasurements({ deleted: true })).map((m) => m.id)).toEqual(['v1-area']);
    expect(await measureDb.measurements.get('v1-area')).toBeTruthy();
    await restoreMeasurement('v1-area');
    expect((await listMeasurements()).some((m) => m.id === 'v1-area')).toBe(true);
    expect((await measurementHistory('v1-area')).map((h) => h.action)).toEqual(['migrada', 'apagada', 'reposta']);
  });
});

describe('cópia de segurança', () => {
  it('reposição não apaga nem substitui versões locais mais recentes; acrescenta as que faltam', async () => {
    const b = await exportBackup();
    const n = b.measurements.length;
    await updateMeasurement('v1-linha', { notes: 'alterada depois da cópia' });
    const extra = { ...b.measurements[0], id: 'so-na-copia', name: 'Só na cópia' };
    const r = await importBackup({ ...b, measurements: [...b.measurements, extra] });
    expect(r).toMatchObject({ added: 1, updated: 0, kept: n });
    expect((await measureDb.measurements.get('v1-linha'))!.notes).toBe('alterada depois da cópia');
    expect(await measureDb.measurements.get('so-na-copia')).toBeTruthy();
  });
  it('recusa ficheiros que não são cópias do RoadMeasure', async () => {
    await expect(importBackup({ type: 'FeatureCollection' })).rejects.toThrow(/não é uma cópia/);
  });
});

/**
 * Caminhada simulada: `n` posições, 1 por segundo, `step` m para leste.
 * Sem rumo declarado: estes testes verificam a mecânica da gravação (pausa, revisão, reentrega) com
 * todos os vértices; o espaçamento adaptado ao rumo (E3) tem testes próprios (trajectories, track-e3).
 */
function walk(from: LonLat, n: number, step: number, t0: number, az = 90): RawFix[] {
  const out: RawFix[] = [];
  let p = from;
  for (let i = 0; i < n; i++) {
    out.push({ t: t0 + i * 1000, lon: p[0], lat: p[1], acc: 4, speed: 1.4, heading: null, alt: null });
    p = geodesicDestination(p, az, step);
  }
  return out;
}

describe('percurso GPS', () => {
  it('grava, pausa (o deslocamento em pausa não conta), retoma e cria a medição "percurso"', async () => {
    const s = await TrackSession.start('pe', 'Percurso teste');
    const a = walk([-8.4, 40.2], 11, 3, 0); // 30 m
    for (const f of a) await s.add(f);
    await s.pause();
    // posições recebidas em pausa são ignoradas
    expect(await s.add(walk([-8.39, 40.2], 1, 3, 20000)[0])).toEqual([]);
    await s.resume();
    const b = walk(geodesicDestination([a[10].lon, a[10].lat], 90, 800), 6, 3, 60000); // 15 m, 800 m depois
    for (const f of b) await s.add(f);
    const m = await s.finish();
    expect(m).toMatchObject({ kind: 'percurso', origin: 'gps', trackId: s.track.id });
    expect(quantities(m!).main.value).toBeCloseTo(45, 1);
    expect(m!.breaks).toEqual([11]);
    expect(quantities(m!).geo.excludedLength).toBeCloseTo(800, 0);
    const t = await measureDb.tracks.get(s.track.id);
    expect(t).toMatchObject({ status: 'terminado', measurementId: m!.id, part: 1 });
    expect(await trackPoints(s.track.id)).toHaveLength(17);
  });

  it('recupera um percurso interrompido (aplicação fechada) e continua a numeração', async () => {
    const s = await TrackSession.start('carro', 'Interrompido');
    for (const f of walk([-8.5, 40.3], 5, 20, 0)) await s.add(f);
    // "fecho da aplicação": a sessão em memória perde-se
    const pend = await unfinishedTracks();
    expect(pend.map((t) => t.id)).toContain(s.track.id);
    const r = await TrackSession.recover(pend.find((t) => t.id === s.track.id)!);
    expect(r.track.status).toBe('pausado');
    await r.resume();
    const out = await r.add(walk([-8.49, 40.3], 1, 20, 120000)[0]);
    expect(out[0].seq).toBe(5);
    const m = await r.finish();
    expect(m!.coords).toHaveLength(6);
    expect(m!.breaks).toEqual([5]); // pausa (aplicação fechada) não é contada
    expect(await unfinishedTracks()).toHaveLength(0);
  });

  it('revisão: excluir, mover, acrescentar e reaplicar filtros atualiza a medição com histórico', async () => {
    const s = await TrackSession.start('pe', 'Rever');
    for (const f of walk([-8.6, 40.1], 6, 3, 0)) await s.add(f); // 15 m em reta
    const m = (await s.finish())!;
    const id = s.track.id;
    await togglePoint(id, 5); // excluir o último → 12 m
    let r = (await finishTrack(id))!;
    expect(quantities(r).main.value).toBeCloseTo(12, 1);
    await togglePoint(id, 5); // voltar a incluir
    const p2 = (await trackPoints(id))[2];
    await movePoint(id, 2, geodesicDestination([p2.lon, p2.lat], 0, 4)); // desvio de 4 m
    await insertPoint(id, 0, geodesicDestination([-8.6, 40.1], 90, 1.5));
    r = (await finishTrack(id))!;
    expect(r.coords).toHaveLength(7);
    expect(quantities(r).main.value).toBeGreaterThan(15);
    const moved = (await trackPoints(id)).find((p) => p.seq === 2)!;
    expect(moved.manual).toBe('movido');
    expect(moved.orig).toEqual([p2.lon, p2.lat]);
    await refilter(id); // mantém as decisões manuais
    expect((await trackPoints(id)).find((p) => p.seq === 2)!.manual).toBe('movido');
    const h = await measurementHistory(m.id);
    expect(h.map((x) => x.action)).toEqual(['criada', 'editada', 'editada']);
    expect(r.rev).toBe(3);
  });
});

describe('E1b: integridade da gravação (sinal, valores inválidos, recuperação)', () => {
  it('perda e regresso do sinal: nenhuma posição é inventada; o troço sem posições é lacuna e fica registado', async () => {
    const s = await TrackSession.start('pe', 'Sem sinal');
    const a = walk([-8.7, 40.0], 6, 3, 0); // 15 m
    for (const f of a) await s.add(f);
    // 40 s sem posições (> gapTime a pé = 30 s), depois volta 60 m à frente
    const b = walk(geodesicDestination([a[5].lon, a[5].lat], 90, 60), 5, 3, 45_000);
    for (const f of b) await s.add(f);
    const m = (await s.finish())!;
    const pts = await trackPoints(s.track.id);
    expect(pts).toHaveLength(11); // só as recebidas
    expect(quantities(m).main.value).toBeCloseTo(15 + 12, 1); // o troço de 60 m não conta
    expect(quantities(m).geo.excludedLength).toBeCloseTo(60, 0);
    expect(noFixPeriods(pts)).toHaveLength(1);
    expect(noFixPeriods(pts)[0].seconds).toBeCloseTo(40, 5);
  });

  it('valores inválidos: posição aceite, valor recebido guardado tal como veio, aviso guardado e mantido no recálculo', async () => {
    const s = await TrackSession.start('pe', 'Valores inválidos');
    const fx = walk([-8.71, 40.0], 5, 3, 0).map((f, k) => (k === 2 ? { ...f, speed: -3, heading: 720, alt: 1e6 } : f));
    for (const f of fx) await s.add(f);
    await s.finish();
    let p = (await trackPoints(s.track.id)).find((x) => x.seq === 2)!;
    expect(p).toMatchObject({ status: 'ok', speed: -3, heading: 720, alt: 1e6, flags: ['velocidade-invalida', 'rumo-invalido', 'altitude-invalida'] });
    expect((await trackPoints(s.track.id)).filter((x) => x.flags?.length)).toHaveLength(1);
    await refilter(s.track.id);
    p = (await trackPoints(s.track.id)).find((x) => x.seq === 2)!;
    expect(p.flags).toEqual(['velocidade-invalida', 'rumo-invalido', 'altitude-invalida']);
    expect(p.speed).toBe(-3);
  });

  it('reentrega exata da última posição (retoma/recuperação) não duplica pontos; posições novas continuam a numeração', async () => {
    const s = await TrackSession.start('pe', 'Reentrega');
    const fx = walk([-8.72, 40.0], 4, 3, 0).map((f, k) => (k === 3 ? { ...f, alt: NaN } : f));
    for (const f of fx) await s.add(f);
    expect(await s.add(fx[3])).toEqual([]); // o navegador repete a mesma posição
    expect(await trackPoints(s.track.id)).toHaveLength(4);
    // aplicação fechada → recuperar → retomar
    const r = await TrackSession.recover((await unfinishedTracks()).find((t) => t.id === s.track.id)!);
    await r.resume();
    expect(await r.add(fx[3])).toEqual([]); // a última posição volta a ser entregue ao retomar
    const next = walk(geodesicDestination([fx[3].lon, fx[3].lat], 90, 3), 2, 3, 10_000);
    const out = await r.add(next[0]);
    expect(out.map((o) => o.seq)).toEqual([4]);
    await r.add(next[1]);
    const pts = await trackPoints(s.track.id);
    expect(pts).toHaveLength(6);
    expect(pts.find((x) => x.seq === 3)!.flags).toEqual(['altitude-invalida']); // aviso preservado na recuperação
    const m = (await r.finish())!;
    expect(m.breaks).toEqual([4]); // a pausa (fecho da aplicação) não conta
  });

  it('em pausa nada é gravado; ao retomar, a 1.ª posição abre uma parte nova (sem distância artificial)', async () => {
    const s = await TrackSession.start('carro', 'Pausa');
    const a = walk([-8.73, 40.0], 3, 20, 0);
    for (const f of a) await s.add(f);
    await s.pause();
    expect(await s.add(walk([-8.72, 40.0], 1, 20, 5000)[0])).toEqual([]);
    await s.resume();
    const b = walk(geodesicDestination([a[2].lon, a[2].lat], 90, 2000), 3, 20, 300_000);
    for (const f of b) await s.add(f);
    const m = (await s.finish())!;
    expect(quantities(m).main.value).toBeCloseTo(80, 0);
    expect(await trackPoints(s.track.id)).toHaveLength(6);
    expect(noFixPeriods(await trackPoints(s.track.id))).toHaveLength(0); // a pausa não é falta de sinal
  });
});
