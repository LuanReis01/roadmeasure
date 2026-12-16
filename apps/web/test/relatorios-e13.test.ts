import { describe, expect, it } from 'vitest';
import type { LonLat } from '@roadmeasure/geo';
import type { ElementRow, Measurement, PhotoRow } from '../src/features/measure/db';
import { buildReport, describeFilters, filterMeasurements, type ReportMeta } from '../src/features/report/reportModel';
import { elementRows, elementTotals, filterElements, gpsSummary, inPkInterval, measurementsCsv, photoRows } from '../src/features/report/reportExtras';
import { buildXlsx } from '../src/features/report/xlsx';
import { buildPdf } from '../src/features/report/reportPdf';
import { unzipStore } from '../src/features/report/zip';
import { buildProgressive } from '../src/features/progressive/progressiveModel';

let seq = 0;
const L: LonLat[] = [
  [-8.43, 40.2],
  [-8.42, 40.2],
];
const mk = (p: Partial<Measurement>): Measurement => ({
  id: `m${++seq}`,
  name: `Medição ${seq}`,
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
  accuracy: 4,
  origin: 'gps',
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
const ph = (p: Partial<PhotoRow>): PhotoRow => ({
  id: `f${++seq}`,
  projectId: 'p1',
  takenAt: '2026-12-10T10:00:00',
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z',
  createdBy: 'ana',
  deviceId: 'd',
  source: 'camara',
  fileName: `IMG_${seq}.jpg`,
  mime: 'image/jpeg',
  size: 1000,
  sha256: 'a'.repeat(64),
  width: 100,
  height: 80,
  position: { lon: -8.43, lat: 40.2, accuracy: 5, source: 'gps', at: '2026-12-10T10:00:00Z' },
  place: { road: 'EN1', pk: 12100, sentido: 'crescente', quality: 'oficial' },
  measurementId: null,
  elementId: null,
  refId: null,
  trackId: null,
  note: '',
  deletedAt: null,
  ...p,
});
const meta = (filters = {}): ReportMeta => ({ title: 'Relatório', projectName: 'Teste', generatedBy: 'ana', generatedAt: new Date('2026-12-16T10:00:00Z'), filters, appVersion: 'v-teste' });

const MS = [
  mk({ id: 'a', name: 'Guia A', pkStart: 12000, pkEnd: 12500 }),
  mk({ id: 'b', name: 'Guia B', pkStart: 14000, pkEnd: 14500 }),
  mk({ id: 'semPk', name: 'Sem PK' }),
  mk({ id: 't', name: 'Percurso', kind: 'percurso', origin: 'gps', road: 'EN2', gpsAccuracy: 18, breaks: [1, 3], coords: [[-8.43, 40.2], [-8.429, 40.2], [-8.428, 40.2], [-8.427, 40.2], [-8.426, 40.2]] }),
  mk({ id: 'g', name: 'GPS bom', origin: 'gps', road: 'EN2', gpsAccuracy: 4 }),
];
const ES = [
  el({ id: 'e1', pk: 12100, state: 'mau' }),
  el({ id: 'e2', pk: 15000, category: 'Marcas rodoviárias', type: 'Linha contínua', geomKind: 'linha', coords: L, pkEnd: 15200, pkSource: 'manual' }),
  el({ id: 'e3', pk: null }),
  el({ id: 'arq', pk: 12200, archivedAt: '2026-12-11T00:00:00Z' }),
];
const PS = [ph({ id: 'p1', elementId: 'e1' }), ph({ id: 'p2', place: { road: 'EN1', pk: 16000, sentido: null, quality: null } }), ph({ id: 'p3', deletedAt: '2026-12-11T00:00:00Z' })];

describe('E13: filtros por intervalo de PK, categoria e estado', () => {
  it('intervalo de PK por sobreposição; sem intervalo, tudo passa', () => {
    expect(inPkInterval({}, null, null)).toBe(true);
    expect(inPkInterval({ pkFrom: 12000, pkTo: 13000 }, 12900, 13100)).toBe(true);
    expect(inPkInterval({ pkFrom: 13000, pkTo: 12000 }, 11000, 11999)).toBe(false);
    expect(inPkInterval({ pkFrom: 12000, pkTo: 13000 }, null, null)).toBe(false);
  });

  it('medições: o intervalo só se aplica com estrada; as sem PK ficam de fora e são avisadas', () => {
    const f = { road: 'en1', pkFrom: 11000, pkTo: 13000 };
    expect(filterMeasurements(MS, f).map((m) => m.id)).toEqual(['a']);
    expect(filterMeasurements(MS, { pkFrom: 11000, pkTo: 13000 }).length).toBe(5);
    const rep = buildReport(MS, meta(f));
    expect(rep.notes.some((n) => n.includes('1 medição(ões) de EN1 sem PK'))).toBe(true);
    expect(describeFilters(f)).toBe('estrada EN1 · PK 11+000 a 13+000');
  });

  it('elementos: arquivados fora; filtros de categoria, estado, estrada e PK; totais por estado', () => {
    expect(filterElements(ES, {}).map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(filterElements(ES, { states: ['mau'] }).map((e) => e.id)).toEqual(['e1']);
    expect(filterElements(ES, { categories: ['Marcas rodoviárias'] }).map((e) => e.id)).toEqual(['e2']);
    expect(filterElements(ES, { road: 'EN1', pkFrom: 14900, pkTo: 15100 }).map((e) => e.id)).toEqual(['e2']);
    const rows = elementRows(ES, {}, PS);
    expect(rows.map((r) => [r.n, r.id, r.pk, r.photos])).toEqual([
      [1, 'e1', '12+100', 1],
      [2, 'e2', '15+000–15+200', 0],
      [3, 'e3', null, 0],
    ]);
    expect(rows[0].pkNote).toBe('estimado (motor próprio, não oficial)');
    expect(rows[1].pkNote).toBe('indicado pelo técnico');
    expect(rows[0].position).toBe('GPS ±4 m (declarada)');
    expect(elementTotals(ES, {})).toEqual([
      { category: 'Sinalização vertical', count: 2, byState: { mau: 1, bom: 1 } },
      { category: 'Marcas rodoviárias', count: 1, byState: { bom: 1 } },
    ]);
  });

  it('fotografias: apagadas fora; todas as do levantamento entram (as fora da estrada/PK assinaladas); ligação ao elemento pelo nome', () => {
    // decisão do utilizador (2026-12-16, V16): o filtro de estrada/PK já não exclui fotografias
    const rows = photoRows(PS, { road: 'EN1', pkFrom: 12000, pkTo: 13000 }, { elements: new Map([['e1', 'Sinal de perigo']]) });
    expect(rows.map((r) => r.id)).toEqual(['p1', 'p2']);
    expect(rows[0].outside).toBeNull();
    expect(rows[1].outside).toBe('fora do intervalo de PK');
    expect(rows[0].linkedTo).toBe('elemento Sinal de perigo');
    expect(rows[0].place).toContain('PK 12+100 (estimado)');
    expect(photoRows(PS, {}).length).toBe(2);
  });
});

describe('E13: qualidade GPS e interrupções', () => {
  it('conta as medições GPS, as de precisão declarada > 10 m e as interrupções dos percursos', () => {
    const rep = buildReport(MS, meta());
    const g = gpsSummary(rep.rows, MS);
    expect(g).toMatchObject({ gpsMeasurements: 2, worseThanLimit: 1, worstAccuracy: 18, withoutAccuracy: 0, tracksWithBreaks: 1, interruptions: 2 });
    expect(rep.gps).toEqual(g);
    expect(g.excludedM).toBeGreaterThan(0);
    expect(rep.notes.some((n) => n.includes('a precisão indicada é a declarada pelo aparelho'))).toBe(true);
    expect(rep.notes.some((n) => n.includes('Interrupções: 2 pausa(s)/lacuna(s) de sinal em 1 percurso(s)'))).toBe(true);
  });

  it('sem GPS não acrescenta notas de GPS', () => {
    const rep = buildReport([MS[0]], meta());
    expect(rep.gps.gpsMeasurements).toBe(0);
    expect(rep.notes.some((n) => n.startsWith('Qualidade GPS'))).toBe(false);
  });
});

describe('E13: saídas', () => {
  it('CSV das medições com ";", decimais com vírgula, interrupções e BOM', () => {
    const rep = buildReport(MS, meta());
    const csv = measurementsCsv(rep.rows);
    const lines = csv.slice(1).trim().split('\r\n');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0].split(';')).toContain('interrupcoes');
    expect(lines).toHaveLength(MS.length + 1);
    const t = lines.find((l) => l.includes(';Percurso;'))!.split(';');
    expect(t[lines[0].split(';').indexOf('interrupcoes')]).toBe('2');
    expect(t[lines[0].split(';').indexOf('precisao_gps_declarada_m')]).toBe('18');
    expect(lines.find((l) => l.includes('Guia A'))).toMatch(/;12\+000;12\+500;\d+,\d+;/);
  });

  it('Excel: sem extras as 3 folhas de sempre; com extras + Elementos, Fotografias e Progressiva', () => {
    const dec = new TextDecoder();
    const names = (bytes: Uint8Array) => [...dec.decode(unzipStore(bytes).get('xl/workbook.xml')!).matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
    expect(names(buildXlsx(buildReport(MS, meta())))).toEqual(['Resumo', 'Medições', 'Por estrada']);

    const f = { road: 'EN1', pkFrom: 11000, pkTo: 16000 };
    const progressive = buildProgressive({ road: 'EN1', from: 11000, to: 16000 }, MS, ES, [{ pkMin: 0, pkMax: 20000, quality: 'oficial' }]);
    const rep = buildReport(MS, meta(f), { elements: elementRows(ES, f, PS), elementTotals: elementTotals(ES, f), photos: photoRows(PS, f), progressive });
    const files = unzipStore(buildXlsx(rep));
    expect(names(buildXlsx(rep))).toEqual(['Resumo', 'Medições', 'Por estrada', 'Elementos', 'Fotografias', 'Progressiva']);
    for (const i of [1, 2, 3, 4, 5, 6]) {
      const x = dec.decode(files.get(`xl/worksheets/sheet${i}.xml`)!);
      expect((x.match(/<row /g) ?? []).length).toBe((x.match(/<\/row>/g) ?? []).length);
      expect((x.match(/<c /g) ?? []).length).toBe((x.match(/<\/c>/g) ?? []).length);
    }
    const ct = dec.decode(files.get('[Content_Types].xml')!);
    expect(ct).toContain('/xl/worksheets/sheet6.xml');
    const resumo = dec.decode(files.get('xl/worksheets/sheet1.xml')!);
    expect(resumo).toContain('Qualidade GPS e interrupções');
    expect(resumo).toContain('Inventário de elementos');
    const prog = dec.decode(files.get('xl/worksheets/sheet6.xml')!);
    expect(prog).toContain('Progressiva EN1 — PK 11+000 a 16+000');
    expect(prog).toContain('Sem medições entre');
  });

  it('PDF: gera com as secções extra e fica maior; sem extras continua a gerar', () => {
    const base = buildPdf(buildReport(MS, meta()));
    const f = { road: 'EN1', pkFrom: 11000, pkTo: 16000 };
    const progressive = buildProgressive({ road: 'EN1', from: 11000, to: 16000 }, MS, ES, []);
    const full = buildPdf(buildReport(MS, meta(f), { elements: elementRows(ES, f, PS), elementTotals: elementTotals(ES, f), photos: photoRows(PS, f), progressive }));
    const head = (b: Uint8Array) => new TextDecoder('latin1').decode(b.slice(0, 8));
    expect(head(base)).toBe('%PDF-1.4');
    expect(head(full)).toBe('%PDF-1.4');
    expect(full.length).toBeGreaterThan(base.length);
    // muitos elementos → várias páginas sem erro
    const many = Array.from({ length: 120 }, (_, i) => el({ pk: 12000 + i * 10 }));
    const big = buildPdf(buildReport([], meta(), { elements: elementRows(many, {}), elementTotals: elementTotals(many, {}) }));
    expect(new TextDecoder('latin1').decode(big)).toMatch(/\/Count [3-9]/);
  });
});
