/** E15 — comparação de um percurso com uma linha de referência (métricas e leitura de ficheiros). */
import { describe, expect, it } from 'vitest';
import { compareToReference, geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { parseReferenceLine } from '../src/features/track/referenceLine';
import { referenceCsv, referenceSummary } from '../src/features/track/ReferenceBlock';

// referência: 1 km para leste; percurso paralelo com desvios conhecidos (norte)
const A: LonLat = [-8.43, 40.2];
const B = geodesicDestination(A, 90, 1000);
const at = (d: number, off: number) => geodesicDestination(geodesicDestination(A, 90, d), 0, off);

describe('comparação com a referência', () => {
  it('erro médio, mediana, P95, máximo e percentagens', () => {
    const offs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const pts = offs.map((o, i) => at(50 + i * 90, o));
    const r = compareToReference(pts, [A, B])!;
    expect(r.n).toBe(11);
    expect(r.outside).toBe(0);
    expect(r.mean).toBeCloseTo(5, 1);
    expect(r.median).toBeCloseTo(5, 1);
    expect(r.p95).toBeCloseTo(9.5, 1);
    expect(r.max).toBeCloseTo(10, 1);
    // 0, 1 e 2 m (o de 2 m pode medir 2,000001 m): 2 ou 3 de 11
    expect([(100 * 2) / 11, (100 * 3) / 11].some((v) => Math.abs(v - r.within[2]) < 0.01)).toBe(true);
    expect(r.within[5]).toBeGreaterThanOrEqual((100 * 5) / 11);
    expect(r.within[10]).toBeCloseTo(100, 0);
    expect(r.referenceLength).toBeCloseTo(900, 0);
  });

  it('posições para lá das pontas não entram; comprimentos no troço comum', () => {
    const pts = [at(-100, 0), at(-20, 1), at(100, 1), at(500, 1), at(900, 1), at(1100, 1)];
    const r = compareToReference(pts, [A, B])!;
    expect(r.n).toBe(3);
    expect(r.outside).toBe(3);
    expect(r.trackLength).toBeCloseTo(800, 0);
    expect(r.lengthDiffPct).toBeCloseTo(0, 1);
    expect(compareToReference([at(-50, 3)], [A, B])!.n).toBe(0);
    expect(compareToReference(pts, [A])).toBeNull();
  });

  it('resumo e CSV com os mesmos números', () => {
    const r = compareToReference([at(100, 2), at(200, 4)], [A, B])!;
    expect(referenceSummary(r)[1]).toBe('Distância à referência: média 3,0 m · mediana 3,0 m · P95 3,9 m · máximo 4,0 m.');
    const csv = referenceCsv({ name: 'Ida', mode: 'carro', startedAt: '2026-12-16' } as never, 'medição "Bordo"', r);
    expect(csv.split('\r\n')[1]).toContain('"Ida";"carro";"2026-12-16";"medição ""Bordo""";2;0;3,00;3,00;3,90;4,00');
  });
});

describe('ficheiro de referência', () => {
  it('GeoJSON (Feature, MultiLineString), GPX e KML', () => {
    const gj = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: [[[-8.4, 40.2], [-8.39, 40.2]], [[-8.38, 40.2]]] } }] });
    expect(parseReferenceLine(gj, 'ref.geojson')).toEqual([[-8.4, 40.2], [-8.39, 40.2], [-8.38, 40.2]]);
    const gpx = '<?xml version="1.0"?><gpx><trk><trkseg><trkpt lat="40.2" lon="-8.4"><ele>1</ele></trkpt><trkpt lon="-8.39" lat="40.21"/></trkseg></trk></gpx>';
    expect(parseReferenceLine(gpx, 'r.gpx')).toEqual([[-8.4, 40.2], [-8.39, 40.21]]);
    const kml = '<kml><Placemark><LineString><coordinates>-8.4,40.2,0 -8.39,40.2,0</coordinates></LineString></Placemark></kml>';
    expect(parseReferenceLine(kml, 'r.kml')).toEqual([[-8.4, 40.2], [-8.39, 40.2]]);
  });

  it('recusa ficheiros sem linha ou com coordenadas inválidas (nada é corrigido)', () => {
    expect(() => parseReferenceLine('não é json', 'x.txt')).toThrow(/GeoJSON, GPX ou KML/);
    expect(() => parseReferenceLine(JSON.stringify({ type: 'Point', coordinates: [-8.4, 40.2] }))).toThrow(/pelo menos 2 pontos/);
    // coordenadas em PT-TM06 (metros) em vez de graus
    expect(() => parseReferenceLine(JSON.stringify({ type: 'LineString', coordinates: [[-30000, 80000], [-29000, 80000]] }))).toThrow(/WGS84/);
  });
});
