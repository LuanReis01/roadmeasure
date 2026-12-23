/**
 * E4: rastreabilidade do percurso — histórico das edições (antes/depois), repor a posição recebida,
 * camadas recebida/filtrada/final separadas, cópia de segurança e ficheiro sincronizado com o
 * histórico, e migração Dexie v2 → v3 sem tocar nos dados existentes.
 */
import './browser-env';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { geodesicDestination, type LonLat, type RawFix } from '@roadmeasure/geo';
import { MeasureDb, measureDb } from '../src/features/measure/db';
import { exportBackup, importBackup } from '../src/features/measure/measureRepo';
import { decodeRaw, encodeRaw } from '../src/features/track/rawFile';
import {
  TrackSession,
  finishTrack,
  insertPoint,
  movePoint,
  refilter,
  resetPoint,
  restorePoint,
  setIncludeGaps,
  togglePoint,
  trackEdits,
  trackPoints,
} from '../src/features/track/trackDb';
import { trackLayers } from '../src/features/track/trackExport';

function walk(from: LonLat, n: number, step: number, t0: number): RawFix[] {
  const out: RawFix[] = [];
  let p = from;
  for (let i = 0; i < n; i++) {
    out.push({ t: t0 + i * 1000, lon: p[0], lat: p[1], acc: 4, speed: 1.4, heading: null, alt: null, rx: t0 + i * 1000 + 200 });
    p = geodesicDestination(p, 90, step);
  }
  return out;
}

async function recorded(name: string, from: LonLat) {
  const s = await TrackSession.start('pe', name);
  for (const f of walk(from, 8, 3, 0)) await s.add(f);
  await s.finish();
  return s.track.id;
}

describe('E4: histórico das edições', () => {
  it('cada edição fica registada com o estado antes e depois; repor devolve exatamente a posição recebida', async () => {
    const id = await recorded('Histórico', [-8.8, 40.0]);
    const p3 = (await trackPoints(id)).find((p) => p.seq === 3)!;
    const recv: LonLat = [p3.lon, p3.lat];

    await togglePoint(id, 2); // excluir
    await togglePoint(id, 2); // incluir (decisão manual: volta a ser usado)
    await resetPoint(id, 2); // seguir o filtro
    await movePoint(id, 3, geodesicDestination(recv, 0, 5));
    await movePoint(id, 3, geodesicDestination(recv, 0, 8)); // segundo movimento: a original mantém-se
    await insertPoint(id, 5, geodesicDestination(recv, 90, 7));
    await restorePoint(id, 3);

    const e = await trackEdits(id);
    expect(e.map((x) => `${x.action}:${x.seq}`)).toEqual(['excluido:2', 'incluido:2', 'seguir-filtro:2', 'movido:3', 'movido:3', 'acrescentado:5.5', 'reposto:3']);
    expect(e[0].before).toMatchObject({ excluded: null, status: 'ok' });
    expect(e[0].after).toMatchObject({ excluded: true });
    expect(e[3].before).toMatchObject({ lon: recv[0], lat: recv[1], manual: null, orig: null });
    expect(e[3].after!.orig).toEqual(recv);
    expect(e[4].after!.orig).toEqual(recv);
    expect(e[5].before).toBeNull();
    expect(e[5].after).toMatchObject({ manual: 'adicionado' });
    expect(e.every((x) => x.at && x.deviceId)).toBe(true);

    const back = (await trackPoints(id)).find((p) => p.seq === 3)!;
    expect([back.lon, back.lat]).toEqual(recv); // exatamente, não aproximado
    expect(back).toMatchObject({ manual: null, orig: null, excluded: null });
    expect(e[6].before).toMatchObject({ manual: 'movido', orig: recv });
  });

  it('ações sem efeito não são registadas (repor um ponto não movido, seguir o filtro sem decisão manual)', async () => {
    const id = await recorded('Sem efeito', [-8.81, 40.0]);
    await restorePoint(id, 1);
    await resetPoint(id, 1);
    expect(await trackEdits(id)).toEqual([]);
  });

  it('reaplicar filtros e contabilizar lacunas ficam no histórico; o recálculo lista as decisões alteradas', async () => {
    const id = await recorded('Refiltrar', [-8.82, 40.0]);
    // forçar uma decisão diferente da do filtro, como se viesse de uma versão antiga
    await measureDb.trackPoints.where('[trackId+seq]').equals([id, 4]).modify({ status: 'rejeitado', reason: 'proximo' });
    await refilter(id);
    await refilter(id);
    await setIncludeGaps(id, true);
    const e = await trackEdits(id);
    expect(e.map((x) => x.action)).toEqual(['refiltrado', 'refiltrado', 'lacunas']);
    expect(e[0].changed).toEqual([{ seq: 4, from: 'rejeitado:proximo', to: 'ok' }]);
    expect(e[1].changed).toEqual([]);
    expect(e[2].note).toMatch(/linha reta/);
  });
});

describe('E4: camadas separadas', () => {
  it('recebidas na posição original; filtrada sem edições; final = medição', async () => {
    const id = await recorded('Camadas', [-8.83, 40.0]);
    const p2 = (await trackPoints(id)).find((p) => p.seq === 2)!;
    await movePoint(id, 2, geodesicDestination([p2.lon, p2.lat], 0, 10));
    await togglePoint(id, 6);
    const m = (await finishTrack(id))!;
    const t = (await measureDb.tracks.get(id))!;
    const fc = trackLayers(t, await trackPoints(id), await trackEdits(id));
    const by = (l: string) => fc.features.filter((f) => f.properties.camada === l);
    expect(by('recebidas')).toHaveLength(8);
    expect(by('recebidas')[2].geometry.coordinates).toEqual([p2.lon, p2.lat]);
    expect(by('recebidas')[2].properties.movido).toBe(true);
    expect(by('recebidas')[6].properties.decisao_manual).toBe('excluido');
    const filtrada = by('filtrada')[0];
    const final = by('final')[0];
    expect(filtrada.properties.vertices).toBe(8);
    expect(filtrada.properties.comprimento_m as number).toBeCloseTo(21, 0);
    expect(final.properties.vertices).toBe(7);
    expect((final.geometry.coordinates as LonLat[][]).flat()).toEqual(m.coords);
    expect(by('editados')).toHaveLength(1);
    expect(by('editados')[0].properties.posicao_recebida).toEqual([p2.lon, p2.lat]);
    expect(fc.properties.confianca.nivel).toBe('media'); // houve decisões manuais
    expect(fc.properties.historico.map((h) => h.acao)).toEqual(['movido', 'excluido']);
  });
});

describe('E4: o histórico acompanha as cópias', () => {
  it('cópia de segurança: exporta e repõe o histórico sem duplicar', async () => {
    const id = await recorded('Cópia', [-8.84, 40.0]);
    await togglePoint(id, 3);
    const b = await exportBackup();
    expect(b.trackEdits!.some((e) => e.trackId === id && e.action === 'excluido')).toBe(true);
    const before = await measureDb.trackEdits.count();
    await importBackup(b);
    expect(await measureDb.trackEdits.count()).toBe(before);
    // uma cópia antiga (sem trackEdits) continua a ser aceite
    const { trackEdits: _x, ...old } = b;
    await expect(importBackup(old)).resolves.toBeTruthy();
  });

  it('ficheiro sincronizado: leva o histórico; ficheiros antigos (sem histórico) continuam a abrir', async () => {
    const id = await recorded('Ficheiro', [-8.85, 40.0]);
    await togglePoint(id, 1);
    const t = (await measureDb.tracks.get(id))!;
    const f = await decodeRaw(await encodeRaw(t, await trackPoints(id), await trackEdits(id)));
    expect(f.version).toBe(1);
    expect(f.edits!.map((e) => e.action)).toEqual(['excluido']);
    const old = await decodeRaw(await encodeRaw(t, await trackPoints(id)));
    expect(old.edits).toEqual([]);
  });
});

describe('E4: migração Dexie v2 → v3 (e v4)', () => {
  it('acrescenta só a tabela do histórico; medições, percursos e pontos ficam intactos', async () => {
    const name = 'rm-migracao-v3';
    const v2 = new Dexie(name);
    v2.version(1).stores({ measurements: 'id, kind, origin, road, updatedAt' });
    v2.version(2).stores({
      measurements: 'id, kind, origin, road, updatedAt, projectId, trackId',
      history: 'id, measurementId, at',
      outbox: '++seq, &opId, entityId',
      projects: 'id',
      backups: 'id, at',
      tracks: 'id, status, updatedAt',
      trackPoints: '++id, trackId, [trackId+seq]',
    });
    await v2.open();
    const m = { id: 'm1', name: 'Antiga', kind: 'linha', coords: [[-8, 40], [-8.001, 40]], origin: 'desenho', rev: 3, projectId: 'local', updatedAt: '2026-01-01' };
    await v2.table('measurements').add(m);
    await v2.table('tracks').add({ id: 't1', status: 'terminado', updatedAt: '2026-01-01', name: 'P' });
    await v2.table('trackPoints').add({ trackId: 't1', seq: 0, lon: -8, lat: 40 });
    v2.close();

    const v3 = new MeasureDb(name);
    await v3.open();
    expect(v3.verno).toBe(8); // v3 (E4), v4 (E5: sem medições pela estrada, nada muda), v5 (E7) e v6 (E9): tabelas novas
    expect(await v3.measurements.get('m1')).toEqual(m);
    expect(await v3.tracks.get('t1')).toMatchObject({ name: 'P' });
    expect(await v3.trackPoints.count()).toBe(1);
    expect(await v3.trackEdits.count()).toBe(0);
    expect(await v3.backups.count()).toBe(0); // nada foi alterado: não há cópia a fazer
    v3.close();
  });
});

describe('E4: ordem do histórico', () => {
  it('edições no mesmo milissegundo ficam com horas estritamente crescentes (ordem estável)', async () => {
    const { editTime } = await import('../src/features/track/trackDb');
    const a = editTime(Date.parse('2030-01-01T00:00:00Z'));
    const b = editTime(Date.parse('2030-01-01T00:00:00Z'));
    const c = editTime(Date.parse('2029-12-31T00:00:00Z')); // relógio atrasado: continua a crescer
    expect(a < b && b < c).toBe(true);
  });
});
