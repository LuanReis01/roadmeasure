/** Ferramenta Linha a seguir a estrada. Rede FICTÍCIA. */
import './browser-env';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { geodesicDestination, polylineLength, type LonLat, type RoadPath, type RoadPathFailure } from '@roadmeasure/geo';

const roadPath = vi.hoisted(() => vi.fn());
vi.mock('../src/features/measure/roadFollow', () => ({ roadPath, prepareRoadGraph: () => Promise.resolve() }));

import { measureDb, quantities } from '../src/features/measure/db';
import { followedNow, joinLegs, routeLine, straightText } from '../src/features/measure/lineRoad';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { useToolMark } from '../src/features/producao/toolMark';

const A: LonLat = [-8.2, 39.48];
const B = geodesicDestination(A, 90, 500);
const C = geodesicDestination(B, 90, 500);
const st = () => useMeasureStore.getState();
/** caminho com uma curva; as pontas ficam 5 m a norte dos pontos tocados */
const snap = (p: LonLat) => geodesicDestination(p, 0, 5);
const curve = (a: LonLat, b: LonLat, refs = ['EN1']): RoadPath => {
  const coords = [snap(a), geodesicDestination(a, 45, 300), snap(b)];
  return { coords, length: polylineLength(coords), snapStart: 5, snapEnd: 5, refs };
};
async function draw(points: LonLat[]) {
  st().startDraw('linha');
  // a Linha começa sempre à mão: escolhe-se "Ajustar à estrada" no painel
  st().setFollowLine(true);
  for (const p of points) st().addVertex(p);
  return (await st().finish())!;
}

let salt = 0;
beforeEach(async () => {
  await Promise.all([measureDb.measurements.clear(), measureDb.prodDocs.clear()]);
  roadPath.mockReset().mockImplementation((a: LonLat, b: LonLat) => Promise.resolve(curve(a, b)));
  st().cancel();
  st().setFollowLine(true);
  await st().load();
  salt += 1e-5;
});
// pontos diferentes em cada teste: os troços já calculados ficam guardados
const p = (x: LonLat): LonLat => [x[0], x[1] + salt];

describe('Linha a seguir a estrada', () => {
  it('cada troço segue a estrada, sem pontos repetidos, e guarda a origem do cálculo', async () => {
    const m = await draw([p(A), p(B), p(C)]);
    const [x, y] = [curve(p(A), p(B)), curve(p(B), p(C))];
    expect(m.coords).toHaveLength(5);
    expect(quantities(m).geo.length).toBeCloseTo(x.length + y.length, 3);
    expect(m).toMatchObject({ kind: 'linha', origin: 'estrada', name: 'Pela estrada 1 (EN1)', route: { metodo: 'rrn-caminho-mais-curto', estradas: ['EN1'], inicio: p(A), fim: p(C) } });
    expect(m.notes).toMatch(/3 pontos/);
  });

  it('troço sem caminho: reto a partir da estrada, com aviso, e não se diz "pela estrada"', async () => {
    roadPath.mockImplementation((a: LonLat, b: LonLat): Promise<RoadPath | RoadPathFailure> => Promise.resolve(a[0] === B[0] ? 'fora-da-rede' : curve(a, b)));
    const m = await draw([p(A), p(B), p(C)]);
    expect(m.origin).toBe('desenho');
    expect(m.route).toBeNull();
    expect(m.coords.at(-2)).toEqual(snap(p(B)));
    expect(m.coords.at(-1)).toEqual(p(C));
    expect(st().notice).toMatch(/1 de 2 troços em linha reta.*40 m/);
    expect(m.notes).toMatch(/1 de 2 troços/);
  });

  it('rede indisponível: fica a linha desenhada, com aviso, e volta a tentar depois', async () => {
    roadPath.mockRejectedValueOnce(new Error('HTTP 503'));
    const m = await draw([p(A), p(B)]);
    expect(m.coords).toEqual([p(A), p(B)]);
    expect(st().notice).toMatch(/não está disponível/);
    expect((await draw([p(A), p(B)])).origin).toBe('estrada');
  });

  it('à mão: como sempre, sem pedir caminhos', async () => {
    // a Linha começa sempre à mão
    st().startDraw('linha');
    st().addVertex(p(A));
    st().addVertex(p(B));
    const m = (await st().finish())!;
    expect(m).toMatchObject({ coords: [p(A), p(B)], origin: 'desenho', name: 'Linha 1' });
    expect(roadPath).not.toHaveBeenCalled();
  });

  it('o traçado vê-se antes de concluir; enquanto falta, é reto', async () => {
    const pts = [p(A), p(B)];
    expect(followedNow(pts)).toMatchObject({ coords: pts, pending: 1 });
    await routeLine(pts);
    expect(followedNow(pts)).toMatchObject({ coords: curve(pts[0], pts[1]).coords, pending: 0 });
    expect(followedNow([p(A)]).coords).toEqual([p(A)]);
    expect(straightText([undefined, curve(A, B)])).toBeNull();
    expect(joinLegs([A, B, C], ['sem-ligacao', 'sem-ligacao']).coords).toEqual([A, B, C]);
  });

  it('entra na folha com o comprimento da estrada (guias × 2)', async () => {
    useToolMark.getState().setLine('guias', CATALOG_SEED.find((c) => c.id === 'lbc-015')!);
    st().startDraw('linha');
    st().setFollowLine(true);
    st().setRole('guias');
    st().addVertex(p(A));
    st().addVertex(p(B));
    const m = (await st().finish())!;
    expect(m.route).toMatchObject({ metodo: 'rrn-caminho-mais-curto', posicao: 'guias' });
    const [l] = (await measureDb.prodDocs.toArray())[0].data.lines;
    expect(l.qty).toBeCloseTo(curve(p(A), p(B)).length * 2, 1);
  });
});
