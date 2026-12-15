/**
 * Medição por pontos (2 pontos, geodésica) e percurso GPS (filtros e soma dos segmentos válidos).
 * Posições SIMULADAS (geradas com geodesicDestination) — não são dados de campo.
 */
import { describe, expect, it } from 'vitest';
import {
  TRACK_PRESETS,
  TrackFilter,
  buildTrackGeometry,
  filterTrack,
  geodesicDestination,
  geodesicDistance,
  isValidFix,
  measure,
  NO_FIX_S,
  noFixPeriods,
  recordingState,
  sanitizeFix,
  polylineLength,
  type LonLat,
  type RawFix,
  type TrackPoint,
} from '../src';

describe('medição por pontos (distância entre 2 pontos)', () => {
  it('1° de longitude no equador = 111 319,491 m (WGS84)', () => {
    const r = measure('distancia', [[0, 0], [1, 0]]);
    expect(r.errors).toEqual([]);
    expect(r.length).toBeCloseTo(111319.491, 2);
  });
  it('1° de latitude a partir do equador = 110 574,389 m (WGS84)', () => {
    expect(measure('distancia', [[0, 0], [0, 1]]).length).toBeCloseTo(110574.389, 2);
  });
  it('é simétrica e igual a geodesicDistance', () => {
    const a: LonLat = [-9.1393, 38.7223]; // Lisboa
    const b: LonLat = [-8.6291, 41.1579]; // Porto
    const d = measure('distancia', [a, b]).length;
    expect(d).toBeCloseTo(measure('distancia', [b, a]).length, 6);
    expect(d).toBeCloseTo(geodesicDistance(a, b), 9);
    expect(d).toBeGreaterThan(270000);
    expect(d).toBeLessThan(280000);
  });
  it('exige exatamente 2 pontos', () => {
    expect(measure('distancia', [[0, 0]]).errors.length).toBe(1);
    expect(measure('distancia', [[0, 0], [0, 1], [1, 1]]).errors.length).toBe(1);
  });
});

/** Arco de circunferência simulado: `n` pontos espaçados de `step` m, a rodar `turn`° por passo. */
function arc(start: LonLat, n: number, step: number, turn: number, az0 = 0): LonLat[] {
  const pts: LonLat[] = [start];
  let az = az0;
  for (let i = 1; i < n; i++) {
    pts.push(geodesicDestination(pts[i - 1], az, step));
    az += turn;
  }
  return pts;
}
const fixesFrom = (pts: LonLat[], t0 = 0, dtS = 1, acc = 4, speed: number | null = 1.4): RawFix[] =>
  pts.map((p, i) => ({ t: t0 + i * dtS * 1000, lon: p[0], lat: p[1], acc, speed, heading: null, alt: null }));

describe('percurso: soma dos segmentos', () => {
  const curve = arc([-8.4, 40.2], 61, 5, 3); // 60 segmentos de 5 m em curva (180°)
  it('curva = soma dos segmentos (≈ 300 m) e maior do que a reta início–fim', () => {
    const r = measure('percurso', curve);
    expect(r.length).toBeCloseTo(300, 3);
    expect(r.length).toBeCloseTo(polylineLength(curve), 9);
    expect(r.length).toBeGreaterThan(geodesicDistance(curve[0], curve[curve.length - 1]) * 1.4);
  });
  it('segmentos marcados como quebra não são contados', () => {
    const r = measure('percurso', curve, [10, 20]);
    expect(r.length).toBeCloseTo(290, 3);
    expect(r.excludedLength).toBeCloseTo(10, 3);
  });
});

describe('filtros do percurso GPS', () => {
  const walk = TRACK_PRESETS.pe;
  const line = arc([-8.4, 40.2], 21, 1.4, 0, 90); // 20 s a 1,4 m/s para leste

  it('aceita uma caminhada normal (1 ponto por s, 1,4 m) — distância mínima 2 m filtra pontos alternados', () => {
    const d = filterTrack(fixesFrom(line).map((f) => ({ ...f, part: 0 })), walk);
    expect(d[0].status).toBe('ok');
    const ok = d.filter((x) => x.status === 'ok').length;
    expect(ok).toBeGreaterThanOrEqual(10);
    expect(d.filter((x) => x.status === 'rejeitado').every((x) => x.reason === 'proximo')).toBe(true);
  });

  it('rejeita pontos imprecisos e duplicados', () => {
    const fx = fixesFrom(arc([-8.4, 40.2], 4, 3, 0, 90));
    const seq: RawFix[] = [fx[0], { ...fx[1], acc: 40 }, { ...fx[0], t: fx[0].t }, fx[2], { ...fx[2], t: fx[2].t + 1000 }, fx[3]];
    const flt = new TrackFilter(walk);
    const reasons = seq.map((f) => flt.push(f)[0].decision.reason);
    expect(reasons).toEqual([null, 'impreciso', 'duplicado', null, 'duplicado', null]);
  });

  it('rejeita o ruído do GPS parado (velocidade ~0)', () => {
    const p: LonLat = [-8.4, 40.2];
    const jitter = [0, 3, 1, 4, 2].map((d, i) => geodesicDestination(p, i * 72, d));
    const fx = fixesFrom(jitter, 0, 1, 5, 0);
    const d = filterTrack(fx.map((f) => ({ ...f, part: 0 })), walk);
    expect(d.filter((x) => x.status === 'ok')).toHaveLength(1);
    expect(d.slice(1).every((x) => x.reason === 'parado' || x.reason === 'proximo')).toBe(true);
  });

  it('salto isolado (outlier a 200 m) é rejeitado e não conta', () => {
    const pts = arc([-8.4, 40.2], 10, 3, 0, 90);
    const fx = fixesFrom(pts);
    fx[5] = { ...fx[5], ...(() => { const q = geodesicDestination(pts[5], 0, 200); return { lon: q[0], lat: q[1] }; })() };
    const d = filterTrack(fx.map((f) => ({ ...f, part: 0 })), walk);
    expect(d[5]).toMatchObject({ status: 'rejeitado', reason: 'salto' });
    const pts2 = fx.map((f, i) => ({ ...f, part: 0, seq: i, ...d[i], excluded: null, manual: null, orig: null }) as TrackPoint);
    const g = buildTrackGeometry(pts2);
    // 10 pontos numa reta, 3 m entre si: 27 m (o ponto 5 é saltado; 4 → 6 mede 6 m)
    expect(measure('percurso', g.coords, g.breaks).length).toBeCloseTo(27, 1);
    expect(g.coords).toHaveLength(9);
  });

  it('deslocação real após salto é confirmada por 3 posições coerentes e fica como lacuna', () => {
    const a = arc([-8.4, 40.2], 5, 3, 0, 90);
    const b = arc(geodesicDestination(a[4], 0, 500), 5, 3, 0, 90);
    const fx = [...fixesFrom(a, 0), ...fixesFrom(b, 5000)];
    const d = filterTrack(fx.map((f) => ({ ...f, part: 0 })), walk);
    expect(d[5]).toMatchObject({ status: 'ok', gap: true });
    expect(d[6].status).toBe('ok');
    expect(d[7].status).toBe('ok');
    const pts = fx.map((f, i) => ({ ...f, part: 0, seq: i, ...d[i], excluded: null, manual: null, orig: null }) as TrackPoint);
    const g = buildTrackGeometry(pts);
    expect(g.breakKinds).toEqual(['lacuna']);
    expect(measure('percurso', g.coords, g.breaks).length).toBeCloseTo(12 + 12, 1);
  });

  it('perda de sinal (> 30 s a pé) abre uma lacuna, que pode ser contabilizada', () => {
    const pts = arc([-8.4, 40.2], 6, 3, 0, 90);
    const fx = fixesFrom(pts);
    for (let i = 3; i < 6; i++) fx[i] = { ...fx[i], t: fx[i].t + 60000 };
    const d = filterTrack(fx.map((f) => ({ ...f, part: 0 })), walk);
    expect(d[3]).toMatchObject({ status: 'ok', gap: true });
    const tp = fx.map((f, i) => ({ ...f, part: 0, seq: i, ...d[i], excluded: null, manual: null, orig: null }) as TrackPoint);
    expect(measure('percurso', ...geomArgs(buildTrackGeometry(tp))).length).toBeCloseTo(12, 1);
    expect(measure('percurso', ...geomArgs(buildTrackGeometry(tp, true))).length).toBeCloseTo(15, 1);
  });

  it('pausa: o deslocamento durante a pausa não é contado', () => {
    const a = arc([-8.4, 40.2], 5, 3, 0, 90);
    const b = arc(geodesicDestination(a[4], 90, 1000), 5, 3, 0, 90); // 1 km percorrido em pausa
    const fx = [...fixesFrom(a, 0).map((f) => ({ ...f, part: 0 })), ...fixesFrom(b, 60000).map((f) => ({ ...f, part: 1 }))];
    const d = filterTrack(fx, walk);
    expect(d.every((x) => x.status === 'ok')).toBe(true);
    const tp = fx.map((f, i) => ({ ...f, seq: i, ...d[i], excluded: null, manual: null, orig: null }) as TrackPoint);
    const g = buildTrackGeometry(tp, true);
    expect(g.breakKinds).toEqual(['pausa']);
    expect(measure('percurso', g.coords, g.breaks).length).toBeCloseTo(24, 1);
  });
});

describe('revisão manual', () => {
  const pts = arc([-8.4, 40.2], 6, 3, 0, 90);
  const base = (): TrackPoint[] => fixesFrom(pts).map((f, i) => ({ ...f, part: 0, seq: i, status: 'ok', reason: null, gap: false, excluded: null, manual: null, orig: null }));
  it('excluir um ponto intermédio numa reta mantém a distância; incluir à força um rejeitado conta', () => {
    const p = base();
    p[2].excluded = true;
    expect(measure('percurso', ...geomArgs(buildTrackGeometry(p))).length).toBeCloseTo(15, 1);
    const q = base();
    q[5] = { ...q[5], status: 'rejeitado', reason: 'impreciso' };
    expect(measure('percurso', ...geomArgs(buildTrackGeometry(q))).length).toBeCloseTo(12, 1);
    q[5].excluded = false;
    expect(measure('percurso', ...geomArgs(buildTrackGeometry(q))).length).toBeCloseTo(15, 1);
  });
  it('uma lacuna num ponto excluído passa para o ponto seguinte', () => {
    const p = base();
    p[3].gap = true;
    p[3].excluded = true;
    const g = buildTrackGeometry(p);
    expect(g.breakKinds).toEqual(['lacuna']);
    expect(g.seqs[g.breaks[0]]).toBe(4);
  });
  it('ponto acrescentado entra pela ordem (seq intermédio)', () => {
    const p = base();
    const extra = geodesicDestination(pts[2], 0, 4);
    p.push({ ...p[2], seq: 2.5, lon: extra[0], lat: extra[1], manual: 'adicionado' });
    const g = buildTrackGeometry(p);
    expect(g.seqs).toEqual([0, 1, 2, 2.5, 3, 4, 5]);
    expect(measure('percurso', g.coords, g.breaks).length).toBeGreaterThan(15);
  });
});

function geomArgs(g: { coords: LonLat[]; breaks: number[] }): [LonLat[], number[]] {
  return [g.coords, g.breaks];
}

describe('integridade das posições GPS (E1)', () => {
  const walk = TRACK_PRESETS.pe;
  const line = arc([-8.4, 40.2], 8, 3, 0, 90); // 3 m por s para leste
  const reasons = (seq: RawFix[], opts = walk) => {
    const flt = new TrackFilter(opts);
    return seq.map((f) => flt.push(f)[0].decision);
  };

  it('isValidFix: rejeita NaN, fora de gama, 0,0 exato e precisão negativa', () => {
    const ok: RawFix = { t: 1, lon: -8.4, lat: 40.2, acc: 5, speed: null, heading: null, alt: null };
    expect(isValidFix(ok)).toBe(true);
    for (const bad of [{ lon: NaN }, { lat: Infinity }, { lat: 91 }, { lon: -181 }, { lon: 0, lat: 0 }, { acc: -1 }, { acc: NaN }, { t: NaN }])
      expect(isValidFix({ ...ok, ...bad })).toBe(false);
  });

  it('posições inválidas ficam rejeitadas com o motivo "invalido" e não interrompem o percurso', () => {
    const fx = fixesFrom(line, 0, 1, 4, 1.4);
    const d = reasons([fx[0], { ...fx[1], lat: NaN }, { ...fx[2], lon: 0, lat: 0 }, fx[3]]);
    expect(d.map((x) => x.reason)).toEqual([null, 'invalido', 'invalido', null]);
    expect(d[3].gap).toBe(false);
  });

  it('posição entregue com atraso (> 10 s) é "desatualizado"; atraso normal é aceite', () => {
    const fx = fixesFrom(line, 1_000_000, 1, 4, 1.4).map((f) => ({ ...f, rx: f.t + 300 }));
    const stale = { ...fx[2], rx: fx[2].t + 25_000 };
    const d = reasons([fx[0], fx[1], stale, fx[3]]);
    expect(d.map((x) => x.reason)).toEqual([null, null, 'desatualizado', null]);
  });

  it('relógio do aparelho desacertado (+60 s) não rejeita as posições (compara com o menor atraso)', () => {
    const fx = fixesFrom(line, 1_000_000, 1, 4, 1.4).map((f) => ({ ...f, rx: f.t + 60_000 }));
    const d = reasons(fx);
    // a 1.ª posição parece antiga (não há referência); as seguintes são aceites
    expect(d[0].reason).toBe('desatualizado');
    expect(d.slice(1).every((x) => x.status === 'ok' || x.reason === 'proximo')).toBe(true);
    expect(d.slice(1).some((x) => x.reason === 'desatualizado')).toBe(false);
  });

  it('percursos antigos (sem maxAge ou sem hora de receção) não mudam', () => {
    const { maxAge: _m, ...old } = walk;
    const fx = fixesFrom(line, 1_000_000, 1, 4, 1.4).map((f) => ({ ...f, rx: f.t + 99_000 }));
    expect(reasons(fx, old).every((x) => x.reason !== 'desatualizado')).toBe(true);
    expect(reasons(fixesFrom(line, 0, 1, 4, 1.4)).every((x) => x.reason !== 'desatualizado')).toBe(true);
  });

  it('regresso do segundo plano: a 1.ª posição aceite abre uma lacuna (não contada)', () => {
    const fx = fixesFrom(line, 0, 1, 4, 1.4);
    // ausência curta (5 s, abaixo de gapTime) — sem a marca seria contada em linha reta
    const back = { ...fx[6], t: fx[2].t + 5000, resumed: true };
    const d = reasons([fx[0], fx[1], fx[2], back]);
    expect(d[3]).toMatchObject({ status: 'ok', gap: true });
    const pts = [fx[0], fx[1], fx[2], back].map((f, k) => ({ ...f, ...d[k], seq: k, part: 0, excluded: null, manual: null, orig: null }) as TrackPoint);
    const g = buildTrackGeometry(pts);
    expect(g.breakKinds).toEqual(['lacuna']);
  });

  it('marca de regresso numa posição imprecisa passa para a seguinte aceite', () => {
    const fx = fixesFrom(line, 0, 1, 4, 1.4);
    const d = reasons([fx[0], fx[1], { ...fx[2], acc: 50, resumed: true }, fx[3], fx[4]]);
    expect(d.map((x) => x.reason)).toEqual([null, null, 'impreciso', null, null]);
    expect(d[3].gap).toBe(true);
    expect(d[4].gap).toBe(false);
  });

  it('o recálculo (filterTrack) reproduz as mesmas decisões a partir dos dados gravados', () => {
    const fx = fixesFrom(line, 1_000_000, 1, 4, 1.4).map((f) => ({ ...f, rx: f.t + 200 }));
    const seq = [fx[0], fx[1], { ...fx[2], rx: fx[2].t + 30_000 }, { ...fx[5], resumed: true }, fx[6], fx[7]];
    const live = reasons(seq);
    expect(filterTrack(seq.map((f) => ({ ...f, part: 0 })), walk)).toEqual(live);
  });
});

describe('E1b: velocidade, rumo e altitude; estado da gravação; períodos sem posições', () => {
  const walk = TRACK_PRESETS.pe;
  const line = arc([-8.4, 40.2], 10, 3, 0, 90); // 3 m por s para leste
  const base = (k: number): RawFix => ({ ...fixesFrom(line, 0, 1, 4, 3)[k], heading: 90, alt: 120, altAcc: 5 });

  it('sanitizeFix: valores válidos ficam iguais; inválidos passam a null com aviso (o recebido não muda)', () => {
    const f = base(0);
    expect(sanitizeFix(f)).toEqual({ fix: f, flags: [] });
    const bad = { ...f, speed: -1, heading: 400, alt: NaN, altAcc: -2 };
    const r = sanitizeFix(bad);
    expect(r.flags).toEqual(['velocidade-invalida', 'rumo-invalido', 'altitude-invalida', 'precisao-altitude-invalida']);
    expect(r.fix).toMatchObject({ speed: null, heading: null, alt: null, altAcc: null, lon: f.lon, lat: f.lat });
    expect(bad).toMatchObject({ speed: -1, heading: 400 }); // original intacto
    for (const speed of [NaN, Infinity, 101]) expect(sanitizeFix({ ...f, speed }).flags).toEqual(['velocidade-invalida']);
    expect(sanitizeFix({ ...f, alt: 6000 }).flags).toEqual(['altitude-invalida']);
    expect(sanitizeFix({ ...f, heading: 360, speed: 0, alt: -10 }).flags).toEqual([]);
  });

  it('valores auxiliares inválidos NÃO rejeitam posições válidas: as decisões são as mesmas, com avisos', () => {
    const clean = Array.from({ length: 6 }, (_, k) => base(k));
    const dirty = clean.map((f, k) => (k % 2 ? { ...f, speed: -5, heading: NaN, alt: 99999 } : f));
    const a = new TrackFilter(walk);
    const b = new TrackFilter(walk);
    const da = clean.map((f) => a.push(f)[0].decision);
    const db = dirty.map((f) => b.push(f)[0].decision);
    expect(db.map((d) => [d.status, d.reason, d.gap])).toEqual(da.map((d) => [d.status, d.reason, d.gap]));
    expect(db[1].flags).toEqual(['velocidade-invalida', 'rumo-invalido', 'altitude-invalida']);
    expect(db[0].flags).toBeUndefined();
  });

  it('velocidade declarada 0 a andar 30 m/s não faz a posição passar por "parado"; fica o aviso de incoerência', () => {
    const fx = fixesFrom(arc([-8.4, 40.2], 4, 30, 0, 90), 0, 1, 4, 0);
    const flt = new TrackFilter(TRACK_PRESETS.carro);
    const d = fx.map((f) => flt.push(f)[0].decision);
    expect(d.every((x) => x.status === 'ok')).toBe(true);
    expect(d[1].flags).toEqual(['velocidade-incoerente']);
  });

  it('ruído normal (velocidade declarada ≈ deslocamento) não gera avisos', () => {
    const d = filterTrack(fixesFrom(line, 0, 1, 4, 3).map((f) => ({ ...f, part: 0 })), walk);
    expect(d.every((x) => !x.flags)).toBe(true);
  });

  it('avisos mantêm-se quando um salto é confirmado (decisões revistas)', () => {
    const fx = fixesFrom(arc([-8.4, 40.2], 3, 1.4, 0, 90), 0, 1, 4, 1.4);
    const far = arc(geodesicDestination([fx[2].lon, fx[2].lat], 90, 500), 3, 1.4, 0, 90);
    const jumps = fixesFrom(far, 3000, 1, 4, 1.4).map((f, k) => (k === 0 ? { ...f, heading: -1 } : f));
    const out = filterTrack([...fx, ...jumps].map((f) => ({ ...f, part: 0 })), walk);
    expect(out[3]).toMatchObject({ status: 'ok', gap: true, flags: ['rumo-invalido'] });
  });

  it('recordingState: "a gravar" só com posições recentes; "sem posições" depois de NO_FIX_S ou com o GPS em erro', () => {
    const since = 1_000_000;
    expect(recordingState('gravando', since + 2000, since, since + 5000)).toMatchObject({ state: 'gravando' });
    expect(recordingState('gravando', since + 2000, since, since + 2000 + (NO_FIX_S + 1) * 1000)).toMatchObject({ state: 'sem-posicoes', silentS: NO_FIX_S + 1 });
    // nenhuma posição desde o início
    expect(recordingState('gravando', null, since, since + 4000).state).toBe('gravando');
    expect(recordingState('gravando', null, since, since + 15000).state).toBe('sem-posicoes');
    // posição anterior à retoma não conta como recente
    expect(recordingState('gravando', since - 60_000, since, since + 3000)).toMatchObject({ state: 'gravando', silentS: 3 });
    expect(recordingState('gravando', since + 1000, since, since + 2000, false).state).toBe('sem-posicoes');
    expect(recordingState('pausado', null, since, since + 99_000).state).toBe('pausado');
  });

  it('noFixPeriods: regista intervalos sem posições dentro de cada parte (não as pausas nem os pontos acrescentados)', () => {
    const p = (seq: number, part: number, t: number, extra: Partial<TrackPoint> = {}) => ({ seq, part, t, rx: t + 300, manual: null, ...extra }) as TrackPoint;
    const pts = [p(0, 0, 0), p(1, 0, 1000), p(2, 0, 26_000), p(2.5, 0, 13_000, { manual: 'adicionado' }), p(3, 1, 200_000), p(4, 1, 201_000)];
    const r = noFixPeriods(pts);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ from: 1300, to: 26_300, seconds: 25 });
  });
});
