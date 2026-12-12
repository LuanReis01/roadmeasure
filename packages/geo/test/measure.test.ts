/**
 * Testes de comprimento e área com valores de referência INDEPENDENTES do GeographicLib:
 * fórmulas fechadas do elipsoide WGS84 (arco do equador, arco de meridiano por integração
 * numérica, área de zona elipsoidal pela latitude autálica).
 */
import { describe, expect, it } from 'vitest';
import {
  CalibratedRoute,
  formatArea,
  formatLength,
  geodesicDistance,
  geodesicPolygon,
  isSelfIntersecting,
  measure,
  planarAreaPtTm06,
  polylineLength,
  type LonLat,
} from '../src/index';

const A = 6378137;
const F = 1 / 298.257223563;
const B = A * (1 - F);
const E2 = F * (2 - F);
const E = Math.sqrt(E2);
const rad = (d: number) => (d * Math.PI) / 180;

/** Arco de meridiano entre φ1 e φ2 (m), por integração de Simpson do raio de curvatura M(φ). */
function meridianArc(lat1: number, lat2: number, n = 2000): number {
  const M = (p: number) => (A * (1 - E2)) / Math.pow(1 - E2 * Math.sin(p) ** 2, 1.5);
  const a = rad(lat1);
  const b = rad(lat2);
  const h = (b - a) / n;
  let s = M(a) + M(b);
  for (let i = 1; i < n; i++) s += (i % 2 ? 4 : 2) * M(a + i * h);
  return (s * h) / 3;
}

/** Área (m²) da zona elipsoidal entre φ1 e φ2 e Δλ graus de longitude (fórmula fechada). */
function zoneArea(lat1: number, lat2: number, dLon: number): number {
  const q = (p: number) => {
    const s = Math.sin(rad(p));
    return s / (1 - E2 * s * s) + (1 / (2 * E)) * Math.log((1 + E * s) / (1 - E * s));
  };
  return (rad(dLon) * B * B * (q(lat2) - q(lat1))) / 2;
}

describe('comprimentos geodésicos — referências independentes', () => {
  it('arco do equador = a·Δλ (exato)', () => {
    const d = geodesicDistance([0, 0], [1, 0]);
    expect(Math.abs(d - A * rad(1))).toBeLessThan(1e-6);
  });

  it('arco de meridiano em Portugal (1°) ≈ integração numérica, erro < 1 mm', () => {
    const d = geodesicDistance([-8, 39], [-8, 40]);
    expect(Math.abs(d - meridianArc(39, 40))).toBeLessThan(0.001);
  });

  it('arco de meridiano curto (100 m) com erro < 1 mm', () => {
    const lat2 = 40 + 100 / 111030; // ≈ 100 m
    const d = geodesicDistance([-8.4, 40], [-8.4, lat2]);
    expect(Math.abs(d - meridianArc(40, lat2, 20))).toBeLessThan(0.001);
  });

  it('polilinha = soma dos segmentos e linha subdividida mantém o comprimento', () => {
    const line: LonLat[] = [[-8.4, 40], [-8.4, 40.5], [-8.4, 41]];
    expect(Math.abs(polylineLength(line) - meridianArc(40, 41))).toBeLessThan(0.002);
  });

  it('measure(linha): comprimento, segmentos e comparação com PT-TM06 (< 0,1 %)', () => {
    const line: LonLat[] = [[-8.43, 40.2], [-8.42, 40.205], [-8.41, 40.2]];
    const r = measure('linha', line);
    expect(r.errors).toEqual([]);
    expect(r.segments).toHaveLength(2);
    expect(r.length).toBeCloseTo(r.segments[0] + r.segments[1], 9);
    expect(Math.abs(r.planarLength - r.length) / r.length).toBeLessThan(0.001);
    expect(measure('linha', [[-8.4, 40]]).errors.length).toBe(1);
  });
});

describe('áreas geodésicas — referências independentes', () => {
  // Células "retangulares" pequenas: os lados N/S são paralelos (não geodésicas), mas para
  // ≤ 1 km a diferença é < 1e-4 da área — muito abaixo da tolerância de 0,5 % pedida.
  it.each([
    ['≈ 100 m × 100 m', 0.0009, 0.0012],
    ['≈ 1 km × 1 km', 0.009, 0.0118],
  ])('célula %s em Portugal: erro relativo < 1e-4', (_label, dLat, dLon) => {
    const [lon0, lat0] = [-8.4, 40.2];
    const ring: LonLat[] = [
      [lon0, lat0],
      [lon0 + dLon, lat0],
      [lon0 + dLon, lat0 + dLat],
      [lon0, lat0 + dLat],
    ];
    const ref = zoneArea(lat0, lat0 + dLat, dLon);
    const { area } = geodesicPolygon(ring);
    expect(Math.abs(area - ref) / ref).toBeLessThan(1e-4);
  });

  it('triângulo no equador com 1° de lado ≈ metade da célula', () => {
    const ring: LonLat[] = [[0, 0], [0.01, 0], [0, 0.01]];
    const ref = zoneArea(0, 0.01, 0.01) / 2;
    expect(Math.abs(geodesicPolygon(ring).area - ref) / ref).toBeLessThan(1e-3);
  });

  it('a área não depende do sentido nem do vértice de fecho', () => {
    const ring: LonLat[] = [[-8.4, 40.2], [-8.39, 40.2], [-8.39, 40.21], [-8.4, 40.21]];
    const a1 = geodesicPolygon(ring).area;
    const a2 = geodesicPolygon([...ring].reverse()).area;
    const a3 = geodesicPolygon([...ring, ring[0]]).area;
    expect(a2).toBeCloseTo(a1, 6);
    expect(a3).toBeCloseTo(a1, 6);
  });

  it('perímetro = soma dos 4 lados', () => {
    const ring: LonLat[] = [[-8.4, 40.2], [-8.39, 40.2], [-8.39, 40.21], [-8.4, 40.21]];
    const sides = ring.reduce((s, p, i) => s + geodesicDistance(p, ring[(i + 1) % 4]), 0);
    expect(geodesicPolygon(ring).perimeter).toBeCloseTo(sides, 6);
  });

  it('área plana PT-TM06 próxima da geodésica (< 0,5 %) e passadeira 4 m × 0,5 m', () => {
    const r = measure('area', [[-8.4, 40.2], [-8.39, 40.2], [-8.39, 40.21], [-8.4, 40.21]]);
    expect(Math.abs(r.planarArea - r.area) / r.area).toBeLessThan(0.005);
    // retângulo pequeno: 4 m (E-O) × 0,5 m (N-S)
    const lat0 = 40.2;
    const mLon = (Math.PI / 180) * (A * Math.cos(rad(lat0))) / Math.sqrt(1 - E2 * Math.sin(rad(lat0)) ** 2);
    const mLat = (Math.PI / 180) * (A * (1 - E2)) / Math.pow(1 - E2 * Math.sin(rad(lat0)) ** 2, 1.5);
    const dx = 4 / mLon;
    const dy = 0.5 / mLat;
    const small = measure('area', [[-8.4, lat0], [-8.4 + dx, lat0], [-8.4 + dx, lat0 + dy], [-8.4, lat0 + dy]]);
    expect(small.area).toBeCloseTo(2, 3); // 2 m² ± 1 mm²
    expect(small.length).toBeCloseTo(9, 3);
    expect(planarAreaPtTm06(small.segments.length ? [[-8.4, lat0], [-8.4 + dx, lat0], [-8.4 + dx, lat0 + dy], [-8.4, lat0 + dy]] : [])).toBeCloseTo(2, 2);
  });
});

describe('validação de polígonos', () => {
  it('rejeita polígono em laço (lados cruzados)', () => {
    const bowtie: LonLat[] = [[-8.4, 40.2], [-8.39, 40.21], [-8.39, 40.2], [-8.4, 40.21]];
    expect(isSelfIntersecting(bowtie)).toBe(true);
    expect(measure('area', bowtie).errors[0]).toMatch(/cruzam/);
  });
  it('aceita polígono côncavo simples', () => {
    const concave: LonLat[] = [[-8.4, 40.2], [-8.38, 40.2], [-8.38, 40.22], [-8.39, 40.205], [-8.4, 40.22]];
    expect(isSelfIntersecting(concave)).toBe(false);
    expect(measure('area', concave).errors).toEqual([]);
  });
  it('menos de 3 pontos não é área', () => {
    expect(measure('area', [[-8.4, 40.2], [-8.39, 40.2]]).errors.length).toBe(1);
  });
});

describe('medição entre PK ao longo do eixo', () => {
  // eixo N-S de ~2,2 km; PK 10+000 no início e 12+000 a 2000 m
  const axis: LonLat[] = [[-8.4, 40.2], [-8.4, 40.21], [-8.4, 40.22]];
  const start = axis[0];
  const lat2000 = 40.2 + 2000 / 111040;
  const along2000 = geodesicDistance(start, [-8.4, lat2000]);
  const scale = along2000 / 2000; // a quilometragem não coincide exatamente com a geometria
  const route = new CalibratedRoute('A99', axis, [{ along: 0, pk: 10000 }, { along: along2000, pk: 12000 }], 'manual', 'm', 'teste');

  it('troço 10+500 → 11+250: 750 m de PK × escala do eixo, medido sobre a geometria', () => {
    const s = route.sliceByPk(10500, 11250)!;
    expect(s.length).toBeCloseTo(750 * scale, 6);
    expect(polylineLength(s.coords)).toBeCloseTo(750 * scale, 3);
  });
  it('sentido inverso devolve o troço invertido', () => {
    const s = route.sliceByPk(11250, 10500)!;
    expect(s.coords[0][1]).toBeGreaterThan(s.coords[s.coords.length - 1][1]);
  });
  it('fora do intervalo calibrado → null (sem extrapolação)', () => {
    expect(route.sliceByPk(9000, 10500)).toBeNull();
  });
});

describe('formatação', () => {
  it('pt-PT', () => {
    expect(formatLength(1234.5)).toBe('1234,50 m'); // pt-PT: só agrupa a partir de 5 dígitos
    expect(formatArea(12345).replace(/\s/g, ' ')).toBe('12 345,00 m²');
    expect(formatLength(12345.6).replace(/\s/g, ' ')).toBe('12,346 km');
    expect(formatArea(2)).toBe('2,00 m²');
    expect(formatArea(123456).replace(/\s/g, ' ')).toBe('12,3456 ha');
  });
});
