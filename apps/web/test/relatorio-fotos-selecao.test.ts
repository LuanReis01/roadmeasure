/**
 * E13 — fotografias no relatório (decisão do utilizador, 2026-12-16, depois da V16): entram todas
 * as do levantamento, mesmo longe da estrada/PK escolhidos (assinaladas); só o período as limita.
 */
import { describe, expect, it } from 'vitest';
import type { PhotoRow } from '../src/features/measure/db';
import { photoExclusionNote, photoExclusions, photoOutsideReason, photoRows } from '../src/features/report/reportExtras';
import { buildReport, type ReportMeta } from '../src/features/report/reportModel';
import { buildPdf } from '../src/features/report/reportPdf';
import { buildXlsx } from '../src/features/report/xlsx';
import { unzipStore } from '../src/features/report/zip';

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
  ph('antiga', { place: place('EN1', 12500), takenAt: '2026-11-01T10:00:00' }),
];
const links = { elements: new Set(['e1']) };

describe('fotografias no relatório com estrada/PK escolhidos', () => {
  it('entram todas as do levantamento (menos apagadas); as fora da estrada/PK ficam assinaladas com o motivo', () => {
    const rows = photoRows(PS, F, {}, links);
    expect(rows.map((r) => [r.id, r.outside])).toEqual([
      ['antiga', null],
      ['dentro', null],
      ['espaco', null],
      ['semPk', 'sem estrada/PK estimado no local'],
      ['semLocal', 'sem estrada/PK estimado no local'],
      ['outra', 'noutra estrada'],
      ['fora', 'fora do intervalo de PK'],
      ['ligada', null],
    ]);
    expect(photoOutsideReason(PS[0], {})).toBeNull();
  });

  it('só o período exclui; o aviso explica as fora da estrada/PK e as de outras datas', () => {
    const fp = { ...F, from: '2026-12-01' };
    expect(photoRows(PS, fp, {}, links).map((r) => r.id)).not.toContain('antiga');
    const x = photoExclusions(PS, fp, links);
    expect(x).toEqual({ outsidePeriod: 1, outsideSelection: 4 });
    expect(photoExclusionNote(x)).toBe(
      '4 fotografia(s) estão fora da estrada/PK escolhidos e entram por pertencerem ao levantamento (assinaladas na lista). 1 fotografia(s) ficaram fora por serem de outras datas (filtro de período).',
    );
    expect(photoExclusionNote(photoExclusions(PS, {}))).toBeNull();
  });

  it('PDF e Excel: as fotografias fora da estrada/PK aparecem, com a indicação', () => {
    const meta: ReportMeta = { title: 'R', projectName: 'P', generatedBy: 'ana', generatedAt: new Date(2026, 11, 16), filters: F, appVersion: 't' };
    const rows = photoRows(PS, F, {}, links);
    const rep = buildReport([], meta, { photos: rows, photoNote: photoExclusionNote(photoExclusions(PS, F, links)) });
    const pdf = Array.from(buildPdf(rep), (c) => String.fromCharCode(c)).join('');
    const hex = (s: string) => Array.from(s, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    expect(pdf).toContain(hex(`Fotografias (${rows.length})`));
    expect(pdf).toContain(hex('fora.jpg'));
    expect(pdf).toContain(hex('Fora da estrada/PK escolhidos (fora do intervalo de PK)'));
    const files = unzipStore(buildXlsx(rep));
    const book = new TextDecoder().decode(files.get('xl/workbook.xml')!);
    const idx = [...book.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]).indexOf('Fotografias');
    const sheet = new TextDecoder().decode(files.get(`xl/worksheets/sheet${idx + 1}.xml`)!);
    expect(sheet).toContain('noutra estrada');
  });
});
