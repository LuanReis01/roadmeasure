/**
 * v0.46.0, no mapa: posições GPS que falham a gravar, toque duplo, nomes repetidos, áreas cruzadas e a
 * folha de medições que acompanha o mapa. Dados FICTÍCIOS.
 */
import './browser-env';
import { geodesicDestination, type LonLat, type RawFix } from '@roadmeasure/geo';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { measureDb } from '../src/features/measure/db';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { ensureCatalog, listCatalog } from '../src/features/producao/catalogRepo';
import { requestSubmit } from '../src/features/producao/docRepo';
import { usePaintFlow } from '../src/features/producao/paintFlow';
import { useSheetFollow } from '../src/features/producao/sheetFollow';
import { useToolMark } from '../src/features/producao/toolMark';
import { TrackSession, trackPoints } from '../src/features/track/trackDb';
import { useTrackStore } from '../src/features/track/trackStore';

vi.mock('../src/features/sync/remote', async (o) => ({ ...(await o<object>()), remoteConfig: () => null }));

const st = () => useMeasureStore.getState();
const lines = async () => (await measureDb.prodDocs.toArray()).filter((d) => !d.deletedAt).flatMap((d) => d.data.lines);
const alerts: string[] = [];
const TRI: LonLat[] = [[-8.2, 39.48], [-8.1999, 39.48], [-8.1999, 39.4801]];
const LINE: LonLat[] = [[-8.2, 39.48], [-8.199, 39.481]];

const place = (kind: 'linha' | 'area', coords: LonLat[]) => {
  st().startDraw(kind);
  for (const c of coords) st().addVertex(c);
};
const draw = async (kind: 'linha' | 'area', coords: LonLat[]) => {
  place(kind, coords);
  return (await st().finish())!;
};

beforeAll(async () => {
  vi.stubGlobal('alert', (m: string) => void alerts.push(m));
  await ensureCatalog();
});
beforeEach(async () => {
  st().cancel();
  usePaintFlow.getState().close();
  useSheetFollow.setState({ ask: null, busy: false, error: null });
  useToolMark.setState({ area: { item: (await listCatalog()).find((c) => c.unit === 'm²' && c.factor !== null)!, variant: '' } });
  await Promise.all([measureDb.measurements.clear(), measureDb.outbox.clear(), measureDb.prodDocs.clear(), measureDb.tracks.clear(), measureDb.trackPoints.clear()]);
  await st().load();
  alerts.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe('percurso GPS: uma falha a gravar não perde posições', () => {
  /** 1 posição por segundo, 3 m para leste. */
  const walk = (n: number): RawFix[] => {
    let p: LonLat = [-8.4, 40.2];
    return Array.from({ length: n }, (_, i) => {
      const f = { t: i * 1000, lon: p[0], lat: p[1], acc: 4, speed: 3, heading: null, alt: null };
      p = geodesicDestination(p, 90, 3);
      return f;
    });
  };
  /** A base deixa de aceitar gravações de posições até se chamar a função devolvida. */
  const breakDb = () => {
    const spy = vi.spyOn(measureDb.trackPoints, 'add').mockImplementation(() => {
      throw new Error('QuotaExceededError (simulado)');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    return () => spy.mockRestore();
  };

  it('guarda tudo quando a base volta, por ordem e sem repetir; o aviso aparece e desaparece', async () => {
    const s = await TrackSession.start('pe', 'Com falha');
    const seen: number[] = [];
    s.onUnsaved = (n) => seen.push(n);
    const fixes = walk(120);
    for (const f of fixes.slice(0, 20)) await s.add(f);
    const fix = breakDb();
    for (const f of fixes.slice(20, 60)) await s.add(f);
    expect(s.unsaved).toBe(40);
    expect(await trackPoints(s.track.id)).toHaveLength(20);
    fix();
    for (const f of fixes.slice(60)) await s.add(f);
    const pts = await trackPoints(s.track.id);
    expect(pts.map((p) => p.seq)).toEqual(Array.from({ length: 120 }, (_, i) => i));
    expect(s.unsaved).toBe(0);
    expect(Math.max(...seen)).toBe(40);
    expect(seen.at(-1)).toBe(0);
    const m = (await s.finish())!;
    expect(m.coords.length).toBeGreaterThan(100);
  });

  it('terminar com a base em falha avisa e deixa o percurso aberto; depois termina com tudo', async () => {
    await useTrackStore.getState().start('pe');
    const s = useTrackStore.getState().session!;
    const fixes = walk(30);
    for (const f of fixes.slice(0, 10)) await s.add(f);
    const fix = breakDb();
    for (const f of fixes.slice(10)) await s.add(f);
    await useTrackStore.getState().finish();
    expect(alerts[0]).toMatch(/Não foi possível guardar 20 posição/);
    expect(useTrackStore.getState()).toMatchObject({ session: s, ending: false, unsaved: 20 });
    fix();
    await useTrackStore.getState().finish();
    expect(useTrackStore.getState().session).toBeNull();
    expect(await trackPoints(s.track.id)).toHaveLength(30);
    expect(await measureDb.measurements.count()).toBe(1);
    await useTrackStore.getState().closeReview(false);
  }, 20000);

  it('descartar é sempre possível, mesmo sem conseguir gravar', async () => {
    await useTrackStore.getState().start('pe');
    const s = useTrackStore.getState().session!;
    const fix = breakDb();
    for (const f of walk(3)) await s.add(f);
    await useTrackStore.getState().discard();
    fix();
    expect(useTrackStore.getState().session).toBeNull();
    expect((await measureDb.tracks.get(s.track.id))!.status).toBe('descartado');
  });
});

describe('toque duplo', () => {
  it('"Concluir" duas vezes: uma medição e uma linha na folha', async () => {
    place('area', TRI);
    const [a, b] = await Promise.all([st().finish(), st().finish()]);
    expect(a!.id).toBe(b!.id);
    expect(st().list).toHaveLength(1);
    expect(await lines()).toHaveLength(1);
    // e a medição seguinte funciona
    await draw('area', TRI);
    expect(await lines()).toHaveLength(2);
  });

  it('"Terminar" o percurso duas vezes: uma só medição', async () => {
    await useTrackStore.getState().start('pe');
    const s = useTrackStore.getState().session!;
    let p: LonLat = [-8.4, 40.2];
    for (let i = 0; i < 12; i++) {
      await s.add({ t: i * 1000, lon: p[0], lat: p[1], acc: 4, speed: 3, heading: null, alt: null });
      p = geodesicDestination(p, 90, 3);
    }
    await Promise.all([useTrackStore.getState().finish(), useTrackStore.getState().finish()]);
    expect(await measureDb.measurements.count()).toBe(1);
    await useTrackStore.getState().closeReview(false);
  });
});

describe('nomes e áreas', () => {
  it('depois de apagar, o nome novo não repete um que existe', async () => {
    for (let i = 0; i < 3; i++) await draw('linha', LINE);
    await st().remove(st().list.find((m) => m.name === 'Linha 1')!.id);
    await draw('linha', LINE);
    expect(st().list.map((m) => m.name).sort()).toEqual(['Linha 2', 'Linha 3', 'Linha 4']);
    // um nome escrito à mão não baralha a contagem
    await st().update(st().list.find((m) => m.name === 'Linha 2')!.id, { name: 'Linha junto ao km 1200' });
    expect((await draw('linha', LINE)).name).toBe('Linha 5');
  });

  it('área com os lados cruzados não se guarda (também ao tocar no 1.º ponto): o desenho fica para corrigir', async () => {
    place('area', [[-8.2, 39.48], [-8.1999, 39.4801], [-8.1999, 39.48], [-8.2, 39.4801]]);
    expect(await st().finish()).toBeNull();
    expect(st().draft!.coords).toHaveLength(4);
    expect(st().list).toHaveLength(0);
  });
});

describe('a folha acompanha o mapa, com pergunta', () => {
  const ask = () => useSheetFollow.getState().ask;

  it('medida alterada: pergunta e, se sim, a folha fica com o valor novo', async () => {
    const m = await draw('area', TRI);
    const [before] = await lines();
    await st().update(m.id, { notes: 'só notas' });
    expect(ask()).toBeNull();
    await st().update(m.id, { multiplier: 3 });
    expect(ask()).toMatchObject({ kind: 'alterada', lines: [{ locked: null }] });
    expect((await lines())[0].qty).toBe(before.qty); // nada muda antes da resposta
    await useSheetFollow.getState().apply();
    expect(ask()).toBeNull();
    expect((await lines())[0].qty).toBeCloseTo(before.qty * 3, 1);
  });

  it('linha de guias: o valor novo conta a dobrar', async () => {
    const item = (await listCatalog()).find((c) => c.unit === 'ml' && c.factor !== null)!;
    useToolMark.setState({ guias: item });
    place('linha', LINE);
    st().setRole('guias'); // a ferramenta abre sempre em "só medir"
    const m = (await st().finish())!;
    const [l] = await lines();
    expect(l.position).toBe('guias');
    await st().update(m.id, { multiplier: 2 });
    await useSheetFollow.getState().apply();
    expect((await lines())[0].qty).toBeCloseTo(l.qty * 2, 1);
  });

  it('medida apagada: manter deixa a folha; retirar tira-a e "Desfazer" repõe as duas', async () => {
    const m = await draw('area', TRI);
    await st().remove(m.id);
    expect(ask()).toMatchObject({ kind: 'apagada' });
    useSheetFollow.getState().keep();
    expect(await lines()).toHaveLength(1);
    await st().restore(m.id);

    const [line] = await lines();
    const ids = await st().removeAll();
    await useSheetFollow.getState().apply();
    expect(await lines()).toHaveLength(0);
    await st().restoreMany(ids);
    expect(await lines()).toEqual([line]);
    // desfazer antes de responder: a pergunta deixa de fazer sentido
    await st().remove(m.id);
    await st().restore(m.id);
    expect(ask()).toBeNull();
    expect(await lines()).toHaveLength(1);
  });

  it('folha já submetida nunca muda: só se informa', async () => {
    const m = await draw('area', TRI);
    const doc = (await measureDb.prodDocs.toArray())[0];
    await measureDb.prodDocs.update(doc.id, { data: { ...doc.data, cliente: 'X', local: 'Y', chefe: 'Z', responsavel: 'W', centroCusto: '1' } });
    await requestSubmit(doc.id);
    await st().remove(m.id);
    expect(ask()!.lines[0].locked).toMatch(/submeter/);
    await useSheetFollow.getState().apply();
    expect(await lines()).toHaveLength(1);
  });

  it('uma medida que não está em nenhuma folha não pergunta nada', async () => {
    const m = await draw('linha', LINE);
    await st().update(m.id, { multiplier: 2 });
    await st().remove(m.id);
    expect(ask()).toBeNull();
  });
});
