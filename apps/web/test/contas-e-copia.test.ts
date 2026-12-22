/**
 * v0.46.0: dados separados por conta, sessão em duas janelas, limite de tempo dos pedidos e cópia de
 * segurança completa. A base central é simulada (respostas HTTP). Dados FICTÍCIOS.
 */
import './browser-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { request, TIMEOUT } from '../src/features/sync/http';

const A = '00000000-0000-4000-8000-00000000c0a1';
const B = '00000000-0000-4000-8000-00000000c0b1';
const PIC = new Uint8Array([255, 216, 255, 1, 2, 3]);

/** Abre a aplicação de novo (como recarregar a página): os módulos voltam a escolher a base da conta. */
async function openApp() {
  vi.resetModules();
  const [account, db, repo, projects, backup, file, accounts, pk, refs, elements, photos, docs] = await Promise.all([
    import('../src/store/account'), import('../src/features/measure/db'), import('../src/features/measure/measureRepo'), import('../src/features/measure/projects'),
    import('../src/features/backup/backup'), import('../src/features/backup/backupFile'), import('../src/features/sync/accounts'), import('../src/features/pk/db'),
    import('../src/features/pk/refsDb'), import('../src/features/elements/elementRepo'), import('../src/features/photos/photoRepo'), import('../src/features/producao/docRepo'),
  ]);
  const { measureDb } = db;
  await measureDb.open();
  if (!(await measureDb.projects.get(db.LOCAL_PROJECT_ID))) await measureDb.projects.put({ id: db.LOCAL_PROJECT_ID, name: 'Projeto local', createdAt: '2026-12-22T10:00:00Z' });
  const line = (name: string, projectId = db.LOCAL_PROJECT_ID) =>
    repo.createMeasurement({ name, projectId, kind: 'linha', origin: 'desenho', coords: [[-8.2, 39.48], [-8.199, 39.481]], width: null, multiplier: 1, notes: '', road: null, pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null } as never);
  const names = async () => (await measureDb.measurements.toArray()).map((m) => m.name).sort();
  const wipe = async () => {
    for (const d of [measureDb, pk.pkDb]) await d.transaction('rw', d.tables, () => Promise.all(d.tables.map((t) => t.clear())));
    await measureDb.projects.put({ id: db.LOCAL_PROJECT_ID, name: 'Projeto local', createdAt: '2026-12-22T10:00:00Z' });
  };
  const close = () => { measureDb.close(); pk.pkDb.close(); };
  return { ...account, ...accounts, ...backup, ...file, LOCAL: db.LOCAL_PROJECT_ID, measureDb, pkDb: pk.pkDb, repo, projects, pk, refs, elements, photos, docs, line, names, wipe, close };
}
type App = Awaited<ReturnType<typeof openApp>>;
let app: App;
const session = (id: string, o: object = {}) => ({ accessToken: 't0', refreshToken: 'r0', expiresAt: Date.now() / 1000 + 3600, user: { id, email: 'x@teste.invalid' }, ...o });

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem('roadmeasure.userName', 'Ana');
  for (const d of await indexedDB.databases()) await new Promise((ok) => { indexedDB.deleteDatabase(d.name!).onsuccess = ok; });
});
afterEach(() => {
  app?.close();
  vi.unstubAllGlobals();
});

describe('cada conta com os seus dados', () => {
  /** Entrar numa conta, como em syncStore.signIn; devolve se a página recarrega. */
  const signIn = async (uid: string, belongs: boolean | null) => {
    const plan = await app.planAccount(uid, async () => belongs);
    plan.commit();
    if (plan.reload) {
      app.close();
      app = await openApp();
    }
    return plan.reload;
  };

  it('os dados que já existiam ficam com a conta que tinha a sessão aberta; a outra não os vê', async () => {
    localStorage.setItem('roadmeasure.session', JSON.stringify(session(A)));
    app = await openApp();
    await app.line('Da Ana');
    expect(app.hasOwnBase).toBe(false);

    expect(await signIn(B, null)).toBe(true);
    expect(app.hasOwnBase).toBe(true);
    expect(app.isAccountOpen(B)).toBe(true);
    expect(app.isAccountOpen(A)).toBe(false);
    expect(await app.names()).toEqual([]);
    await app.line('Do Bruno');
    app.projects.setActiveProjectId('projeto-do-bruno');

    expect(await signIn(A, null)).toBe(true);
    expect(await app.names()).toEqual(['Da Ana']);
    expect(app.projects.activeProjectId()).not.toBe('projeto-do-bruno');
    expect(await signIn(B, null)).toBe(true);
    expect(await app.names()).toEqual(['Do Bruno']);
  });

  it('medidas feitas antes de haver conta são da primeira que entrar, sem recarregar', async () => {
    app = await openApp();
    await app.line('Sem conta');
    expect(await signIn(A, null)).toBe(false);
    expect(await app.names()).toEqual(['Sem conta']);
    expect(await signIn(A, null)).toBe(false);
  });

  it('se os dados antigos são de outra conta, quem entra começa limpo e a dona recupera-os quando entrar', async () => {
    app = await openApp();
    await app.line('Da Ana');
    expect(await signIn(B, false)).toBe(true);
    expect(await app.names()).toEqual([]);
    expect(await signIn(A, true)).toBe(true);
    expect(await app.names()).toEqual(['Da Ana']);
    expect(app.hasOwnBase).toBe(false);
  });

  it('o que uma conta não tinha chegado a enviar, preso nos dados da outra, volta para ela uma vez', async () => {
    localStorage.setItem('roadmeasure.session', JSON.stringify(session(A)));
    app = await openApp();
    // versão antiga: o Bruno mediu aqui e depois a Ana voltou a entrar
    await app.measureDb.projects.put({ id: 'obra-b', name: 'Obra do Bruno', createdAt: '2026-12-01T10:00:00Z', remoteId: 'obra-b', remoteRev: 1, role: 'dono' });
    const m = await app.line('Por enviar', 'obra-b');
    await app.measureDb.projects.update('obra-b', { revoked: true });
    await app.line('Da Ana');
    await signIn(B, null);
    await app.measureDb.projects.put({ id: 'obra-b', name: 'Obra do Bruno', createdAt: '2026-12-01T10:00:00Z', remoteId: 'obra-b', remoteRev: 1, role: 'dono' });
    expect(await app.rescueUnsent()).toBe(true);
    expect(await app.names()).toEqual(['Por enviar']);
    expect((await app.measureDb.outbox.toArray()).map((o) => o.entityId)).toEqual([m.id]);
    expect(await app.rescueUnsent()).toBe(false);
  });
});

describe('sessão com a aplicação aberta em dois sítios', () => {
  /** Servidor em que cada código de renovação só serve uma vez. */
  function server() {
    let n = 0;
    const used = new Set<string>();
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).Authorization;
      if (!String(url).includes('grant_type=refresh_token')) {
        seen.push(auth);
        return new Response('[]');
      }
      const { refresh_token: t } = JSON.parse(init.body as string) as { refresh_token: string };
      await new Promise((r) => setTimeout(r, 5));
      if (used.has(t)) return new Response(JSON.stringify({ error_code: 'refresh_token_already_used' }), { status: 400 });
      used.add(t);
      n++;
      return new Response(JSON.stringify({ access_token: `t${n}`, refresh_token: `r${n}`, expires_in: 3600, user: { id: A, email: 'x@teste.invalid' } }));
    });
    return { renewals: () => n, seen };
  }
  const windows = async (n: number) => {
    const { SupabaseRemote } = await import('../src/features/sync/remote');
    return Array.from({ length: n }, () => new SupabaseRemote({ url: 'https://central.invalid', anonKey: 'k' } as never));
  };

  it('as duas renovam ao mesmo tempo: nenhuma perde a sessão', async () => {
    localStorage.setItem('roadmeasure.session', JSON.stringify(session(A, { expiresAt: 0 })));
    server();
    const [w1, w2] = await windows(2);
    await Promise.all([w1.myProjects(), w2.myProjects()]);
    expect(w1.user?.id).toBe(A);
    expect(w2.user?.id).toBe(A);
    expect(JSON.parse(localStorage.getItem('roadmeasure.session')!)).toMatchObject({ refreshToken: 'r1' });
  });

  it('se outra janela já renovou, usa-se a sessão dela sem gastar outro código', async () => {
    localStorage.setItem('roadmeasure.session', JSON.stringify(session(A, { expiresAt: 0 })));
    const s = server();
    const [w1, w2] = await windows(2);
    await w1.myProjects();
    await w2.myProjects();
    expect(s.renewals()).toBe(1);
    expect(s.seen).toEqual(['Bearer t1', 'Bearer t1']);
  });

  it('uma falha do servidor ao renovar não termina a sessão; um código recusado termina', async () => {
    const old = JSON.stringify(session(A, { expiresAt: 0 }));
    localStorage.setItem('roadmeasure.session', old);
    const [w] = await windows(1);
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
    await expect(w.myProjects()).rejects.toThrow(/503/);
    expect(localStorage.getItem('roadmeasure.session')).toBe(old);
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 400 }));
    await expect(w.myProjects()).rejects.toThrow(/Entre de novo/);
    expect(localStorage.getItem('roadmeasure.session')).toBeNull();
  });
});

describe('limite de tempo dos pedidos', () => {
  /** Resposta em pedaços, um a cada `gap` ms; `silent`: nunca responde. */
  const net = (o: { gap?: number; pieces?: number; silent?: boolean }) =>
    vi.stubGlobal('fetch', (_u: string, init: RequestInit) =>
      new Promise<Response>((ok, no) => {
        const stop = () => no(new DOMException('abortado', 'AbortError'));
        init.signal!.addEventListener('abort', stop);
        if (o.silent) return;
        let left = o.pieces!;
        ok(new Response(new ReadableStream({
          async pull(c) {
            await new Promise((r) => setTimeout(r, o.gap));
            if (left-- > 0) c.enqueue(new TextEncoder().encode('x'));
            else c.close();
          },
        })));
      }));

  it('sem resposta desiste e diz porquê', async () => {
    net({ silent: true });
    await expect(request('https://central.invalid', {}, 40)).rejects.toMatchObject({ code: TIMEOUT, message: expect.stringMatching(/não respondeu a tempo/) });
  });

  it('uma rede lenta que continua a receber não é cortada', async () => {
    net({ gap: 30, pieces: 8 }); // 240 ms no total, com limite de 120 ms sem nada
    const r = await request('https://central.invalid', {}, 120);
    expect(r).toMatchObject({ ok: true, status: 200 });
    expect(r.bytes).toHaveLength(8);
  });
});

describe('cópia de segurança completa', () => {
  const sign = { category: 'Sinalização vertical', type: 'Sinal de perigo', geomKind: 'ponto' as const, coords: [[-8.4, 40.2]] as [number, number][], road: 'EN1', sentido: null, pk: 1000, pkEnd: null, pkSource: 'manual' as const, state: 'bom' as const, notes: '', origin: 'mapa' as const, accuracy: null };
  async function fill() {
    const p = await app.projects.createProject('Obra A');
    const m = await app.line('L1', p.id);
    await app.line('Avulsa');
    const e = await app.elements.createElement(p.id, sign as never);
    const ph = await app.photos.addPhoto({ projectId: p.id, bytes: PIC, mime: 'image/jpeg', fileName: 'a.jpg', source: 'camara', reduce: async () => ({ bytes: new Uint8Array([9]), width: 1, height: 1 }) as never });
    const doc = await app.docs.createDoc(p.id, 'folha');
    const ref = await app.refs.createReference({ road: 'EN1', pk: 1000, lon: -8.4, lat: 40.2, accuracy: 4, coordSource: 'gps', markerType: 'marco-quilometrico', user: 'Ana', direction: 'ambos', notes: '', photo: null } as never).catch((err: Error) => err);
    const d = { id: crypto.randomUUID(), name: 'Concessão', classification: 'nao-oficial', entity: 'E', reference: '', notes: '', fileName: 'a.geojson', importedAt: '2026-12-18T10:00:00Z', markerCount: 1, axisCount: 0, enabled: true, preferred: true, license: 'Reservada', fileHash: 'h1' };
    await app.pk.saveDataset(d as never, [{ road: 'A9', pk: 10000, lon: -8.5, lat: 40 }], [], new File(['original'], 'a.geojson'));
    return { p, m, e, ph, doc, ref, d };
  }

  it('num aparelho novo volta tudo: projetos, medições, elementos, fotografias, folhas e PK', async () => {
    app = await openApp();
    const { p, m, e, ph, doc, ref, d } = await fill();
    expect(ref).not.toBeInstanceOf(Error);
    const file = await app.createBackupFile({ photos: true });
    expect(file.fileName).toMatch(/^roadmeasure-copia-\d{4}-\d\d-\d\d\.zip$/);
    await app.wipe();
    const r = await app.restoreBackupFile(file.blob);
    expect(r).toMatchObject({ added: 2, projectsAdded: 1, elementsAdded: 1, photosAdded: 1, docsAdded: 1, photosWithoutImage: 0, refsAdded: 1, datasetsAdded: 1 });
    expect(await app.measureDb.projects.get(p.id)).toMatchObject({ name: 'Obra A' });
    expect(await app.measureDb.measurements.get(m.id)).toMatchObject({ name: 'L1', projectId: p.id });
    expect(await app.measureDb.elements.get(e.id)).toMatchObject({ road: 'EN1' });
    expect(await app.photos.verifyOriginal(ph.id)).toBeTruthy();
    expect(await app.measureDb.prodDocs.get(doc.id)).toBeTruthy();
    expect(await app.pkDb.datasets.get(d.id)).toMatchObject({ name: 'Concessão', enabled: true, preferred: true });
    expect(await app.pkDb.markers.count()).toBe(1);
    expect(await (await app.pkDb.files.get(d.id))!.blob.text()).toBe('original');
    // o que ainda não tinha sido enviado volta à fila
    expect((await app.measureDb.outbox.toArray()).map((o) => o.entity).sort()).toEqual(['element', 'measurement', 'measurement']);
    // repetir não duplica nada
    expect(await app.restoreBackupFile(file.blob)).toMatchObject({ added: 0, projectsAdded: 0, elementsAdded: 0, photosAdded: 0, docsAdded: 0, refsAdded: 0, datasetsAdded: 0 });
    expect(await app.measureDb.measurements.count()).toBe(2);
  });

  it('sem fotografias, diz quantas ficaram por repor', async () => {
    app = await openApp();
    await fill();
    const { blob } = await app.createBackupFile({ photos: false });
    await app.wipe();
    expect(await app.restoreBackupFile(blob)).toMatchObject({ photosAdded: 0, photosWithoutImage: 1 });
  });

  it('repor não estraga o que se fez depois da cópia', async () => {
    app = await openApp();
    const { m } = await fill();
    const { blob } = await app.createBackupFile({ photos: true });
    await new Promise((ok) => setTimeout(ok, 5));
    await app.repo.updateMeasurement(m.id, { name: 'L1 corrigida' });
    expect(await app.restoreBackupFile(blob)).toMatchObject({ added: 0, updated: 0, kept: 2 });
    expect((await app.measureDb.measurements.get(m.id))!.name).toBe('L1 corrigida');
  });

  it('cópias antigas (.json, sem projetos): as medições ficam num projeto à vista', async () => {
    app = await openApp();
    const { m } = await fill();
    const now = await app.exportBackup();
    const old = { format: now.format, version: 2, exportedAt: '2026-12-10T08:00:00Z', deviceId: 'd', user: 'Ana', measurements: now.measurements, history: now.history, tracks: [], trackPoints: [], trackEdits: [] };
    await app.wipe();
    expect(await app.restoreBackupFile(new Blob([JSON.stringify(old)]))).toMatchObject({ added: 2, projectsAdded: 1 });
    const row = (await app.measureDb.measurements.get(m.id))!;
    expect(await app.measureDb.projects.get(row.projectId)).toMatchObject({ name: 'Reposto da cópia de 2026-12-10' });
  });

  it('recusa ficheiros que não são cópias', async () => {
    app = await openApp();
    await expect(app.restoreBackupFile(new Blob(['olá']))).rejects.toThrow(/não é uma cópia/);
    await expect(app.restoreBackupFile(new Blob(['{"a":1}']))).rejects.toThrow(/não é uma cópia/);
    const { zipStore } = await import('../src/features/report/zip');
    const zip = zipStore([{ name: 'x.txt', data: new Uint8Array([1]) }]);
    await expect(app.restoreBackupFile(new Blob([zip as BlobPart]))).rejects.toThrow(/não é uma cópia/);
  });
});
