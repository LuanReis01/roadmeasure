import { describe, expect, it } from 'vitest';
import { csvToFeatures, detectFields, extractPkData, lonLatToPtTm06, parseCsv } from '../src';

describe('CSV', () => {
  it('ponto e vírgula, aspas, BOM e CRLF', () => {
    const t = parseCsv('﻿estrada;pk;obs\r\nA1;"100+000";"tem ; dentro"\r\nA1;100+100;"aspas ""duplas"""\r\n\r\n');
    expect(t.delimiter).toBe(';');
    expect(t.headers).toEqual(['estrada', 'pk', 'obs']);
    expect(t.rows).toEqual([
      ['A1', '100+000', 'tem ; dentro'],
      ['A1', '100+100', 'aspas "duplas"'],
    ]);
  });

  it('vírgula como separador', () => {
    expect(parseCsv('a,b\n1,2').rows).toEqual([['1', '2']]);
  });
});

describe('Deteção de campos', () => {
  it('reconhece nomes comuns em PT e EN', () => {
    expect(detectFields(['Estrada', 'PK', 'Latitude', 'Longitude'])).toEqual({ road: 'Estrada', pk: 'PK', lat: 'Latitude', lon: 'Longitude' });
    expect(detectFields(['roadnumber', 'pk_ini', 'pk_fim'])).toEqual({ road: 'roadnumber', pkStart: 'pk_ini', pkEnd: 'pk_fim' });
    expect(detectFields(['via', 'km', 'X', 'Y'])).toEqual({ road: 'via', pk: 'km', x: 'X', y: 'Y' });
  });
});

describe('Extração de marcos e eixos', () => {
  it('CSV em PT-TM06 → marcos WGS84', () => {
    const xy = lonLatToPtTm06([-8.4, 40.2]);
    const t = parseCsv(`estrada;pk;x;y\nN1;12+300;${xy[0].toFixed(2)};${xy[1].toFixed(2)}\nN1;;1;2\nN1;12+400;abc;2`);
    const m = detectFields(t.headers);
    const { features, issues } = csvToFeatures(t, m);
    expect(issues).toEqual([{ item: 4, message: 'coordenadas em falta ou inválidas' }]);
    const r = extractPkData(features, { mapping: m, pkUnit: 'km' });
    expect(r.markers).toHaveLength(1);
    expect(r.markers[0].road).toBe('EN1');
    expect(r.markers[0].pk).toBe(12300);
    expect(r.markers[0].lonLat[0]).toBeCloseTo(-8.4, 6);
    expect(r.issues.map((i) => i.message)).toEqual(['PK em falta ou inválido', 'sem geometria']);
  });

  it('GeoJSON com eixos (PK inicial/final) e marcos com PK em metros', () => {
    const fc = [
      {
        type: 'Feature' as const,
        properties: { ref: 'A25', pk_ini: 1000, pk_fim: 3000 },
        geometry: { type: 'LineString', coordinates: [[-8, 40.6], [-7.98, 40.6]] },
      },
      { type: 'Feature' as const, properties: { ref: 'A25', pk: 1500 }, geometry: { type: 'Point', coordinates: [-7.99, 40.6] } },
      { type: 'Feature' as const, properties: { ref: 'A25' }, geometry: { type: 'Polygon', coordinates: [] } },
    ];
    const mapping = detectFields(['ref', 'pk', 'pk_ini', 'pk_fim']);
    const r = extractPkData(fc, { mapping, pkUnit: 'm' });
    expect(r.axes).toEqual([expect.objectContaining({ road: 'A25', pkStart: 1000, pkEnd: 3000, coords: [[-8, 40.6], [-7.98, 40.6]] })]);
    expect(r.markers[0].pk).toBe(1500);
    expect(r.issues[0].message).toContain('Polygon');
  });

  it('estrada por defeito quando o ficheiro não a tem', () => {
    const r = extractPkData(
      [{ type: 'Feature', properties: { pk: '5+000' }, geometry: { type: 'Point', coordinates: [-8, 40] } }],
      { mapping: { pk: 'pk' }, pkUnit: 'km', defaultRoad: 'ic 2' },
    );
    expect(r.markers[0].road).toBe('IC2');
  });
});
