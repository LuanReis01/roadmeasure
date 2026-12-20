/** Sobre a fotografia aérea ficam os nomes; as linhas das estradas saem ao aproximar, para não tapar a pintura. */
import { describe, expect, it } from 'vitest';
import { createExpression, featureFilter, latest } from '@maplibre/maplibre-gl-style-spec';
import { ORTHO_TILE_MIN_ZOOM, isHybridOverlayLayer } from '../src/map/basemaps';
import { isRoadShield, isStreetName, lineOpacity, osmRef, setLinesOverPhoto, shieldFilter, streetNamePaint } from '../src/map/overPhoto';
import { ORTHO_HARD_MIN_ZOOM } from '../src/features/measure/orthoMeasure';

/** valor de uma propriedade a um dado zoom, calculado pelo próprio MapLibre */
const at = (prop: string, type: 'paint_line' | 'paint_symbol', v: unknown, zoom: number) => {
  if (!Array.isArray(v)) return v;
  const e = createExpression(v, (latest as never)[type][prop]);
  if (e.result !== 'success') throw new Error(JSON.stringify(e.value));
  return e.value.evaluate({ zoom } as never);
};

describe('linhas', () => {
  it('no Híbrido só ficam nomes e placas do mapa base', () => {
    for (const id of ['road_secondary_tertiary', 'road_trunk_primary', 'bridge_motorway', 'tunnel_link']) expect(isHybridOverlayLayer(id, 'line'), id).toBe(false);
    for (const id of ['highway-name-minor', 'highway-shield-non-us', 'label_town']) expect(isHybridOverlayLayer(id, 'symbol'), id).toBe(true);
    expect(isHybridOverlayLayer('poi_r1', 'symbol')).toBe(false);
  });

  it('a rede nacional vê-se de longe e já não existe quando se pode medir', () => {
    const op = (id: string, photo: boolean, z: number) => at('line-opacity', 'paint_line', lineOpacity(id, photo), z);
    for (const id of ['rrn-line', 'rrn-casing', 'pk-calib-line']) {
      expect(op(id, true, ORTHO_HARD_MIN_ZOOM), id).toBe(0);
      expect(op(id, true, 19), id).toBe(0);
      expect(op(id, true, ORTHO_TILE_MIN_ZOOM), id).toBe(op(id, false, 19));
      expect(op(id, false, 19) as number, id).toBeGreaterThan(0.5); // no modo Mapa nada muda
    }
    expect(op('rrn-highlight', true, 18)).toBe(0.35); // a estrada escolhida continua marcada
  });

  it('só mexe nas camadas que existem', () => {
    const set: string[] = [];
    setLinesOverPhoto({ getLayer: (id: string) => (id === 'rrn-line' ? {} : undefined), setPaintProperty: (id: string) => set.push(id) } as never, true);
    expect(set).toEqual(['rrn-line']);
  });
});

describe('nomes', () => {
  it('brancos com contorno escuro sobre a fotografia; no mapa, como no estilo', () => {
    const style = { 'text-color': '#666', 'text-halo-blur': 0.5, 'text-halo-width': 1 };
    const colour = (photo: boolean, z: number) => String(at('text-color', 'paint_symbol', Object.fromEntries(streetNamePaint(style, photo, 14))['text-color'], z));
    expect(colour(true, 17)).toBe(colour(true, 14));
    expect(colour(true, 17)).not.toBe(colour(true, 13)); // antes da fotografia vê-se o mapa
    expect(colour(false, 17)).toBe('#666');
    for (const [k, v] of streetNamePaint(style, true, 14)) expect(() => at(k, 'paint_symbol', v, 17)).not.toThrow();
    expect(['highway-name-path', 'highway-name-major', 'highway-shield-non-us'].map(isStreetName)).toEqual([true, true, false]);
  });

  it('a placa do mapa base só sai às estradas que já têm etiqueta da rede nacional', () => {
    expect(['ER1-7', 'A13-1', 'IC2', 'EN1', 'Acesso IC1', 'Segunda Circular'].map(osmRef)).toEqual(['ER 1-7', 'A 13-1', 'IC 2', 'EN 1', null, null]);
    expect(['road_shield_us', 'highway-shield-non-us', 'label_town'].map(isRoadShield)).toEqual([true, true, false]);
    const original = ['<=', ['get', 'ref_length'], 6] as never;
    const f = featureFilter(shieldFilter(original, ['ER1-7', 'ER1-7', 'EN1', 'Acesso IC1']) as never);
    const shown = (ref: string, n = ref.length) => f.filter({ zoom: 17 } as never, { type: 2, properties: { ref, ref_length: n } } as never);
    expect(['ER 1-7', 'EN 1', 'EM 530', 'CM 101', 'IC 2'].map((r) => shown(r))).toEqual([false, false, true, true, true]);
    expect(shown('EM 530', 9)).toBe(false); // o filtro do estilo mantém-se
    expect(shieldFilter(original, [])).toBe(original); // rede nacional desligada: voltam todas
  });
});
