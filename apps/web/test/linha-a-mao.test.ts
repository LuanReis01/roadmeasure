/**
 * Pedido do utilizador (2026-12-21): a Linha é desenho livre, começa sempre à mão e não puxa o mapa para a
 * posição GPS; no 2 pontos, a medir, ficam só "Adicionar ponto" e "Ponto final".
 */
import './browser-env';
import { beforeEach, describe, expect, it } from 'vitest';
import { geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { measureDb } from '../src/features/measure/db';
import { useGpsStore, type GpsFix } from '../src/features/gps/gpsStore';
import { finalPoint } from '../src/features/measure/TwoPointPanel';

const A: LonLat = [-8.2, 39.48];
const B = geodesicDestination(A, 60, 250);
const st = () => useMeasureStore.getState();
const gps = (follow: boolean, drive = false, at: LonLat = B, ageMs = 0) =>
  useGpsStore.setState({
    status: 'ok',
    follow,
    drive,
    fix: { lonLat: at, accuracy: 6, speed: null, heading: null, altitude: null, timestamp: Date.now() - ageMs, receivedAt: Date.now() - ageMs } as unknown as GpsFix,
  });

beforeEach(async () => {
  await measureDb.measurements.clear();
  st().cancel();
  st().setFollowRoad(false);
  await st().load();
});

describe('Linha: desenho livre, sempre à mão', () => {
  it('começa à mão mesmo que da última vez se tenha ajustado à estrada', () => {
    st().setFollowLine(true);
    st().startDraw('linha');
    expect(st().followLine).toBe(false);
  });

  it('ao abrir, o mapa deixa de seguir a posição GPS (e sai do modo carro); o GPS continua ligado', () => {
    gps(true, true);
    st().startDraw('linha');
    expect(useGpsStore.getState()).toMatchObject({ follow: false, drive: false, status: 'ok' });
  });

  it('não começa na posição GPS: sem pontos até se tocar no mapa', () => {
    gps(true);
    st().startDraw('linha');
    expect(st().draft).toMatchObject({ kind: 'linha', coords: [], origin: 'desenho', gpsAccuracy: null });
  });

  it('um ponto marcado à mão volta a desligar o seguimento, se entretanto se tocou no GPS', () => {
    st().startDraw('linha');
    gps(true);
    st().addVertex(A);
    expect(useGpsStore.getState().follow).toBe(false);
    expect(st().draft?.origin).toBe('desenho');
  });

  it('as outras ferramentas não mexem no seguimento do GPS', () => {
    gps(true);
    st().startDraw('area');
    st().addVertex(A);
    expect(useGpsStore.getState().follow).toBe(true);
  });
});

describe('2 pontos: Ponto final', () => {
  it('com 1 ponto, junta a posição GPS como último ponto e guarda', async () => {
    gps(false, false, B);
    st().startDraw('distancia');
    st().addVertex(A, 4);
    const saved = await finalPoint();
    expect(saved?.coords).toEqual([A, B]);
    expect(saved?.gpsAccuracy).toBe(6);
    expect(st().draft).toBeNull();
  });

  it('com os 2 pontos, só guarda', async () => {
    gps(false, false, geodesicDestination(A, 0, 900));
    st().startDraw('distancia');
    st().addVertex(A, 4);
    st().addVertex(B, 5);
    expect((await finalPoint())?.coords).toEqual([A, B]);
  });

  it('sem posição GPS recente ou sem pontos não faz nada', () => {
    gps(false, false, B, 60_000);
    st().startDraw('distancia');
    expect(finalPoint()).toBeNull();
    st().addVertex(A, 4);
    expect(finalPoint()).toBeNull();
    expect(st().draft?.coords).toEqual([A]);
  });
});
