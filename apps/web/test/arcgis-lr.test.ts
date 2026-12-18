/**
 * Comparação RoadMeasure × ArcGIS (operadores reais do ArcGIS Maps SDK, executados em Node)
 * sobre geometria REAL da RRN (A25) com referências de PK FICTÍCIAS.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { polylineLength, type LonLat } from '@roadmeasure/geo';
import { loadArcgisOperators, createRouteLength, pointsAtPk, locateOnRoute, arcgisLengths } from '../src/features/arcgis/lrArcgis';
import { runComparison, type CompareResult } from '../src/features/arcgis/lrCompare';
import { isCalibLine } from '../src/features/pk/roadLines';
import { axisStructure, buildCases } from '../src/features/arcgis/compareCases';

let roadLines: Map<string, LonLat[][]>;
const results: CompareResult[] = [];

beforeAll(async () => {
  await loadArcgisOperators();
  const fc = JSON.parse(readFileSync('apps/web/public/data/rrn.geojson', 'utf8')) as {
    features: { properties: { ref: string; cls: string }; geometry: { type: string; coordinates: unknown } }[];
  };
  roadLines = new Map();
  for (const f of fc.features) {
    if (!isCalibLine(f.properties)) continue;
    const parts = (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) as LonLat[][];
    for (const c of parts) if (c.length > 1) roadLines.set(f.properties.ref, [...(roadLines.get(f.properties.ref) ?? []), c]);
  }
}, 60000);

describe('operadores ArcGIS (sanidade)', () => {
  it('comprimento geodésico do ArcGIS = RoadMeasure; planar PT-TM06 difere por escala da projeção', () => {
    const axis: LonLat[] = [[-8.4, 40.0], [-8.4, 40.01], [-8.39, 40.02]];
    const l = arcgisLengths(axis);
    expect(Math.abs(l.geodetic - polylineLength(axis))).toBeLessThan(0.01);
    expect(Math.abs(l.planarTm06 - l.geodetic) / l.geodetic).toBeLessThan(1e-3);
  });

  it('Create Routes LENGTH + locate along devolvem o ponto da medida', () => {
    const route = createRouteLength([[-8.4, 40.0], [-8.4, 40.01]]);
    const [p] = pointsAtPk(route, route.mMax / 2);
    expect(p[1]).toBeCloseTo(40.005, 4);
    expect(locateOnRoute(route, [-8.3999, 40.005]).offset).toBeGreaterThan(5);
  });
});

describe('comparação dos motores de PK (eixo real A25, referências fictícias)', () => {
  it('casos construídos a partir da geometria real', () => {
    expect(buildCases(roadLines).map((c) => c.id)).toEqual(['crescente', 'decrescente', 'alinhamento', 'sequencia']);
  });

  it('PK crescente: interpolação e projeção concordam (< 0,5 m)', () => {
    const r = runComparison(buildCases(roadLines)[0]);
    results.push(r);
    expect(r.maxPkDiff).toBeLessThan(0.5);
    expect(r.maxPosDiff).toBeLessThan(0.5);
    // fora do intervalo calibrado nenhum dos dois devolve PK
    expect(r.rows.filter((x) => x.check.startsWith('PK de um ponto')).every((x) => x.ok)).toBe(true);
  });

  it('PK decrescente: concordam', () => {
    const r = runComparison(buildCases(roadLines)[1]);
    results.push(r);
    expect(r.rows.find((x) => x.check === 'Sentido da quilometragem')!.a).toBe('decrescente');
    expect(r.maxPkDiff).toBeLessThan(0.5);
    expect(r.maxPosDiff).toBeLessThan(0.5);
  });

  it('alinhamento incompatível: RoadMeasure assinala e não interpola; ArcGIS calibra com escala 2', () => {
    const r = runComparison(buildCases(roadLines)[2]);
    results.push(r);
    expect(r.rows.find((x) => x.check === 'Validação das referências')!.a).toMatch(/mudanca-alinhamento/);
    expect(r.rows.some((x) => !x.ok)).toBe(true);
  });

  it('referência fora de sequência: RoadMeasure exclui-a; ArcGIS produz medidas não monótonas', () => {
    const r = runComparison(buildCases(roadLines)[3]);
    results.push(r);
    expect(r.rows.find((x) => x.check === 'Validação das referências')!.a).toMatch(/fora-de-sequencia/);
    expect(r.rows.some((x) => x.note?.includes('não monótonas') || !x.ok)).toBe(true);
  });

  it('estrutura dos eixos: estradas nacionais fragmentadas em rotundas', () => {
    const s = axisStructure(roadLines, ['A1', 'A25', 'IC2', 'EN1', 'EN10', 'EN125']);
    const en1 = s.find((x) => x.road === 'EN1')!;
    expect(s.find((x) => x.road === 'A25')!.primaryAxes).toBe(1);
    expect(en1.rings).toBeGreaterThan(10);
    expect(en1.primaryAxes).toBeGreaterThan(50);
    mkdirSync('docs/arcgis', { recursive: true });
    writeFileSync('docs/arcgis/comparacao-resultados.json', JSON.stringify({ geradoEm: new Date().toISOString(), estrutura: s, casos: results }, null, 1));
  }, 20_000); // processa a geometria real de 6 estradas (~5 s nesta máquina; o limite por omissão é 5 s)

  it('exporta as entradas para o script ArcGIS Pro (mesmos dados, sem PK oficiais)', () => {
    const cases = buildCases(roadLines);
    mkdirSync('docs/arcgis/entradas', { recursive: true });
    const axes = {
      type: 'FeatureCollection',
      features: cases.map((c) => ({ type: 'Feature', properties: { ROUTE_ID: c.id, ESTRADA: c.road }, geometry: { type: 'LineString', coordinates: c.axis } })),
    };
    writeFileSync('docs/arcgis/entradas/eixos.geojson', JSON.stringify(axes));
    const refs = ['ROUTE_ID,PK_M,LON,LAT,NOTA'];
    const probes = ['ROUTE_ID,PROBE,LON,LAT'];
    const pks = ['ROUTE_ID,PK_M'];
    for (const c of cases) {
      c.pks.forEach((pk) => pks.push(`${c.id},${pk}`));
      c.refs.forEach((r) => refs.push(`${c.id},${r.pk},${r.lonLat[0].toFixed(9)},${r.lonLat[1].toFixed(9)},ficticio-teste`));
      c.probes.forEach((p, i) => probes.push(`${c.id},${i},${p[0].toFixed(9)},${p[1].toFixed(9)}`));
    }
    writeFileSync('docs/arcgis/entradas/referencias.csv', refs.join('\n') + '\n');
    writeFileSync('docs/arcgis/entradas/pontos.csv', probes.join('\n') + '\n');
    writeFileSync('docs/arcgis/entradas/pks.csv', pks.join('\n') + '\n');
    expect(refs.length - 1).toBe(cases.reduce((s, c) => s + c.refs.length, 0));
  });
});
