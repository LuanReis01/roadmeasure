/** Painel de produção: filtros e somas sem contar a mesma medição duas vezes. Dados FICTÍCIOS. */
import { describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { newLine, totals, type DocData, type ProdLine } from '../src/features/producao/model';
import { NO_FILTER, byElement, byKey, dashRows, evolution, stateCounts } from '../src/features/producao/prodStats';
import type { ProdDoc } from '../src/features/producao/types';

const line = (id: string, qty: number, o: Partial<ProdLine> = {}): ProdLine => ({ ...newLine(CATALOG_SEED.find((c) => c.id === id)!, { qty, by: 'Ana' }), ...o });
const doc = (o: Partial<ProdDoc>, d: Partial<DocData>): ProdDoc => ({
  id: crypto.randomUUID(), projectId: 'p1', kind: 'folha', no: 1, status: 'aprovado', version: 1, workflow: null, step: null, deletedAt: null, createdAt: '', updatedAt: '', createdById: null, createdBy: '', updatedBy: '',
  events: [], syncRev: 1, opId: null, sent: [], reason: '', pendingSubmit: null, conflict: null, syncError: null,
  data: { number: '', date: '2026-12-01', cliente: '', local: 'EN125', centroCusto: '', chefe: 'Ana', responsavel: '', notes: '', lines: [], photos: [], folhas: [], equipa: [], meios: [], materiais: [], textos: {}, ...d },
  ...o,
});
const area = (docs: ProdDoc[], f = {}) => totals(dashRows(docs, { ...NO_FILTER, ...f }).map((r) => r.line)).total;

const folha = doc({}, { lines: [line('lbc-010', 100)] }); // 10 m²
const d1 = doc({ kind: 'diario', status: 'submetido' }, { folhas: [folha.id], lines: [line('lbc-012', 50, { zone: 'Nó de Faro' })], date: '2026-12-03', chefe: 'Rui' }); // 6 m²
const d2 = doc({ kind: 'diario', status: 'rascunho', projectId: 'p2' }, { folhas: [folha.id], lines: [line('man-deficiencia', 1)], date: '2026-12-05' });

describe('painel', () => {
  it('folha associada a dois diários conta uma vez', () => {
    expect(area([folha, d1])).toBe(16);
    const com2 = { ...d2, projectId: 'p1', data: { ...d2.data, lines: [] } };
    expect(area([folha, d1, com2])).toBe(16);
    expect(area([folha, { ...d1, data: { ...d1.data, lines: [...d1.data.lines, folha.data.lines[0]] } }])).toBe(16);
  });

  it('eliminados nunca contam; cancelados e rejeitados só se pedidos', () => {
    const del = { ...folha, deletedAt: 'x' };
    const can = { ...folha, status: 'cancelado' as const };
    expect(area([del, can])).toBe(0);
    expect(area([del, can], { status: 'cancelado' })).toBe(10);
  });

  it('filtros por data, empreitada, equipa, local, tipo e estado', () => {
    const all = [folha, d1, d2];
    expect(area(all, { from: '2026-12-02', to: '2026-12-04' })).toBe(6);
    expect(area(all, { project: 'p1' })).toBe(16);
    expect(area(all, { team: 'rui' })).toBe(6);
    expect(area(all, { place: 'no de faro' })).toBe(6);
    expect(area(all, { type: 'spray' })).toBe(16);
    expect(area(all, { status: 'aprovado' })).toBe(10);
  });

  it('evolução com os dias sem produção a zero; por semana e por mês em períodos longos', () => {
    const e = evolution(dashRows([folha, d1], NO_FILTER));
    expect(e.grain).toBe('dia');
    expect(e.bars.map((b) => b.spray)).toEqual([10, 0, 6]);
    const at = (date: string) => ({ ...folha, id: date, data: { ...folha.data, date, lines: [line('lbc-010', 100)] } });
    const w = evolution(dashRows([folha, at('2027-02-10')], NO_FILTER));
    expect(w.grain).toBe('semana');
    expect(w.bars[0].key).toBe('2026-11-30');
    expect(w.bars.reduce((a, b) => a + b.spray, 0)).toBe(20);
    const m = evolution(dashRows([folha, at('2027-11-10')], NO_FILTER));
    expect([m.grain, m.bars.length, m.bars[0].label]).toEqual(['mês', 12, 'dez 2026']);
    expect(m.bars.reduce((a, b) => a + b.spray, 0)).toBe(20);
  });

  it('por empreitada, por elemento e contagem de estados', () => {
    expect(byKey(dashRows([folha, d1, d2], NO_FILTER), (r) => r.doc.projectId).map((b) => b.key)).toEqual(['p1', 'p2']);
    const el = byElement(dashRows([folha, doc({}, { lines: [line('lbc-010', 5), line('lbc-010', 1, { factor: null })] })], NO_FILTER));
    expect(el).toHaveLength(1);
    expect(el[0]).toMatchObject({ qty: 106, area: 10.5, pending: 1, unit: 'ml' });
    expect(stateCounts([folha, d1, d2])).toEqual({ pending: 1, approved: 1, returned: 0, draft: 1 });
  });
});
