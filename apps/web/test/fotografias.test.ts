/**
 * E7: fotografias georreferenciadas — EXIF, escolha da posição, original intacto, localização
 * posterior, exportação, migração Dexie v4 → v5 e envio da cópia reduzida para a base central
 * (PGlite com as migrações reais, incluindo a 0008). Imagens e dados FICTÍCIOS.
 */
import './browser-env';
import Dexie from 'dexie';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, asAdmin, asUser, createDb, createUser } from '../../../db/test/pg';
import { MeasureDb, measureDb } from '../src/features/measure/db';
import { createProject } from '../src/features/measure/projects';
import { readExif } from '../src/features/photos/exif';
import { photosZip } from '../src/features/photos/photoExport';
import { PHOTO_FIX_MAX_AGE_MS, choosePosition, fitWithin, photosCsv, photosGeoJSON, travelDirection } from '../src/features/photos/photoModel';
import { addPhoto, clearManualLocation, deletePhoto, photoBytes, restorePhoto, setManualLocation, sha256Hex, updatePhotoInfo, verifyOriginal, type Reducer } from '../src/features/photos/photoRepo';
import { unzipStore } from '../src/features/report/zip';
import { setUserName } from '../src/features/pk/identity';
import type { FileStore, OpResult, PullResult, Remote, RemoteProject, ServerOp } from '../src/features/sync/remote';
import { PHOTO_BUCKET, syncOnce } from '../src/features/sync/syncEngine';

// —— JPEG de teste com EXIF construído à mão ——
type Entry = { tag: number; type: 2 | 3 | 4 | 5; value: string | number[] };
function tiff(le: boolean, ifd0: Entry[], exif: Entry[], gps: Entry[]): Uint8Array {
  const buf = new Uint8Array(4096);
  const v = new DataView(buf.buffer);
  const u16 = (o: number, x: number) => v.setUint16(o, x, le);
  const u32 = (o: number, x: number) => v.setUint32(o, x, le);
  buf.set(le ? [0x49, 0x49] : [0x4d, 0x4d], 0);
  u16(2, 42);
  u32(4, 8);
  let heap = 2048;
  const write = (at: number, entries: Entry[]) => {
    u16(at, entries.length);
    entries.forEach((e, i) => {
      const o = at + 2 + i * 12;
      u16(o, e.tag);
      u16(o + 2, e.type);
      const bytes: number[] = [];
      if (e.type === 2) for (const ch of String(e.value) + '\0') bytes.push(ch.charCodeAt(0));
      const vals = e.value as number[];
      const count = e.type === 2 ? bytes.length : e.type === 5 ? vals.length / 2 : vals.length;
      u32(o + 4, count);
      const size = e.type === 2 ? bytes.length : e.type === 3 ? 2 * count : e.type === 4 ? 4 * count : 8 * count;
      const dst = size <= 4 ? o + 8 : heap;
      if (size > 4) {
        u32(o + 8, heap);
        heap += size + (size % 2);
      }
      if (e.type === 2) buf.set(bytes, dst);
      else if (e.type === 3) vals.forEach((x, k) => u16(dst + 2 * k, x));
      else vals.forEach((x, k) => u32(dst + 4 * k, x));
    });
    u32(at + 2 + entries.length * 12, 0);
  };
  const exifAt = 400;
  const gpsAt = 800;
  write(8, [...ifd0, ...(exif.length ? [{ tag: 0x8769, type: 4 as const, value: [exifAt] }] : []), ...(gps.length ? [{ tag: 0x8825, type: 4 as const, value: [gpsAt] }] : [])].sort((a, b) => a.tag - b.tag));
  if (exif.length) write(exifAt, exif);
  if (gps.length) write(gpsAt, gps);
  return buf.subarray(0, heap);
}
function jpeg(t: Uint8Array | null): Uint8Array {
  const parts: number[] = [0xff, 0xd8];
  if (t) {
    const len = t.length + 8;
    parts.push(0xff, 0xe1, len >> 8, len & 0xff, ...[...'Exif'].map((c) => c.charCodeAt(0)), 0, 0, ...t);
  }
  parts.push(0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9);
  return new Uint8Array(parts);
}
// 38°42'36" N, 9°8'24" W (Lisboa), precisão 4,5 m
const GPS_LISBOA: Entry[] = [
  { tag: 1, type: 2, value: 'N' },
  { tag: 2, type: 5, value: [38, 1, 42, 1, 36, 1] },
  { tag: 3, type: 2, value: 'W' },
  { tag: 4, type: 5, value: [9, 1, 8, 1, 24, 1] },
  { tag: 7, type: 5, value: [10, 1, 20, 1, 30, 1] },
  { tag: 0x1d, type: 2, value: '2027:03:01' },
  { tag: 0x1f, type: 5, value: [9, 2] },
];
const EXIF_HORA: Entry[] = [
  { tag: 0x9003, type: 2, value: '2027:03:01 11:20:30' },
  { tag: 0x9011, type: 2, value: '+01:00' },
  { tag: 0xa002, type: 4, value: [4000] },
  { tag: 0xa003, type: 4, value: [3000] },
];

describe('E7: EXIF', () => {
  for (const le of [true, false]) {
    it(`lê posição, precisão, hora e dimensões (${le ? 'Intel' : 'Motorola'})`, () => {
      const x = readExif(jpeg(tiff(le, [{ tag: 0x010f, type: 2, value: 'Marca' }, { tag: 0x0112, type: 3, value: [6] }], EXIF_HORA, GPS_LISBOA)));
      expect(x.lat).toBeCloseTo(38.71, 6);
      expect(x.lon).toBeCloseTo(-9.14, 6);
      expect(x).toMatchObject({ accuracy: 4.5, gpsAt: '2027-03-01T10:20:30.000Z', takenAt: '2027-03-01T11:20:30+01:00', width: 4000, height: 3000, orientation: 6, make: 'Marca' });
    });
  }
  it('sem EXIF, EXIF partido ou não JPEG: nada inventado', () => {
    expect(readExif(jpeg(null))).toEqual({});
    expect(readExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toEqual({});
    const broken = jpeg(tiff(true, [], EXIF_HORA, GPS_LISBOA)).slice(0, 60);
    expect(() => readExif(broken)).not.toThrow();
    expect(readExif(broken).lat).toBeUndefined();
    // GPS a zeros (aparelhos sem posição gravam 0,0)
    const zero = readExif(jpeg(tiff(true, [], [], [{ tag: 2, type: 5, value: [0, 1, 0, 1, 0, 1] }, { tag: 4, type: 5, value: [0, 1, 0, 1, 0, 1] }])));
    expect(zero.lat).toBeUndefined();
  });
});

describe('E7: regras', () => {
  const now = Date.parse('2027-03-01T10:00:00Z');
  const fix = { lonLat: [-8.4, 40.2] as [number, number], accuracy: 6, heading: 90, timestamp: now - 5000, receivedAt: now - 5000 };
  it('posição: GPS recente; GPS antigo nunca; EXIF nas importadas; senão sem localização', () => {
    expect(choosePosition('camara', fix, {}, now)).toMatchObject({ lon: -8.4, lat: 40.2, accuracy: 6, source: 'gps' });
    const old = { ...fix, timestamp: now - PHOTO_FIX_MAX_AGE_MS - 1, receivedAt: now - PHOTO_FIX_MAX_AGE_MS - 1 };
    expect(choosePosition('camara', old, {}, now)).toBeNull();
    expect(choosePosition('importada', fix, { lat: 38.7, lon: -9.1 }, now)).toMatchObject({ source: 'exif', accuracy: null });
    expect(choosePosition('importada', fix, {}, now)).toBeNull(); // importada: o GPS atual não diz onde foi tirada
    expect(choosePosition('camara', old, { lat: 38.7, lon: -9.1, accuracy: 3 }, now)).toMatchObject({ source: 'exif', accuracy: 3 });
  });
  it('sentido da marcha e dimensões da cópia reduzida', () => {
    expect(travelDirection(10, 350)).toBe('crescente');
    expect(travelDirection(180, 0)).toBe('decrescente');
    expect(travelDirection(90, 0)).toBeNull();
    expect(travelDirection(null, 0)).toBeNull();
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(3000, 4000, 1000)).toEqual({ width: 750, height: 1000 });
  });
});

const reduce: Reducer = async (bytes) => ({ bytes: bytes.slice(0, 8), width: 160, height: 120, srcWidth: 4000, srcHeight: 3000 });
const findPlace = () => ({ road: 'EN1', pk: 190250, increasingBearing: 0, quality: 'interpolado' });

describe('E7: fotografias na base local', () => {
  let project = '';
  beforeAll(async () => {
    setUserName('Técnico E7 (teste)');
    await measureDb.open();
    project = (await createProject('Fotografias E7 (teste)')).id;
  });

  it('guarda o original exatamente como recebido, com SHA-256, posição GPS e estrada/PK estimados', async () => {
    const bytes = jpeg(tiff(true, [], EXIF_HORA, GPS_LISBOA));
    const now = Date.now();
    const p = await addPhoto({ projectId: project, bytes, mime: 'image/jpeg', fileName: 'IMG_1.jpg', source: 'camara', fix: { lonLat: [-8.4, 40.2], accuracy: 7, heading: 5, timestamp: now, receivedAt: now }, findPlace, reduce, now });
    expect(p.position).toMatchObject({ source: 'gps', accuracy: 7 }); // tirada aqui: o GPS do momento, não o EXIF
    expect(p.place).toEqual({ road: 'EN1', pk: 190250, quality: 'interpolado', sentido: 'crescente' });
    expect(p).toMatchObject({ width: 4000, height: 3000, sha256: await sha256Hex(bytes) });
    expect((await photoBytes(p.id))!.bytes).toEqual(bytes);
    expect((await photoBytes(p.id, 'reduzida'))!.width).toBe(160);
    expect(await verifyOriginal(p.id)).toBe(true);
  });

  it('importada: hora e posição do EXIF; sem cópia reduzida o original fica na mesma', async () => {
    const p = await addPhoto({ projectId: project, bytes: jpeg(tiff(false, [], EXIF_HORA, GPS_LISBOA)), mime: 'image/jpeg', fileName: 'antiga.jpg', source: 'importada', reduce: async () => { throw new Error('HEIC'); } });
    expect(p.takenAt).toBe('2027-03-01T10:20:30.000Z');
    expect(p.position).toMatchObject({ source: 'exif', accuracy: 4.5 });
    expect(await photoBytes(p.id, 'reduzida')).toBeUndefined();
    expect(await photoBytes(p.id, 'original')).toBeDefined();
  });

  it('sem localização → localização posterior no mapa; a posição GPS nunca é substituída', async () => {
    const p = await addPhoto({ projectId: project, bytes: jpeg(null), mime: 'image/jpeg', fileName: 'sem.jpg', source: 'camara', fix: null, reduce });
    expect(p.position).toBeNull();
    const m = await setManualLocation(p.id, [-8.5, 40.1], findPlace);
    expect(m.position).toMatchObject({ source: 'manual', accuracy: null });
    expect(m.place?.sentido).toBeNull(); // sem rumo GPS não se decide o sentido
    expect((await clearManualLocation(p.id)).position).toBeNull();
    const g = await addPhoto({ projectId: project, bytes: jpeg(null), mime: 'image/jpeg', fileName: 'gps.jpg', source: 'camara', fix: { lonLat: [-8, 40], accuracy: 5, heading: null, timestamp: Date.now() }, reduce });
    await expect(setManualLocation(g.id, [-8.5, 40.1])).rejects.toThrow(/não é substituída/);
  });

  it('ligações, nota, eliminar e repor (o original nunca é apagado)', async () => {
    const p = await addPhoto({ projectId: project, bytes: jpeg(null), mime: 'image/jpeg', fileName: 'x.jpg', source: 'camara', reduce });
    expect(await updatePhotoInfo(p.id, { measurementId: 'm1', trackId: 't1', refId: 'r1', note: 'Sinal danificado' })).toMatchObject({ measurementId: 'm1', trackId: 't1', refId: 'r1', note: 'Sinal danificado' });
    expect((await deletePhoto(p.id)).deletedAt).toBeTruthy();
    expect(await photoBytes(p.id)).toBeDefined();
    expect((await restorePhoto(p.id)).deletedAt).toBeNull();
  });

  it('recusa o que não é imagem e projetos só de leitura', async () => {
    await expect(addPhoto({ projectId: project, bytes: new Uint8Array([1]), mime: 'application/pdf', fileName: 'a.pdf', source: 'importada' })).rejects.toThrow(/não é uma imagem/);
    const ro = await createProject('Só leitura E7 (teste)');
    await measureDb.projects.update(ro.id, { remoteId: ro.id, role: 'leitor' });
    await expect(addPhoto({ projectId: ro.id, bytes: jpeg(null), mime: 'image/jpeg', fileName: 'r.jpg', source: 'camara' })).rejects.toThrow(/só de leitura/);
  });

  it('exportação: ZIP com os originais intactos, CSV (também sem localização) e GeoJSON (só com posição)', async () => {
    const list = (await measureDb.photos.where('projectId').equals(project).toArray()).filter((p) => !p.deletedAt);
    const { zip, missing } = await photosZip(list);
    expect(missing).toEqual([]);
    const files = unzipStore(zip);
    const photos = [...files.keys()].filter((k) => k.startsWith('fotografias/'));
    expect(photos).toHaveLength(list.length);
    for (const p of list) {
      const orig = (await photoBytes(p.id))!.bytes;
      expect([...files.values()].some((d) => d.length === orig.length && d.every((b, i) => b === orig[i]))).toBe(true);
    }
    const csv = new TextDecoder().decode(files.get('fotografias.csv')!);
    expect(csv.trim().split('\r\n')).toHaveLength(list.length + 1);
    expect(csv).toContain('sem localização');
    expect(photosGeoJSON(list).features.length).toBe(list.filter((p) => p.position).length);
    expect(photosCsv([], () => '')).toMatch(/^﻿ficheiro;/);
  });
});

describe('E7: migração Dexie v4 → v5', () => {
  it('só acrescenta as tabelas das fotografias; os dados existentes ficam intactos', async () => {
    const name = 'rm-migracao-v5';
    const v4 = new MeasureDb(name);
    await v4.open();
    await v4.close();
    // simula uma base criada antes da E7: reabre na versão 4 com os dados antigos
    await Dexie.delete(name);
    const old = new Dexie(name);
    old.version(4).stores({
      measurements: 'id, kind, origin, road, updatedAt, projectId, trackId',
      history: 'id, measurementId, at',
      outbox: '++seq, &opId, entityId',
      projects: 'id',
      backups: 'id, at',
      tracks: 'id, status, updatedAt',
      trackPoints: '++id, trackId, [trackId+seq]',
      trackEdits: 'id, trackId, [trackId+seq], at',
    });
    await old.open();
    const m = { id: 'm1', name: 'Antiga', kind: 'linha', origin: 'desenho', rev: 2, projectId: 'local', updatedAt: '2026-01-01' };
    await old.table('measurements').add(m);
    old.close();
    const v5 = new MeasureDb(name);
    await v5.open();
    expect(v5.verno).toBe(6); // + v6 (E9: tabelas novas)
    expect(await v5.measurements.get('m1')).toEqual(m);
    expect(await v5.photos.count()).toBe(0);
    expect(await v5.backups.count()).toBe(0);
    v5.close();
  });
});

describe('E7: cópia reduzida na base central (migração 0008)', () => {
  const A = '00000000-0000-4000-8000-0000000000f7';
  let db: PGlite;
  const blobs = new Map<string, Uint8Array>();
  const files: FileStore = {
    async put(bucket, path, bytes) {
      await asUser(db, A);
      const b = await db.query(`select 1 from storage.buckets where id = $1`, [bucket]);
      if (!b.rows.length) throw new Error('Bucket not found');
      await db.query(`insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3) on conflict (bucket_id, name) do update set updated_at = now()`, [bucket, path, A]);
      blobs.set(`${bucket}/${path}`, bytes);
    },
    async get(bucket, path) {
      return blobs.get(`${bucket}/${path}`)!;
    },
  };
  const remote: Remote = {
    files,
    async push(ops: ServerOp[]) {
      await asUser(db, A);
      return (await db.query<{ r: OpResult[] }>('select rm.sync_push($1::jsonb) r', [JSON.stringify(ops)])).rows[0].r;
    },
    async pull(since: string, project: string | null = null) {
      await asUser(db, A);
      return (await db.query<{ r: PullResult }>('select rm.sync_pull($1, $2) r', [since, project])).rows[0].r;
    },
    async myProjects() {
      await asUser(db, A);
      return (await db.query<{ r: RemoteProject[] }>('select rm.my_projects() r')).rows[0].r;
    },
  };
  let photoId = '';
  let noReduced = '';

  beforeAll(async () => {
    db = await createDb('0007'); // base central ainda sem a 0008
    await createUser(db, A, 'Técnico E7 (teste)');
    await Dexie.delete('roadmeasure-measure');
    await measureDb.open();
    const p = await createProject('Fotos na nuvem (teste)');
    photoId = (await addPhoto({ projectId: p.id, bytes: jpeg(null), mime: 'image/jpeg', fileName: 'n.jpg', source: 'camara', reduce })).id;
    noReduced = (await addPhoto({ projectId: p.id, bytes: jpeg(null), mime: 'image/jpeg', fileName: 'heic.jpg', source: 'camara' })).id;
  }, 120000);

  it('sem a 0008: falha clara, a fotografia fica no aparelho e o resto sincroniza', async () => {
    const r = await syncOnce(remote, A);
    expect(r).toMatchObject({ photosUploaded: 0, photosFailed: 1 });
    expect(r.photoError).toMatch(/migração 0008/);
    expect(await measureDb.photos.get(photoId)).toMatchObject({ uploadedAt: null });
    expect(await photoBytes(photoId)).toBeDefined();
  });

  it('com a 0008: envia só a cópia reduzida e os dados (nunca o original); repetível', async () => {
    await applyMigration(db, '0008_fotografias.sql');
    await applyMigration(db, '0008_fotografias.sql');
    const r = await syncOnce(remote, A);
    expect(r).toMatchObject({ photosUploaded: 1, photosFailed: 0 });
    const ph = (await measureDb.photos.get(photoId))!;
    expect(ph.uploadedAt).toBeTruthy();
    const jpg = blobs.get(`${PHOTO_BUCKET}/${ph.remotePath}`)!;
    expect(jpg).toEqual((await photoBytes(photoId, 'reduzida'))!.bytes);
    const meta = JSON.parse(new TextDecoder().decode(blobs.get(`${PHOTO_BUCKET}/${ph.remotePath!.replace('.jpg', '.json')}`)!));
    expect(meta).toMatchObject({ id: photoId, sha256: ph.sha256, reduzida: { width: 160 } });
    expect(meta.bytes).toBeUndefined();
    expect(await measureDb.photos.get(noReduced)).toMatchObject({ uploadedAt: null }); // sem cópia reduzida: só no aparelho
    expect((await syncOnce(remote, A)).photosUploaded).toBe(0); // nada mudou
  });

  it('alterar os dados reenvia só o ficheiro dos dados', async () => {
    const before = blobs.size;
    await updatePhotoInfo(photoId, { note: 'Nova nota' });
    expect((await syncOnce(remote, A)).photosUploaded).toBe(1);
    expect(blobs.size).toBe(before);
    const ph = (await measureDb.photos.get(photoId))!;
    expect(JSON.parse(new TextDecoder().decode(blobs.get(`${PHOTO_BUCKET}/${ph.remotePath!.replace('.jpg', '.json')}`)!)).note).toBe('Nova nota');
  });

  it('o contentor é privado, limitado a 3 MB e a JPEG/JSON', async () => {
    await asAdmin(db);
    const r = await db.query<{ public: boolean; file_size_limit: string; allowed_mime_types: string[] }>(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'fotografias'`);
    expect(r.rows[0]).toMatchObject({ public: false, allowed_mime_types: ['image/jpeg', 'application/json'] });
    expect(Number(r.rows[0].file_size_limit)).toBe(3 * 1024 * 1024);
    await asUser(db, A);
    await expect(db.query(`insert into storage.objects (bucket_id, name, owner) values ('fotografias', $1, $2)`, [`${crypto.randomUUID()}/x.jpg`, A])).rejects.toThrow(/row-level security/);
  });
});
