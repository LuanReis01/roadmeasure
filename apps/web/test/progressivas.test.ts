import { describe, expect, it } from 'vitest';
import type { LonLat } from '@roadmeasure/geo';
import type { ElementRow, Measurement } from '../src/features/measure/db';
import { buildProgressive, complement, overlapsOf, progressiveCsv, progressiveFileName, union, type CalibratedRange } from '../src/features/progressive/progressiveModel';

let seq = 0;
const L: LonLat[] = [
  [-8.43, 40.2],
  [-8.42, 40.2],
];
const mk = (p: Partial<Measurement>): Measurement => ({
  id: `m${++seq}`,
  name: `Linha ${seq}`,
  kind: 'linha',
  coords: L,
  origin: 'pk',
  width: null,
  multiplier: 1,
  notes: '',
  road: 'EN1',
  pkStart: null,
  pkEnd: null,
  pkQuality: 'oficial',
  pkSource: null,
  gpsAccuracy: null,
  createdAt: '2026-12-10T09:00:00Z',
  updatedAt: '2026-12-10T09:00:00Z',
  projectId: 'p1',
  rev: 1,
  deviceId: 'd',
  createdBy: 'ana',
  updatedBy: 'ana',
  deletedAt: null,
  calcVersion: 1,
  breaks: null,
  trackId: null,
  ...p,
});
const el = (p: Partial<ElementRow>): ElementRow => ({
  id: `e${++seq}`,
  projectId: 'p1',
  category: 'Sinalização vertical',
  type: 'Sinal de perigo',
  geomKind: 'ponto',
  coords: [L[0]],
  road: 'EN1',
  sentido: null,
  pk: null,
  pkEnd: null,
  pkSource: 'calculado',
  pkQuality: 'oficial',
  state: 'bom',
  notes: '',
  accuracy: null,
  origin: 'mapa',
  surveys: [],
  createdAt: '2026-12-10T09:00:00Z',
  updatedAt: '2026-12-10T09:00:00Z',
  createdBy: 'ana',
  updatedBy: 'ana',
  deviceId: 'd',
  rev: 1,
  archivedAt: null,
  ...p,
});
const CAL: CalibratedRange[] = [{ pkMin: 0, pkMax: 20000, quality: 'oficial' }];

describe('E10: intervalos', () => {
  it('união, complemento e sobreposições', () => {
    expect(union([{ a: 5, b: 10 }, { a: 0, b: 6 }, { a: 20, b: 30 }])).toEqual([{ a: 0, b: 10 }, { a: 20, b: 30 }]);
    expect(complement(0, 40, [{ a: 5, b: 10 }, { a: 20, b: 50 }])).toEqual([{ a: 0, b: 5 }, { a: 10, b: 20 }]);
    expect(complement(0, 10, [])).toEqual([{ a: 0, b: 10 }]);
    expect(overlapsOf([{ a: 0, b: 100 }, { a: 90, b: 200 }, { a: 300, b: 400 }])).toEqual([{ a: 90, b: 100 }]);
    expect(overlapsOf([{ a: 0, b: 100 }, { a: 99.5, b: 200 }])).toEqual([]); // tolerância de 1 m
  });
});

describe('E10: progressiva entre PK', () => {
  it('só itens da estrada com PK no intervalo, ordenados pelo PK; os sem PK são contados à parte', () => {
    const ms = [
      mk({ id: 'b', pkStart: 12500, pkEnd: 13000 }),
      mk({ id: 'a', pkStart: 12000, pkEnd: 12500 }),
      mk({ id: 'fora', pkStart: 15000, pkEnd: 15500 }),
      mk({ id: 'outra', road: 'EN2', pkStart: 12000, pkEnd: 13000 }),
      mk({ id: 'sem', pkStart: null, pkEnd: null }),
      mk({ id: 'apagada', pkStart: 12000, pkEnd: 13000, deletedAt: '2026-12-11T00:00:00Z' }),
    ];
    const es = [el({ id: 'sinal', pk: 12250 }), el({ id: 'semPk', pk: null }), el({ id: 'arq', pk: 12300, archivedAt: '2026-12-11T00:00:00Z' })];
    const p = buildProgressive({ road: 'en1', from: 13000, to: 12000 }, ms, es, CAL);
    expect(p.road).toBe('EN1');
    expect([p.from, p.to]).toEqual([12000, 13000]);
    expect(p.items.map((i) => i.id)).toEqual(['a', 'sinal', 'b']);
    expect(p.withoutPk).toEqual({ measurements: 1, elements: 1 });
    expect(p.coverage).toBe(1);
    expect(p.gaps).toEqual([]);
    expect(p.totals.measurements).toBe(2);
    expect(p.totals.elements).toBe(1);
    expect(p.totals.byCategory).toEqual([{ category: 'Sinalização vertical', count: 1 }]);
    expect(p.warnings.some((w) => w.includes('sem PK não estão incluídos'))).toBe(true);
  });

  it('avisa as descontinuidades: lacunas sem medições, sobreposições e itens só em parte', () => {
    const ms = [mk({ id: 'a', pkStart: 11800, pkEnd: 12300 }), mk({ id: 'b', pkStart: 12200, pkEnd: 12400 }), mk({ id: 'c', pkStart: 12700, pkEnd: 13000 }), mk({ id: 'pequena', pkStart: 12410, pkEnd: 12690 })];
    const p = buildProgressive({ road: 'EN1', from: 12000, to: 13000 }, ms, [], CAL);
    // 12400–12410 e 12690–12700 têm 10 m (< 20 m, não avisados)
    expect(p.gaps).toEqual([]);
    expect(p.overlaps).toEqual([{ a: 12200, b: 12300 }]);
    expect(p.items.find((i) => i.id === 'a')!.inside).toBeCloseTo(0.6);
    expect(p.items.find((i) => i.id === 'a')!.warnings[0]).toContain('quantidade indicada é a da medição inteira');
    expect(p.warnings.some((w) => w.includes('sobrepostas'))).toBe(true);

    const p2 = buildProgressive({ road: 'EN1', from: 12000, to: 13000 }, ms.filter((m) => m.id !== 'pequena'), [], CAL);
    expect(p2.gaps).toEqual([{ a: 12400, b: 12700 }]);
    expect(p2.coverage).toBeCloseTo(0.7);
    expect(p2.warnings.some((w) => w.includes('Sem medições entre PK 12+400 a 12+700 (300 m)'))).toBe(true);
  });

  it('avisa troços sem referência calibrada e descontinuidades na referência de PK', () => {
    const cal: CalibratedRange[] = [
      { pkMin: 10000, pkMax: 12500, quality: 'oficial' },
      { pkMin: 12800, pkMax: 20000, quality: 'observado' },
    ];
    const p = buildProgressive({ road: 'EN1', from: 12000, to: 13000 }, [mk({ pkStart: 12000, pkEnd: 13000 })], [], cal);
    expect(p.uncalibrated).toEqual([{ a: 12500, b: 12800 }]);
    expect(p.warnings.some((w) => w.includes('Sem referência calibrada entre PK 12+500 a 12+800'))).toBe(true);
    expect(p.warnings.some((w) => w.includes('Descontinuidade na referência de PK'))).toBe(true);

    const none = buildProgressive({ road: 'EN1', from: 12000, to: 13000 }, [], [], []);
    expect(none.warnings[0]).toContain('Não há referências de PK calibradas');
    expect(none.uncalibrated).toEqual([{ a: 12000, b: 13000 }]);
  });

  it('mantém a proveniência do PK: calculado, estimado ou indicado; nunca "oficial" sozinho', () => {
    const p = buildProgressive(
      { road: 'EN1', from: 0, to: 20000 },
      [mk({ pkStart: 100, pkEnd: 200, pkQuality: 'nao-oficial' })],
      [el({ pk: 300, pkSource: 'manual' }), el({ pk: 400, pkSource: 'calculado', pkQuality: 'observado' }), el({ pk: 500, state: 'em-falta' })],
      CAL,
    );
    const notes = p.items.map((i) => i.pkNote);
    expect(notes).toEqual(['calculado (dados não oficiais)', 'indicado pelo técnico', 'estimado (referências observadas)', 'estimado (fonte oficial)']);
    expect(p.items[0].warnings).toContain('PK não oficial.');
    expect(p.items[3].warnings).toContain('Estado: Em falta.');
  });

  it('CSV com cabeçalho, avisos e PK formatados', () => {
    const p = buildProgressive({ road: 'EN1', from: 12000, to: 13000 }, [mk({ name: 'Linha; contínua', pkStart: 12000, pkEnd: 12500 })], [el({ pk: 12250 })], CAL);
    const csv = progressiveCsv(p);
    expect(csv.startsWith('﻿# Progressiva EN1 PK 12+000 a 13+000')).toBe(true);
    expect(csv).toContain('pk_inicio;pk_fim;tipo');
    expect(csv).toContain('12+000;12+500;medição;"Linha; contínua"');
    expect(csv).toContain('12+250;12+250;elemento;Sinal de perigo');
    expect(csv).toContain('# Aviso: Sem medições entre PK 12+500 a 13+000');
    expect(progressiveFileName(p)).toBe('progressiva_EN1_12+000_13+000.csv');
  });
});
