/**
 * E13 — histórico detalhado de alterações no relatório (PDF e Excel).
 */
import './browser-env';
import { describe, expect, it } from 'vitest';
import { createMeasurement, updateMeasurement } from '../src/features/measure/measureRepo';
import { measureDb } from '../src/features/measure/db';
import { createElement, updateElement } from '../src/features/elements/elementRepo';
import { activeProjectId } from '../src/features/measure/projects';
import { buildReport, type ReportMeta } from '../src/features/report/reportModel';
import { elementRows } from '../src/features/report/reportExtras';
import { fmtChanges, fmtValue, historyRows } from '../src/features/report/reportHistory';
import { loadReportHistory } from '../src/features/report/reportHistoryLoad';
import { buildPdf } from '../src/features/report/reportPdf';
import { buildXlsx } from '../src/features/report/xlsx';
import { unzipStore } from '../src/features/report/zip';

const meta: ReportMeta = { title: 'Relatório de medições', projectName: 'P', generatedBy: 'ana', generatedAt: new Date(2026, 11, 16, 10), filters: {}, appVersion: 'teste' };
const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const hex = (s: string) => Array.from(s, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');

describe('histórico — formatação', () => {
  it('valores legíveis: PK, geometria resumida, vazios, textos longos, datas', () => {
    expect(fmtValue('pk', 12350)).toBe('12+350');
    expect(fmtValue('coords', [[0, 0], [1, 1], [2, 2]])).toBe('3 ponto(s)');
    expect(fmtValue('notes', '')).toBe('—');
    expect(fmtValue('notes', null)).toBe('—');
    expect(fmtValue('width', 0.15)).toBe('0,15');
    expect(fmtValue('notes', 'x'.repeat(80))).toHaveLength(40);
    expect(fmtValue('deletedAt', '2026-12-16T10:00:00Z')).toMatch(/16\/12\/2026/);
    expect(fmtChanges({ width: { from: 0.1, to: 0.15 }, state: { from: 'bom', to: 'mau' } })).toBe('largura: 0,1 → 0,15; estado: bom → mau');
  });

  it('só entram os itens do relatório, por ordem de tempo, com a numeração do relatório', () => {
    const mh = [
      { id: '1', measurementId: 'a', at: '2026-12-16T10:05:00Z', user: 'ana', deviceId: 'd', action: 'editada' as const, rev: 2, changes: { width: { from: 0.1, to: 0.15 } }, reason: 'corrigida' },
      { id: '2', measurementId: 'a', at: '2026-12-16T10:00:00Z', user: 'ana', deviceId: 'd', action: 'criada' as const, rev: 1, changes: {} },
      { id: '3', measurementId: 'fora', at: '2026-12-16T09:00:00Z', user: 'rui', deviceId: 'd', action: 'criada' as const, rev: 1, changes: {} },
    ];
    const eh = [{ id: '4', elementId: 'e', at: '2026-12-16T10:02:00Z', user: 'rui', deviceId: 'd', action: 'arquivado' as const, rev: 3, changes: { archivedAt: { from: null, to: '2026-12-16T10:02:00Z' } }, reason: 'retirado' }];
    const rows = historyRows(mh, eh, new Map([['a', { n: 4, label: 'Linha A' }]]), new Map([['e', { n: 1, label: 'Sinal' }]]));
    expect(rows.map((r) => [r.item, r.action, r.rev])).toEqual([
      ['Medição 4 — Linha A', 'Criada', 1],
      ['Elemento 1 — Sinal', 'Arquivado', 3],
      ['Medição 4 — Linha A', 'Alterada', 2],
    ]);
    expect(rows[2]).toMatchObject({ changes: 'largura: 0,1 → 0,15', reason: 'corrigida', user: 'ana' });
  });
});

describe('histórico — da base local ao relatório', () => {
  it('lê o histórico real (criação e alteração) e gera a secção do PDF e a folha do Excel', async () => {
    const m = await createMeasurement({ name: 'Linha H', kind: 'linha', coords: [[-8.43, 40.2], [-8.42, 40.2]], origin: 'desenho', width: 0.1, multiplier: 1, notes: '', road: 'EN1', pkStart: null, pkEnd: null, pkQuality: null, pkSource: null, gpsAccuracy: null });
    await updateMeasurement(m.id, { width: 0.15 }, 'Largura medida no local');
    const e = await createElement(activeProjectId(), { category: 'Sinalização vertical', type: 'Sinal H', geomKind: 'ponto', coords: [[-8.43, 40.2]], state: 'bom', notes: '', origin: 'mapa' });
    await updateElement(e.id, { state: 'mau' }, undefined, 'Danificado');
    const list = (await measureDb.measurements.toArray()).filter((x) => x.id === m.id);
    const els = (await measureDb.elements.toArray()).filter((x) => x.id === e.id);
    const rep = buildReport(list, meta, { elements: elementRows(els, {}) });
    const before = await measureDb.outbox.count();
    rep.extras.history = await loadReportHistory(rep);
    expect(await measureDb.outbox.count()).toBe(before);
    expect(rep.extras.history.map((h) => h.action)).toEqual(['Criada', 'Alterada', 'Criado', 'Alterado']);
    expect(rep.extras.history[1]).toMatchObject({ item: 'Medição 1 — Linha H', changes: expect.stringContaining('largura: 0,1 → 0,15'), reason: 'Largura medida no local', rev: 2 });
    expect(rep.extras.history[3].changes).toContain('estado: bom → mau');

    const pdf = latin1(buildPdf(rep));
    expect(pdf).toContain(hex('Histórico de alterações (4)'));
    expect(pdf).toContain(hex('Motivo: Danificado'));

    const files = unzipStore(buildXlsx(rep));
    const book = new TextDecoder().decode(files.get('xl/workbook.xml')!);
    expect(book).toContain('name="Histórico"');
    const idx = [...book.matchAll(/<sheet name="([^"]+)"/g)].map((x) => x[1]).indexOf('Histórico');
    const sheet = new TextDecoder().decode(files.get(`xl/worksheets/sheet${idx + 1}.xml`)!);
    expect(sheet).toContain('largura: 0,1 → 0,15');
    expect(sheet).toContain('Largura medida no local');
  });

  it('sem a opção o relatório não tem histórico (fica igual ao anterior)', () => {
    const rep = buildReport([], meta);
    expect(rep.extras.history).toBeUndefined();
    const files = unzipStore(buildXlsx(rep));
    expect(new TextDecoder().decode(files.get('xl/workbook.xml')!)).not.toContain('Histórico');
  });
});
