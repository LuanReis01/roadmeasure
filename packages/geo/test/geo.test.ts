import { describe, expect, it } from 'vitest';
import {
  bboxOfLines,
  classifyRoadRef,
  formatDms,
  formatDmsComponent,
  lonLatToPtTm06,
  normalizeRoadRef,
  parseCoordinateQuery,
  parseDmsComponent,
  ptTm06ToLonLat,
} from '../src';

describe('PT-TM06 (EPSG:3763)', () => {
  it('a origem da projeção corresponde a (0, 0)', () => {
    // Ponto central: 39°40'05,73"N, 8°07'59,19"W (DGT)
    const [x, y] = lonLatToPtTm06([-8.13310833333333, 39.6682583333333]);
    expect(Math.abs(x)).toBeLessThan(0.001);
    expect(Math.abs(y)).toBeLessThan(0.001);
  });

  it('ida e volta preserva a posição abaixo de 1 mm', () => {
    const pts: [number, number][] = [
      [-9.1393, 38.7223], // Lisboa
      [-8.6291, 41.1579], // Porto
      [-7.9304, 37.0194], // Faro
      [-6.7567, 41.8061], // Bragança
    ];
    for (const p of pts) {
      const [lon, lat] = ptTm06ToLonLat(lonLatToPtTm06(p));
      // 1e-8 graus ≈ 1 mm
      expect(Math.abs(lon - p[0])).toBeLessThan(1e-8);
      expect(Math.abs(lat - p[1])).toBeLessThan(1e-8);
    }
  });

  it('1 km para norte no meridiano central ≈ 1000 m em Y (k = 1)', () => {
    const lon0 = -8.13310833333333;
    const a = lonLatToPtTm06([lon0, 39.6682583333333]);
    // 1 km de arco de meridiano a ~39,7°N ≈ 0,0090063° (raio de curvatura do meridiano GRS80 ≈ 6 361 860 m)
    const b = lonLatToPtTm06([lon0, 39.6682583333333 + 0.0090063]);
    expect(Math.abs(b[1] - a[1] - 1000)).toBeLessThan(0.5);
    expect(Math.abs(b[0] - a[0])).toBeLessThan(0.001);
  });
});

describe('Interpretação de coordenadas', () => {
  it('decimal lat, lon', () => {
    const r = parseCoordinateQuery('40.2033, -8.4103');
    expect(r?.source).toBe('decimal');
    expect(r?.lonLat).toEqual([-8.4103, 40.2033]);
  });

  it('decimal com vírgula decimal e ponto e vírgula', () => {
    const r = parseCoordinateQuery('40,2033; -8,4103');
    expect(r?.lonLat).toEqual([-8.4103, 40.2033]);
  });

  it('decimal separado por espaço', () => {
    expect(parseCoordinateQuery('38.7223 -9.1393')?.lonLat).toEqual([-9.1393, 38.7223]);
  });

  it('troca automaticamente quando a ordem é lon, lat em Portugal', () => {
    const r = parseCoordinateQuery('-9.1393, 38.7223');
    expect(r?.lonLat).toEqual([-9.1393, 38.7223]);
    expect(r?.swapped).toBe(true);
  });

  it('DMS com hemisférios no fim', () => {
    const r = parseCoordinateQuery(`40°12'11.9"N 8°24'37.1"W`);
    expect(r?.source).toBe('dms');
    expect(r!.lonLat[1]).toBeCloseTo(40 + 12 / 60 + 11.9 / 3600, 9);
    expect(r!.lonLat[0]).toBeCloseTo(-(8 + 24 / 60 + 37.1 / 3600), 9);
  });

  it('DMS com hemisfério no início e Oeste em português', () => {
    const r = parseCoordinateQuery('N40 12 11.9 O8 24 37.1');
    expect(r!.lonLat[0]).toBeCloseTo(-(8 + 24 / 60 + 37.1 / 3600), 9);
  });

  it('PT-TM06 explícito', () => {
    const r = parseCoordinateQuery('PT-TM06 0 0');
    expect(r?.source).toBe('pt-tm06');
    expect(r!.lonLat[0]).toBeCloseTo(-8.13310833, 7);
    expect(r!.lonLat[1]).toBeCloseTo(39.66825833, 7);
  });

  it('PT-TM06 implícito por magnitude', () => {
    const xy = lonLatToPtTm06([-9.1393, 38.7223]);
    const r = parseCoordinateQuery(`${xy[0].toFixed(2)}, ${xy[1].toFixed(2)}`);
    expect(r?.source).toBe('pt-tm06');
    expect(r!.lonLat[0]).toBeCloseTo(-9.1393, 6);
  });

  it('rejeita texto e valores fora de alcance', () => {
    expect(parseCoordinateQuery('Coimbra')).toBeNull();
    expect(parseCoordinateQuery('A1')).toBeNull();
    expect(parseCoordinateQuery('95, 10')).toBeNull();
    expect(parseCoordinateQuery('9999999 9999999')).toBeNull();
  });

  it('componente DMS inválida (minutos ≥ 60)', () => {
    expect(parseDmsComponent(`40°75'00"N`)).toBeNull();
  });

  it('formatação DMS', () => {
    expect(formatDmsComponent(40.5, 'lat')).toBe(`40°30'00.0"N`);
    expect(formatDmsComponent(-8.25, 'lon')).toBe(`8°15'00.0"W`);
    expect(formatDms([-8.25, 40.5])).toBe(`40°30'00.0"N 8°15'00.0"W`);
  });
});

describe('Designação de estradas', () => {
  it('normaliza variantes', () => {
    expect(normalizeRoadRef('a 1')).toBe('A1');
    expect(normalizeRoadRef('A-25')).toBe('A25');
    expect(normalizeRoadRef('N1')).toBe('EN1');
    expect(normalizeRoadRef('E.N. 125')).toBe('EN125');
    expect(normalizeRoadRef('en 268-2')).toBe('EN268-2');
    expect(normalizeRoadRef('ip3')).toBe('IP3');
    expect(normalizeRoadRef('IC 19')).toBe('IC19');
    expect(normalizeRoadRef('R2')).toBe('ER2');
    expect(normalizeRoadRef('Coimbra')).toBeNull();
  });

  it('classifica', () => {
    expect(classifyRoadRef('A1')).toBe('A');
    expect(classifyRoadRef('N125')).toBe('EN');
    expect(classifyRoadRef('IC19')).toBe('IC');
    expect(classifyRoadRef('rua x')).toBe('OUTRA');
  });

  it('bbox de linhas', () => {
    expect(
      bboxOfLines([
        { type: 'LineString', coordinates: [[-9, 38], [-8, 39]] },
        { type: 'MultiLineString', coordinates: [[[-10, 37.5], [-8.5, 40]]] },
      ]),
    ).toEqual([-10, 37.5, -8, 40]);
    expect(bboxOfLines([])).toBeNull();
  });
});
