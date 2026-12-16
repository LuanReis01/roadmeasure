/**
 * E13 — fotografias no relatório com filtro de estrada/PK: nunca ficam de fora em silêncio;
 * as ligadas a medições/elementos do relatório entram sempre.
 */
import { describe, expect, it } from 'vitest';
import type { PhotoRow } from '../src/features/measure/db';
import { photoExclusionNote, photoExclusions, photoRows, photoSelected } from '../src/features/report/reportExtras';
import { buildReport, type ReportMeta } from '../src/features/report/reportModel';
import { buildPdf } from '../src/features/report/reportPdf';

const ph = (id: string, p: Partial<PhotoRow>): PhotoRow =>
  ({ id, projectId: 'p', takenAt: '2026-12-16T10:00:00', fileName: `${id}.jpg`, position: null, place: null, measurementId: null, elementId: null, refId: null, trackId: null, note: '', deletedAt: null, createdBy: 'ana', sha256: 'ab'.repeat(32), ...p }) as PhotoRow;
const place = (road: string, pk: number | null) => ({ road, pk, sentido: null, quality: null });
const F = { road: 'EN1', pkFrom: 12000, pkTo: 13000 };
const PS = [
  ph('dentro', { place: place('EN1', 12500) }),
  ph('espaco', { place: place('EN 1', 12600) }),
  ph('semPk', { place: place('EN1', null) }),
  ph('semLocal', {}),
  ph('outra', { place: place('EN2', 12500) }),
  ph('fora', { place: place('EN1', 20000) }),
  ph('ligada', { elementId: 'e1' }),
  ph('apagada', { place: place('EN1', 12500), deletedAt: 'x' }),
];

describe('fotografias e filtro de estrada/PK', () => {
  it('entram as da estrada/PK (com ou sem espaço no nome) e as ligadas a itens do relatório', () => {
    const links = { elements: new Set(['e1']) };
    expect(PS.filter((p) => photoSelected(p, F, links)).map((p) => p.id)).toEqual(['dentro', 'espaco', 'ligada']);
    expect(photoRows(PS, F, {}, links).map((r) => r.id)).toEqual(['dentro', 'espaco', 'ligada']);
    // sem filtro de estrada entram todas (menos as apagadas)
    expect(photoRows(PS, {}).length).toBe(7);
  });

  it('as que ficam de fora são contadas por motivo e avisadas', () => {
    const x = photoExclusions(PS, F, { elements: new Set(['e1']) });
    expect(x).toEqual({ excluded: 4, noPlace: 2, otherRoad: 1, outsidePk: 1, outsidePeriod: 0 });
    const note = photoExclusionNote(x)!;
    expect(note).toMatch(/^4 fotografia\(s\) do levantamento ficaram fora/);
    expect(note).toContain('2 sem estrada/PK estimado no local');
    expect(photoExclusionNote(photoExclusions(PS, {}))).toBeNull();
  });

  it('o aviso aparece no PDF, na secção das fotografias', () => {
    const meta: ReportMeta = { title: 'R', projectName: 'P', generatedBy: 'ana', generatedAt: new Date(2026, 11, 16), filters: F, appVersion: 't' };
    const rep = buildReport([], meta, { photos: photoRows(PS, F), photoNote: photoExclusionNote(photoExclusions(PS, F)) });
    const pdf = Array.from(buildPdf(rep), (c) => String.fromCharCode(c)).join('');
    const hex = (s: string) => Array.from(s, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    expect(pdf).toContain(hex('5 fotografia(s) do levantamento ficaram fora'));
  });
});
