/**
 * Medição entre 2 pontos com o GPS: Iniciar → Adicionar ponto → Finalizar.
 * Iniciar não cria pontos; Adicionar ponto usa a posição e a precisão declarada (o antigo "+ GPS");
 * Finalizar guarda pela mesma via do "Concluir"; depois é possível iniciar outra medição.
 */
import './browser-env';
import { beforeEach, describe, expect, it } from 'vitest';
import { geodesicDestination, geodesicDistance, type LonLat } from '@roadmeasure/geo';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { measureDb, quantities } from '../src/features/measure/db';

const A: LonLat = [-8.2, 39.48];
const B = geodesicDestination(A, 60, 250);

beforeEach(async () => {
  await measureDb.measurements.clear();
  const st = useMeasureStore.getState();
  st.cancel();
  st.setFollowRoad(false); // linha reta (a via pela estrada precisa da rede, testada noutros ficheiros)
  await st.load();
});

describe('medir entre 2 pontos (Iniciar / Adicionar ponto / Finalizar)', () => {
  it('antes de iniciar: só o painel, sem rascunho (os toques no mapa não criam pontos)', () => {
    useMeasureStore.getState().openTwoPoint();
    const s = useMeasureStore.getState();
    expect(s.twoPoint).toEqual({ phase: 'setup' });
    expect(s.draft).toBeNull();
  });

  it('Iniciar abre a medição sem criar pontos', () => {
    useMeasureStore.getState().openTwoPoint();
    useMeasureStore.getState().startDraw('distancia');
    const s = useMeasureStore.getState();
    expect(s.twoPoint).toBeNull();
    expect(s.draft).toMatchObject({ kind: 'distancia', coords: [], origin: 'desenho', gpsAccuracy: null });
  });

  it('Adicionar ponto regista a posição GPS e a pior precisão; no máximo 2 pontos', () => {
    const st = useMeasureStore.getState();
    st.startDraw('distancia');
    st.addVertex(A, 4);
    st.addVertex(B, 7);
    st.addVertex(geodesicDestination(A, 0, 10), 3); // 3.º ponto ignorado
    const d = useMeasureStore.getState().draft!;
    expect(d.coords).toEqual([A, B]);
    expect(d.origin).toBe('gps');
    expect(d.gpsAccuracy).toBe(7);
  });

  it('Finalizar guarda a medição, mantém os cálculos e mostra o resultado com a opção de nova medição', async () => {
    const st = useMeasureStore.getState();
    st.startDraw('distancia');
    st.addVertex(A, 4);
    st.addVertex(B, 5);
    const saved = await useMeasureStore.getState().finish();
    expect(saved).not.toBeNull();
    const s = useMeasureStore.getState();
    expect(s.draft).toBeNull();
    expect(s.twoPoint).toEqual({ phase: 'done', savedId: saved!.id });
    const row = await measureDb.measurements.get(saved!.id);
    expect(row).toMatchObject({ kind: 'distancia', origin: 'gps', gpsAccuracy: 5, coords: [A, B] });
    expect(quantities(row!).geo.length).toBeCloseTo(geodesicDistance(A, B), 6);
    expect(quantities(row!).geo.length).toBeCloseTo(250, 3);
    // nova medição a partir do resultado
    useMeasureStore.getState().startDraw('distancia');
    expect(useMeasureStore.getState().twoPoint).toBeNull();
    expect(useMeasureStore.getState().draft?.coords).toEqual([]);
  });

  it('Cancelar durante a medição não guarda nada e fecha o painel', async () => {
    const st = useMeasureStore.getState();
    st.openTwoPoint();
    st.startDraw('distancia');
    st.addVertex(A, 4);
    useMeasureStore.getState().cancel();
    expect(useMeasureStore.getState()).toMatchObject({ draft: null, twoPoint: null });
    expect(await measureDb.measurements.count()).toBe(0);
  });

  it('as outras ferramentas não abrem o painel de 2 pontos ao concluir', async () => {
    const st = useMeasureStore.getState();
    st.startDraw('linha');
    st.addVertex(A, 4);
    st.addVertex(B, 4);
    await useMeasureStore.getState().finish();
    expect(useMeasureStore.getState().twoPoint).toBeNull();
  });

  it('abrir outra ferramenta fecha o painel de 2 pontos', () => {
    useMeasureStore.getState().openTwoPoint();
    useMeasureStore.getState().startDraw('area');
    expect(useMeasureStore.getState().twoPoint).toBeNull();
  });
});
