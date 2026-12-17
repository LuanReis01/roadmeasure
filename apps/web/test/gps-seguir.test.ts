/**
 * Localização no mapa: rumo do modo carro, posição antiga, modos de seguimento e retoma da
 * vigilância do GPS ao voltar à aplicação (a posição deixava de atualizar até novo toque).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { geodesicDestination, type LonLat } from '@roadmeasure/geo';
import type { GpsFix } from '../src/features/gps/gpsStore';

// documento mínimo (visibilidade) ANTES de carregar o estado do GPS, que o escuta
const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as 'visible' | 'hidden' });
Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });

const { useGpsStore, RESUME_STALE_MS } = await import('../src/features/gps/gpsStore');
const { nextCourse, isStale, easeDuration, STALE_MS, MIN_COURSE_DIST } = await import('../src/features/gps/follow');

const P0: LonLat = [-8.2, 39.48];
const fix = (lonLat: LonLat, o: Partial<GpsFix> = {}): GpsFix => ({
  lonLat,
  accuracy: 4,
  speed: null,
  heading: null,
  altitude: null,
  altitudeAccuracy: null,
  timestamp: 0,
  receivedAt: 0,
  ...o,
});

describe('rumo do modo carro', () => {
  it('usa o rumo do aparelho quando há velocidade', () => {
    const s = nextCourse({ bearing: null, anchor: null }, fix(P0, { speed: 15, heading: 270 }));
    expect(s.bearing).toBe(270);
  });

  it('sem rumo do aparelho, calcula-o entre posições afastadas o suficiente', () => {
    let s = nextCourse({ bearing: null, anchor: null }, fix(P0));
    expect(s.bearing).toBeNull();
    // 3 m para leste: abaixo do mínimo, não roda (ruído)
    s = nextCourse(s, fix(geodesicDestination(P0, 90, 3)));
    expect(s.bearing).toBeNull();
    // 20 m para norte em relação à âncora
    s = nextCourse(s, fix(geodesicDestination(P0, 0, 20)));
    expect(s.bearing).toBeCloseTo(0, 0);
    expect(MIN_COURSE_DIST).toBeGreaterThan(3);
  });

  it('com precisão má exige deslocamento maior do que a precisão', () => {
    let s = nextCourse({ bearing: 45, anchor: null }, fix(P0));
    s = nextCourse(s, fix(geodesicDestination(P0, 180, 20), { accuracy: 30 }));
    expect(s.bearing).toBe(45);
  });

  it('parado (velocidade quase nula) mantém o último rumo', () => {
    let s = nextCourse({ bearing: null, anchor: null }, fix(P0, { speed: 20, heading: 90 }));
    s = nextCourse(s, fix(geodesicDestination(P0, 200, 30), { speed: 0, heading: null }));
    expect(s.bearing).toBe(90);
  });

  it('normaliza o rumo para 0–360', () => {
    expect(nextCourse({ bearing: null, anchor: null }, fix(P0, { speed: 5, heading: -90 })).bearing).toBe(270);
  });
});

describe('posição antiga e animação', () => {
  it('a posição passa a antiga ao fim de 15 s sem posições novas', () => {
    const f = fix(P0, { receivedAt: 1_000 });
    expect(isStale(f, 1_000 + STALE_MS)).toBe(false);
    expect(isStale(f, 1_001 + STALE_MS)).toBe(true);
  });

  it('a duração acompanha o intervalo entre posições, entre 0,25 e 1 s', () => {
    expect(easeDuration(null, 5_000)).toBe(600);
    expect(easeDuration(4_000, 5_000)).toBe(1_000);
    expect(easeDuration(4_900, 5_000)).toBe(250);
    expect(easeDuration(0, 5_000)).toBe(1_000);
  });
});

describe('modos de seguimento', () => {
  afterEach(() => useGpsStore.getState().stop());

  it('modo carro liga o seguimento; deixar de seguir desliga o modo carro', () => {
    const st = useGpsStore.getState();
    st.setFollow(false);
    st.setDrive(true);
    expect(useGpsStore.getState()).toMatchObject({ follow: true, drive: true });
    useGpsStore.getState().setDrive(false);
    expect(useGpsStore.getState()).toMatchObject({ follow: true, drive: false });
    useGpsStore.getState().setDrive(true);
    useGpsStore.getState().setFollow(false);
    expect(useGpsStore.getState()).toMatchObject({ follow: false, drive: false });
  });

  it('desligar o GPS desliga o modo carro', () => {
    useGpsStore.getState().setDrive(true);
    useGpsStore.getState().stop();
    expect(useGpsStore.getState().drive).toBe(false);
  });
});

describe('retoma da vigilância ao voltar à aplicação', () => {
  let watches: number;
  let cleared: number;
  let deliver: ((p: unknown) => void) | null;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-17T10:00:00Z'));
    watches = 0;
    cleared = 0;
    deliver = null;
    const geolocation = {
      watchPosition: (ok: (p: unknown) => void) => {
        deliver = ok;
        return ++watches;
      },
      clearWatch: () => void cleared++,
    };
    Object.defineProperty(globalThis, 'navigator', { value: { geolocation }, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', { value: { isSecureContext: true }, configurable: true, writable: true });
  });
  afterEach(() => {
    useGpsStore.getState().stop();
    vi.useRealTimers();
  });

  const emit = () =>
    deliver!({ coords: { longitude: P0[0], latitude: P0[1], accuracy: 5, speed: 0, heading: null, altitude: null, altitudeAccuracy: null }, timestamp: Date.now() });
  const show = () => {
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
  };

  it('sem posições há mais de 10 s, recria a vigilância ao voltar', () => {
    useGpsStore.getState().start();
    emit();
    expect(watches).toBe(1);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(RESUME_STALE_MS + 1_000);
    show();
    expect(watches).toBe(2);
    expect(cleared).toBe(1);
    // a vigilância nova entrega posições normalmente
    emit();
    expect(useGpsStore.getState().status).toBe('ok');
    expect(useGpsStore.getState().updates).toBe(2);
  });

  it('com posições recentes, não mexe na vigilância', () => {
    useGpsStore.getState().start();
    emit();
    vi.advanceTimersByTime(2_000);
    show();
    expect(watches).toBe(1);
  });

  it('com o GPS desligado, não liga nada ao voltar', () => {
    show();
    expect(watches).toBe(0);
  });
});
