/**
 * C-1 (E1/E1b): distinção entre permissão negada, serviço de localização desligado, fornecedor em
 * erro e perda temporária de sinal; recuperação automática sem novos pedidos de autorização; e
 * efeito no percurso (sem distância indevida, sem posições artificiais, sem duplicados).
 */
import './browser-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { geodesicDestination, noFixPeriods, type LonLat } from '@roadmeasure/geo';
import { classifyGeoError, retryDelayMs, useGpsStore, WATCHDOG_MS } from '../src/features/gps/gpsStore';
import { gpsStoppedText } from '../src/features/gps/GpsStoppedNotice';
import { useTrackStore } from '../src/features/track/trackStore';
import { measureDb, quantities } from '../src/features/measure/db';
import { trackPoints } from '../src/features/track/trackDb';

type Ok = (p: unknown) => void;
type Err = (e: { code: number; message: string }) => void;

/** Geolocation API simulada: regista vigilâncias, entrega posições e erros. */
class FakeGeo {
  watches = new Map<number, { ok: Ok; err: Err }>();
  next = 1;
  calls = 0;
  cleared: number[] = [];
  watchPosition = (ok: Ok, err: Err) => {
    const id = this.next++;
    this.calls++;
    this.watches.set(id, { ok, err });
    return id;
  };
  clearWatch = (id: number) => {
    this.watches.delete(id);
    this.cleared.push(id);
  };
  emit(p: LonLat, t = Date.now(), acc = 4) {
    for (const w of [...this.watches.values()])
      w.ok({ coords: { longitude: p[0], latitude: p[1], accuracy: acc, speed: 1.4, heading: 90, altitude: null, altitudeAccuracy: null }, timestamp: t });
  }
  fail(code: number) {
    for (const w of [...this.watches.values()]) w.err({ code, message: 'simulado' });
  }
}

/** Permissions API simulada (só leitura: nunca mostra pedidos de autorização). */
function fakePermissions(state: 'granted' | 'denied' | 'prompt') {
  const status = { state, onchange: null as null | (() => void) };
  return { status, api: { query: vi.fn(async () => status) } };
}

let geo: FakeGeo;
function install(perm: ReturnType<typeof fakePermissions> | null) {
  geo = new FakeGeo();
  Object.defineProperty(globalThis, 'navigator', {
    value: { geolocation: geo, ...(perm ? { permissions: perm.api } : {}) },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', { value: { isSecureContext: true }, configurable: true, writable: true });
}

/** Deixa correr promessas e temporizadores (tempo simulado). */
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-12-15T10:00:00Z'));
});
afterEach(() => {
  useGpsStore.getState().stop();
  vi.useRealTimers();
});

const P0: LonLat = [-8.8, 40.1];

describe('C-1: classificação dos erros de localização', () => {
  it('distingue permissão negada, serviço desligado, indeterminado, fornecedor em erro e sem sinal', () => {
    expect(classifyGeoError(1, 'denied')).toBe('denied');
    expect(classifyGeoError(1, 'granted')).toBe('service-off');
    expect(classifyGeoError(1, 'prompt')).toBe('blocked');
    expect(classifyGeoError(1, 'unknown')).toBe('blocked');
    expect(classifyGeoError(2, 'granted')).toBe('unavailable');
    expect(classifyGeoError(3, 'granted')).toBe('timeout');
    expect([0, 1, 11, 12, 13, 14, 40].map(retryDelayMs)).toEqual([5000, 5000, 5000, 10000, 20000, 30000, 30000]);
    expect(gpsStoppedText('service-off', Date.now() + 4200, Date.now())).toMatch(/dentro de 5 s/);
    expect(gpsStoppedText('denied', null, 0)).toMatch(/não volta a pedi-la sozinha/);
    expect(gpsStoppedText('ok', null, 0)).toBeNull();
  });
});

describe('C-1: gestão do GPS', () => {
  it('localização do aparelho desligada (erro 1, permissão concedida): volta a tentar sozinha e recupera sem pedir autorização', async () => {
    const perm = fakePermissions('granted');
    install(perm);
    const gps = useGpsStore.getState();
    gps.start();
    geo.emit(P0);
    expect(useGpsStore.getState().status).toBe('ok');
    geo.fail(1);
    await tick();
    expect(useGpsStore.getState().status).toBe('service-off');
    expect(useGpsStore.getState().fix).toBeNull(); // a última posição não fica como atual
    expect(geo.watches.size).toBe(0); // a vigilância terminou
    expect(geo.calls).toBe(1);
    await tick(4_900);
    expect(geo.calls).toBe(1); // ainda não
    await tick(200);
    expect(geo.calls).toBe(2); // 1.ª tentativa aos 5 s
    geo.fail(1); // continua desligada
    await tick();
    expect(useGpsStore.getState()).toMatchObject({ status: 'service-off', retries: 1 });
    await tick(5_000);
    expect(geo.calls).toBe(3); // 2.ª tentativa 5 s depois (no 1.º minuto, a cada 5 s)
    geo.emit(geodesicDestination(P0, 90, 50)); // localização religada
    expect(useGpsStore.getState()).toMatchObject({ status: 'ok', retries: 0, nextRetryAt: null });
    await tick(120_000);
    expect(geo.calls).toBe(3); // com posições, não há mais tentativas
    // só se leu o estado da permissão: nenhum pedido de autorização
    expect(perm.api.query).toHaveBeenCalledTimes(2);
  });

  it('localização desligada comunicada como fornecedor indisponível (erro 2): a vigilância é mantida e recriada pelo vigia', async () => {
    install(fakePermissions('granted'));
    useGpsStore.getState().start();
    geo.emit(P0);
    geo.fail(2);
    expect(useGpsStore.getState().status).toBe('unavailable');
    expect(geo.watches.size).toBe(1);
    await tick(WATCHDOG_MS + 5_000);
    expect(geo.calls).toBe(2); // vigilância recriada (sem pedido de autorização)
    expect(geo.watches.size).toBe(1);
    geo.emit(geodesicDestination(P0, 90, 30));
    expect(useGpsStore.getState().status).toBe('ok');
  });

  it('permissão efetivamente negada: nunca volta a tentar sozinha; retoma só se o utilizador autorizar', async () => {
    const perm = fakePermissions('denied');
    install(perm);
    useGpsStore.getState().start();
    geo.fail(1);
    await tick();
    expect(useGpsStore.getState().status).toBe('denied');
    await tick(10 * 60_000);
    expect(geo.calls).toBe(1); // nenhuma nova tentativa em 10 min
    // o utilizador autoriza nas definições do navegador
    perm.status.state = 'granted';
    perm.status.onchange?.();
    expect(geo.calls).toBe(2);
    expect(useGpsStore.getState().status).toBe('requesting');
  });

  it('causa indeterminada (pedido fechado sem resposta ou sem Permissions API): sem tentativas automáticas; ação explícita tenta uma vez', async () => {
    for (const perm of [fakePermissions('prompt'), null]) {
      install(perm);
      useGpsStore.getState().start();
      geo.fail(1);
      await tick();
      expect(useGpsStore.getState().status).toBe('blocked');
      await tick(5 * 60_000);
      expect(geo.calls).toBe(1);
      useGpsStore.getState().retryNow(); // toque do utilizador
      expect(geo.calls).toBe(2);
      useGpsStore.getState().stop();
    }
  });

  it('perda temporária de sinal (erro 3): a vigilância continua e o estado volta a "ok" com a posição seguinte', async () => {
    install(fakePermissions('granted'));
    useGpsStore.getState().start();
    geo.emit(P0);
    geo.fail(3);
    expect(useGpsStore.getState().status).toBe('timeout');
    expect(geo.cleared).toHaveLength(0);
    await tick(10_000);
    geo.emit(geodesicDestination(P0, 90, 10));
    expect(useGpsStore.getState().status).toBe('ok');
    expect(geo.calls).toBe(1);
  });

  it('desligar o GPS durante a verificação da permissão cancela a nova tentativa; respostas de vigilâncias antigas são ignoradas', async () => {
    install(fakePermissions('granted'));
    useGpsStore.getState().start();
    const old = [...geo.watches.values()][0];
    geo.fail(1);
    useGpsStore.getState().stop();
    await tick(60_000);
    expect(geo.calls).toBe(1);
    expect(useGpsStore.getState().status).toBe('off');
    old.ok({ coords: { longitude: 0, latitude: 0, accuracy: 3, speed: null, heading: null, altitude: null, altitudeAccuracy: null }, timestamp: Date.now() });
    expect(useGpsStore.getState().fix).toBeNull();
  });
});

describe('C-1: revisão final (cancelamento, duplicados, permissão negada)', () => {
  it('desligar o GPS durante a espera de uma tentativa cancela-a: nenhum temporizador nem vigilância fica ativo', async () => {
    install(fakePermissions('granted'));
    useGpsStore.getState().start();
    geo.fail(1);
    await tick();
    expect(useGpsStore.getState().status).toBe('service-off');
    expect(vi.getTimerCount()).toBe(2); // tentativa + vigia
    useGpsStore.getState().stop();
    expect(vi.getTimerCount()).toBe(0);
    await tick(10 * 60_000);
    expect(geo.calls).toBe(1);
    expect(geo.watches.size).toBe(0);
  });

  it('muitas tentativas falhadas: uma só vigilância de cada vez, um só temporizador de tentativa, um pedido por tentativa', async () => {
    install(fakePermissions('granted'));
    useGpsStore.getState().start();
    for (let k = 0; k < 20; k++) {
      geo.fail(1);
      await tick();
      expect(geo.watches.size).toBe(0);
      expect(vi.getTimerCount()).toBe(2);
      await tick(retryDelayMs(k));
      expect(geo.watches.size).toBe(1);
    }
    expect(geo.calls).toBe(21); // 1 inicial + 20 tentativas
    expect(geo.cleared).toHaveLength(20); // cada vigilância terminada foi limpa
    expect(useGpsStore.getState().retries).toBe(20);
  });

  it('o vigia (erro 2) recria a vigilância sem acumular: a anterior é sempre limpa', async () => {
    install(fakePermissions('granted'));
    useGpsStore.getState().start();
    geo.fail(2);
    await tick(5 * 60_000);
    expect(geo.watches.size).toBe(1);
    expect(geo.calls - geo.cleared.length).toBe(1);
    expect(vi.getTimerCount()).toBe(1); // só o vigia
  });

  it('permissão negada várias vezes: nenhuma tentativa automática e um só ouvinte de alteração da permissão ativo', async () => {
    const objs: { state: string; onchange: null | (() => void) }[] = [];
    geo = new FakeGeo();
    Object.defineProperty(globalThis, 'navigator', {
      value: { geolocation: geo, permissions: { query: async () => (objs.push({ state: 'denied', onchange: null }), objs.at(-1)) } },
      configurable: true,
      writable: true,
    });
    for (let k = 0; k < 3; k++) {
      if (k === 0) useGpsStore.getState().start();
      else useGpsStore.getState().retryNow(); // ação do utilizador
      geo.fail(1);
      await tick(60_000);
      expect(useGpsStore.getState().status).toBe('denied');
    }
    expect(geo.calls).toBe(3); // só as 3 ações (início + 2 toques), nenhuma automática
    expect(objs.filter((o) => o.onchange)).toHaveLength(1);
    useGpsStore.getState().stop();
    expect(objs.filter((o) => o.onchange)).toHaveLength(0);
  });
});

describe('C-1: efeito no percurso (localização desligada e religada a meio da gravação)', () => {
  /** Caminha `n` segundos a 3 m/s para leste, uma posição por segundo; devolve a última posição. */
  async function walk(from: LonLat, n: number): Promise<LonLat> {
    let p = from;
    for (let i = 0; i < n; i++) {
      geo.emit(p);
      await tick(1_000);
      if (i < n - 1) p = geodesicDestination(p, 90, 3);
    }
    return p;
  }
  async function record(offS: number, aheadM: number) {
    install(fakePermissions('granted'));
    await useTrackStore.getState().start('pe');
    const last = await walk(P0, 6); // 15 m
    const lastFix = useGpsStore.getState().fix!;
    // durante a falha: cada tentativa falha de novo (serviço desligado)
    const failing = setInterval(() => geo.watches.size && geo.fail(1), 100);
    await tick(offS * 1_000);
    clearInterval(failing);
    while (geo.watches.size === 0) await tick(1_000); // próxima tentativa automática
    expect(useTrackStore.getState().track!.status).toBe('gravando'); // não foi posto em pausa
    // o navegador volta a entregar a última posição conhecida (mesma hora e local): não duplica
    for (const w of geo.watches.values())
      w.ok({ coords: { longitude: lastFix.lonLat[0], latitude: lastFix.lonLat[1], accuracy: 4, speed: 1.4, heading: 90, altitude: null, altitudeAccuracy: null }, timestamp: lastFix.timestamp });
    await tick(1_000);
    await walk(geodesicDestination(last, 90, aheadM), 5); // 12 m
    const id = useTrackStore.getState().track!.id;
    await useTrackStore.getState().finish();
    const pts = await trackPoints(id);
    const m = (await measureDb.measurements.where('trackId').equals(id).first())!;
    return { pts, m };
  }

  it('desligada ~40 s (> 30 s a pé): lacuna não contada, período sem posições registado, sem pausa nem duplicados', async () => {
    const { pts, m } = await record(40, 60);
    expect(pts).toHaveLength(11); // 6 + 5: nenhuma posição inventada nem repetida
    expect(new Set(pts.map((p) => `${p.t}`)).size).toBe(11);
    expect(quantities(m).main.value).toBeCloseTo(27, 0); // 15 + 12: os 60 m sem posições não contam
    expect(quantities(m).geo.excludedLength).toBeCloseTo(60, 0);
    expect(noFixPeriods(pts)).toHaveLength(1);
    expect(noFixPeriods(pts)[0].seconds).toBeGreaterThan(40);
    expect(new Set(pts.map((p) => p.part)).size).toBe(1); // não houve pausa (mesma parte)
  });

  it('desligada ~20 s (< 30 s a pé): troço contado em linha reta, período sem posições registado', async () => {
    const { pts, m } = await record(20, 20);
    const gap = noFixPeriods(pts);
    expect(gap).toHaveLength(1);
    expect(gap[0].seconds).toBeLessThan(30);
    expect(pts).toHaveLength(11);
    expect(quantities(m).main.value).toBeCloseTo(15 + 20 + 12, 0);
    expect(quantities(m).geo.excludedLength ?? 0).toBeCloseTo(0, 5);
    expect(new Set(pts.map((p) => p.part)).size).toBe(1);
  });

  it('posição antiga entregue depois da recuperação (hora anterior à última gravada): fica guardada como rejeitada, sem distância e sem quebrar a ordem', async () => {
    install(fakePermissions('granted'));
    await useTrackStore.getState().start('pe');
    const last = await walk(P0, 6);
    const t5 = useGpsStore.getState().fix!.timestamp;
    geo.fail(1);
    await tick(20);
    while (geo.watches.size === 0) await tick(1_000);
    // cache do aparelho: posição 2,5 s mais antiga do que a última gravada, noutro local
    geo.emit(geodesicDestination(last, 180, 25), t5 - 2_500);
    await tick(1_000);
    await walk(geodesicDestination(last, 90, 3), 3);
    const id = useTrackStore.getState().track!.id;
    // terminar a gravação não deixa tentativas pendentes além das do próprio GPS (que continua ligado)
    await useTrackStore.getState().finish();
    const pts = await trackPoints(id);
    const old = pts.find((p) => p.t === t5 - 2_500)!;
    expect(old).toMatchObject({ status: 'rejeitado', reason: 'duplicado' });
    const used = pts.filter((p) => p.status !== 'rejeitado').map((p) => p.t);
    expect(used).toEqual([...used].sort((a, b) => a - b)); // ordem temporal dos pontos usados mantida
    const m = (await measureDb.measurements.where('trackId').equals(id).first())!;
    expect(quantities(m).main.value).toBeCloseTo(15 + 3 + 6, 0); // a posição antiga não acrescenta nada
    expect(vi.getTimerCount()).toBeLessThanOrEqual(2);
    useGpsStore.getState().stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('permissão negada a meio da gravação: o percurso não recebe posições nem é posto em pausa sozinho, e o GPS não volta a pedir', async () => {
    install(fakePermissions('denied'));
    await useTrackStore.getState().start('pe');
    await walk(P0, 4);
    geo.fail(1);
    await tick(120_000);
    expect(useGpsStore.getState().status).toBe('denied');
    expect(geo.calls).toBe(1);
    expect(useTrackStore.getState().track!.status).toBe('gravando');
    expect(useTrackStore.getState().points).toHaveLength(4);
    await useTrackStore.getState().discard();
  });
});
