/**
 * Pedido do utilizador (2026-12-22): em "Outras marcações", depois de marcar os pontos no mapa a área
 * aparece com o desenho da marcação escolhida (a Yellow Box fica quadriculada a amarelo).
 */
import './browser-env';
import { geodesicDestination, measure, type LonLat } from '@roadmeasure/geo';
import { describe, expect, it } from 'vitest';
import { addMeasureLayers, markOf, setDraftData, setSavedMeasurements } from '../src/map/measureLayer';
import type { Measurement } from '../src/features/measure/db';
import type { linksByMeasurement } from '../src/features/producao/docRepo';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { PATTERNS, patternLines, patternOf, pxAt22 } from '../src/features/producao/markPattern';
import { categoryOf } from '../src/features/producao/model';
import { createExpression } from '@maplibre/maplibre-gl-style-spec';

const O: LonLat = [-8.2, 39.48];
/** Retângulo de `w` × `h` metros, rodado `turn` graus. */
const box = (w: number, h: number, turn = 0): LonLat[] => {
  const b = geodesicDestination(O, 90 + turn, w);
  return [O, b, geodesicDestination(b, turn, h), geodesicDestination(O, turn, h)];
};
const len = (l: LonLat[]) => measure('linha', l).length;
const painted = (id: string, ring: LonLat[]) => patternLines(PATTERNS[id], ring).reduce((s, l) => s + len(l), 0) * PATTERNS[id].width;

type FC = GeoJSON.FeatureCollection;
const capture = () => {
  let fc: FC = { type: 'FeatureCollection', features: [] };
  const map = { getSource: () => ({ setData: (d: FC) => (fc = d) }) } as unknown as Parameters<typeof setDraftData>[0];
  return { map, get: () => fc };
};
const area = (coords: LonLat[]) => ({ id: 'm1', name: 'Área 1', kind: 'area', coords, multiplier: 1, width: null, route: null, breaks: [], projectId: 'local' }) as unknown as Measurement;
const link = (elementId: string) => new Map([['m1', [{ line: { elementId, measurementId: 'm1' }, doc: {} }]]]) as unknown as ReturnType<typeof linksByMeasurement>;

describe('desenho da marcação dentro da área', () => {
  it('todas as "Outras marcações" que se contornam têm desenho', () => {
    const outras = CATALOG_SEED.filter((c) => categoryOf(c) === 'outras' && c.unit === 'm²').map((c) => c.id);
    expect(outras.sort()).toEqual(Object.keys(PATTERNS).sort());
  });

  it('Yellow Box: duas famílias de diagonais amarelas a 2,00 m, dentro do contorno', () => {
    const ring = box(10, 10);
    const lines = patternLines(PATTERNS['man-yellow-box'], ring);
    // diagonal de 14,14 m ÷ 2,00 m: 7 ou 8 traços em cada sentido
    expect(lines.length).toBeGreaterThanOrEqual(14);
    expect(lines.length).toBeLessThanOrEqual(16);
    const [w, e, s, n] = [Math.min(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[0])), Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[1]))];
    for (const p of lines.flat()) {
      expect(p[0]).toBeGreaterThan(w - 1e-8);
      expect(p[0]).toBeLessThan(e + 1e-8);
      expect(p[1]).toBeGreaterThan(s - 1e-8);
      expect(p[1]).toBeLessThan(n + 1e-8);
    }
    expect(PATTERNS['man-yellow-box'].ink).toBe('#f5c518');
  });

  it('à escala: a tinta desenhada ocupa a proporção das cotas, com qualquer rotação da área', () => {
    for (const turn of [0, 20, 73]) {
      const ring = box(60, 40, turn);
      expect(painted('man-raias-030', ring) / 2400).toBeCloseTo(0.3 / 1.3, 1);
      expect(painted('man-raias-050', ring) / 2400).toBeCloseTo(0.5 / 1.5, 1);
      expect(painted('man-yellow-box', ring) / 2400).toBeCloseTo((2 * 0.15) / 2, 1);
    }
  });

  it('contorno em L: os traços não atravessam o canto que falta', () => {
    const at = (x: number, y: number) => geodesicDestination(geodesicDestination(O, 90, x), 0, y);
    const ring = [at(0, 0), at(30, 0), at(30, 10), at(10, 10), at(10, 30), at(0, 30)];
    expect(painted('man-raias-050', ring) / 500).toBeCloseTo(1 / 3, 1);
    const corner = at(20, 20);
    for (const [a, b] of patternLines(PATTERNS['man-raias-050'], ring)) expect(len([[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], corner])).toBeGreaterThan(7);
  });

  it('sem área, ou com uma área enorme por engano, não desenha traços', () => {
    expect(patternLines(PATTERNS['man-yellow-box'], [O, O, O])).toEqual([]);
    expect(patternLines(PATTERNS['man-yellow-box'], [O, geodesicDestination(O, 90, 5)])).toEqual([]);
    expect(patternLines(PATTERNS['man-yellow-box'], box(20000, 20000))).toEqual([]);
    expect(patternOf('constructor')).toBeNull();
  });

  it('a largura do traço no mapa é a do terreno', () => {
    // no equador, com mosaicos de 512, o mundo tem 512 × 2^22 píxeis no zoom 22
    expect(pxAt22(40075016.686, 0)).toBeCloseTo(512 * 2 ** 22, 0);
    expect(pxAt22(0.15, 39.5)).toBeGreaterThan(pxAt22(0.15, 0));
  });
});

describe('no mapa', () => {
  it('enquanto se marca: aparece a partir do 3.º ponto e muda com a marcação', () => {
    const { map, get } = capture();
    const kinds = () => get().features.map((f) => f.properties!.kind as string);
    const draft = (n: number) => ({ kind: 'area', coords: box(10, 10).slice(0, n), selected: null, editingId: null, gpsAccuracy: null }) as unknown as Parameters<typeof setDraftData>[1];
    setDraftData(map, draft(2), null, undefined, 'man-yellow-box');
    expect(kinds()).not.toContain('hatch');
    setDraftData(map, draft(4), null, undefined, 'man-yellow-box');
    expect(kinds()).toContain('hatch');
    expect(get().features.find((f) => f.properties!.kind === 'shape')!.properties).toMatchObject({ ink: '#f5c518', hatched: true });
    // só medir: como antes
    setDraftData(map, draft(4), null, undefined, null);
    expect(kinds()).not.toContain('hatch');
    expect(get().features.find((f) => f.properties!.kind === 'shape')!.properties).toEqual({ kind: 'shape' });
  });

  it('depois de guardada: o desenho é o da marcação que está na folha, e sai com ela', () => {
    const { map, get } = capture();
    const show = (paint?: ReturnType<typeof linksByMeasurement>) => {
      setSavedMeasurements(map, [area(box(10, 10))], null, null, paint);
      return { hatch: get().features.filter((f) => f.properties!.mark === 'hatch'), area: get().features.find((f) => f.geometry.type === 'Polygon')!.properties! };
    };
    const yb = show(link('man-yellow-box'));
    expect(yb.hatch).toHaveLength(1);
    expect(yb.hatch[0].properties).not.toHaveProperty('label');
    expect(yb.area.ink).toBe('#f5c518');
    expect(show(link('man-raias-050')).area.ink).toBe('#ffffff');
    // "realmente pintada": o contorno é a própria tinta, fica cheio
    const real = show(link('man-raias-real'));
    expect(real.hatch).toHaveLength(0);
    expect(real.area).toMatchObject({ ink: '#ffffff', hatched: false });
    for (const none of [undefined, link('man-ciclistas')]) {
      expect(show(none).hatch).toHaveLength(0);
      expect(show(none).area).not.toHaveProperty('ink');
    }
    expect(markOf(link('man-raias-030'), 'm1')).toBe('man-raias-030');
    expect(markOf(link('man-raias-030'), 'outra')).toBeNull();
  });

  it('as expressões das camadas são válidas, com e sem desenho', () => {
    const layers: { id: string; type: string; paint: Record<string, unknown> }[] = [];
    addMeasureLayers({ getSource: () => undefined, addSource: () => {}, addLayer: (l: never) => layers.push(l) } as unknown as Parameters<typeof addMeasureLayers>[0]);
    const by = (id: string) => layers.find((l) => l.id === id)!;
    const value = (expr: unknown, zoom: number, properties: Record<string, unknown>) => {
      const e = createExpression(expr as never);
      if (e.result === 'error') throw new Error(e.value.map((x) => x.message).join('; '));
      return e.value.evaluateWithoutErrorHandling({ zoom } as never, { type: 'Polygon', properties } as never) as unknown;
    };
    for (const [id, color, opacity] of [['measure-saved-fill', '#facc15', 0.25], ['measure-draft-fill', '#f43f5e', 0.15]] as const)
      for (const zoom of [12, 16.7, 17, 20]) {
        // só medir: a mesma cor e a mesma transparência de sempre
        expect(value(by(id).paint['fill-opacity'], zoom, { selected: false })).toBeCloseTo(opacity, 6);
        expect(String(value(by(id).paint['fill-color'], zoom, { selected: false }))).toBe(String(value(['to-color', color], zoom, {})));
      }
    const fill = by('measure-saved-fill').paint;
    const yb = { selected: false, ink: '#f5c518', hatched: true };
    expect(String(value(fill['fill-color'], 14, yb))).toBe(String(value(['to-color', '#f5c518'], 14, {})));
    expect(String(value(fill['fill-color'], 19, yb))).toBe(String(value(['to-color', '#1f2937'], 19, {})));
    // 0,15 m no zoom 20, a 39,5° N: perto de 2,6 píxeis; mais longe nunca desaparece
    const w = { ink: '#f5c518', w: pxAt22(0.15, 39.5) };
    const width = by('measure-saved-hatch').paint['line-width'];
    expect(value(width, 20, w)).toBeCloseTo(pxAt22(0.15, 39.5) / 4, 3);
    expect(value(width, 17, w)).toBe(1.2);
    // o desenho fica por cima do enchimento e por baixo do contorno
    const order = layers.map((l) => l.id);
    expect(order.indexOf('measure-saved-hatch')).toBeGreaterThan(order.indexOf('measure-saved-fill'));
    expect(order.indexOf('measure-saved-hatch')).toBeLessThan(order.indexOf('measure-saved-line'));
  });
});
