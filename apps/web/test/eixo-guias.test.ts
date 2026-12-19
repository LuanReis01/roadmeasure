/** Linha e 2 pontos: só medir, eixo, guias (× 2) ou as duas coisas. Dados FICTÍCIOS. */
import './browser-env';
import { beforeEach, describe, expect, it } from 'vitest';
import { geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { measureDb, quantities, type Measurement } from '../src/features/measure/db';
import { drawnRole, roleOf, unionRole, withRole, type LineRole } from '../src/features/measure/lineRole';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { measuredQty } from '../src/features/producao/paintTools';
import { usePaintFlow } from '../src/features/producao/paintFlow';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { addToSheet, setPosition } from '../src/features/producao/docRepo';
import { newLine } from '../src/features/producao/model';
import { toRow } from '../src/features/report/reportModel';
import { fromServer, toServer } from '../src/features/sync/syncEngine';
import { setSavedMeasurements } from '../src/map/measureLayer';

const A: LonLat = [-8.2, 39.48];
const B = geodesicDestination(A, 90, 500);
const st = () => useMeasureStore.getState();

async function draw(kind: 'linha' | 'distancia', role: LineRole | null): Promise<Measurement> {
  if (kind === 'distancia') st().openTwoPoint();
  else st().startDraw(kind);
  st().setRole(role);
  if (kind === 'distancia') st().startDraw(kind);
  st().addVertex(A);
  st().addVertex(B);
  return (await st().finish())!;
}

beforeEach(async () => {
  await Promise.all([measureDb.measurements.clear(), measureDb.prodDocs.clear()]);
  st().cancel();
  st().setFollowRoad(false);
  await st().load();
});

describe('posição em Linha e 2 pontos', () => {
  it.each([['linha'], ['distancia']] as const)('%s: guias × 2, eixo × 1, as duas × 3, só medir como antes', async (kind) => {
    for (const [role, total] of [[null, 500], ['eixo', 500], ['guias', 1000], ['ambos', 1500]] as const) {
      const m = await draw(kind, role);
      expect(roleOf(m)).toBe(role);
      expect(quantities(m).main.value).toBeCloseTo(total, 3);
      expect(quantities(m).geo.length).toBeCloseTo(500, 3);
    }
  });

  it('cada ferramenta abre em "só medir": uma escolha antiga não dobra a medida seguinte', async () => {
    await draw('linha', 'guias');
    st().startDraw('linha');
    expect(st().role).toBeNull();
    st().setRole('guias');
    st().openTwoPoint();
    expect(st().role).toBeNull();
  });

  it('editar a geometria mantém a posição, também numa medida pela estrada', async () => {
    const m = await draw('linha', 'guias');
    await st().update(m.id, { origin: 'estrada', route: withRole({ metodo: 'rrn-caminho-mais-curto' }, 'guias') });
    st().editGeometry(m.id);
    st().setCoords([A, geodesicDestination(A, 90, 300)]);
    await st().finish();
    const now = (await measureDb.measurements.get(m.id))!;
    expect(now.route).toEqual({ posicao: 'guias' });
    expect(quantities(now).main.value).toBeCloseTo(600, 3);
  });

  it('dar uma marcação de guias não dobra outra vez', async () => {
    const m = await draw('linha', 'guias');
    expect(measuredQty(m).value).toBeCloseTo(500, 3);
  });

  it('com uma marcação escolhida, vale a posição da marcação', async () => {
    usePaintFlow.getState().go({ at: 'medir', choice: { item: CATALOG_SEED[0], variant: '', position: 'guias' }, tool: 'linha' });
    expect(roleOf(await draw('linha', null))).toBe('guias');
  });

  it('a base central recebe e devolve a posição e o total', async () => {
    const m = await draw('distancia', 'guias');
    const sent = toServer(m, 'p1');
    expect((sent.calc as { quantity: number }).quantity).toBeCloseTo(1000, 3);
    expect(roleOf(fromServer({ ...sent, id: m.id, rev: 1 }, 'local'))).toBe('guias');
    expect(toRow(m, 1)).toMatchObject({ role: 'guias', name: `${m.name} · Guias` });
  });

  it('corrigir a posição em Pinturas corrige também a medida do mapa', async () => {
    const m = await draw('linha', 'guias');
    const l = newLine(CATALOG_SEED[0], { qty: 500, by: 'Ana', position: 'guias', measurementId: m.id });
    const { docId } = await addToSheet('local', l);
    await setPosition(docId, l.id, 'eixo');
    expect(roleOf((await measureDb.measurements.get(m.id))!)).toBe('eixo');
    expect((await measureDb.prodDocs.get(docId))!.data.lines[0].qty).toBe(500);
  });

  it('juntar posições e tirar a posição', () => {
    expect([unionRole(null, 'eixo'), unionRole('eixo', 'guias'), unionRole('guias', 'guias'), unionRole('ambos', 'eixo')]).toEqual(['eixo', 'ambos', 'guias', 'ambos']);
    expect(withRole({ posicao: 'guias' }, null)).toBeNull();
    expect(drawnRole({ kind: 'linha', route: { posicao: 'eixo' } }, [{ position: 'guias' }, {}])).toBe('ambos');
  });

  it('mapa: guias são duas linhas, uma de cada lado; o eixo é uma ao meio; só medir fica como antes', async () => {
    const marks = async (role: LineRole | null) => {
      const m = await draw('linha', role);
      let fc: GeoJSON.FeatureCollection | undefined;
      const map = { getSource: () => ({ setData: (d: GeoJSON.FeatureCollection) => (fc = d) }) };
      setSavedMeasurements(map as unknown as Parameters<typeof setSavedMeasurements>[0], [m], null, null);
      return fc!.features.filter((f) => f.geometry.type === 'LineString').map((f) => `${f.properties!.mark ?? 'simples'}${f.properties!.side ?? ''}`);
    };
    expect(await marks(null)).toEqual(['simples']);
    expect(await marks('eixo')).toEqual(['band', 'eixo']);
    expect(await marks('guias')).toEqual(['band', 'guias-1', 'guias1']);
    expect(await marks('ambos')).toEqual(['band', 'guias-1', 'guias1', 'eixo']);
  });
});
