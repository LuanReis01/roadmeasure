/**
 * Relatório em Excel (.xlsx, Office Open XML) sem bibliotecas: folhas "Resumo", "Medições" e
 * "Por estrada". Os totais do resumo são FÓRMULAS (SOMA.SE sobre a folha Medições) com o valor
 * calculado guardado — o Excel recalcula e mostra o mesmo número; quem verifica vê a origem.
 * Textos guardados como texto (um nome começado por "=" nunca vira fórmula).
 */
import { zipStore } from './zip';
import { describeFilters, type Report, type Totals } from './reportModel';
import { formatPk } from '@roadmeasure/geo';
import type { ElementState } from '../measure/db';
import { STATE_LABEL } from '../elements/catalog';
import { GPS_ACCURACY_LIMIT, interruptionsOf } from './reportExtras';

const STATES = Object.keys(STATE_LABEL) as ElementState[];

export type Cell =
  | { t: 's'; v: string; s?: number }
  | { t: 'n'; v: number | null; s?: number }
  | { t: 'd'; v: string | Date; s?: number }
  | { t: 'f'; f: string; v: number; s?: number }
  /** célula vazia, só com o desenho */
  | { t: 'b'; s: number };

// estilos (índices de cellXfs em styles.xml)
export const S = { normal: 0, bold: 1, num2: 2, date: 3, int: 4, totalNum: 5, title: 6, header: 7, totalInt: 8, wrap: 9, num3: 10, num6: 11, mid: 12, total3: 13, int0: 14 } as const;

const xmlEsc = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Data → número de série do Excel (hora local, sistema 1900). */
export function excelSerial(d: Date): number {
  return (d.getTime() - d.getTimezoneOffset() * 60_000) / 86_400_000 + 25569;
}

function cellXml(c: Cell | null, ref: string): string {
  if (!c) return '';
  const s = c.s ? ` s="${c.s}"` : '';
  switch (c.t) {
    case 's':
      return c.v === '' ? '' : `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xmlEsc(c.v)}</t></is></c>`;
    case 'n':
      return c.v === null || !Number.isFinite(c.v) ? '' : `<c r="${ref}"${s}><v>${c.v}</v></c>`;
    case 'd':
      return `<c r="${ref}" s="${c.s ?? S.date}"><v>${excelSerial(typeof c.v === 'string' ? new Date(c.v) : c.v)}</v></c>`;
    case 'b':
      return `<c r="${ref}" s="${c.s}"/>`;
    case 'f':
      return `<c r="${ref}"${s}><f>${xmlEsc(c.f)}</f><v>${c.v}</v></c>`;
  }
}

/** Imagem incorporada no ficheiro, ancorada numa célula (linha e coluna a partir de 0), em píxeis. */
export interface SheetImage {
  row: number;
  col: number;
  bytes: Uint8Array;
  ext: 'png' | 'jpeg';
  width: number;
  height: number;
  alt: string;
}

export interface Sheet {
  name: string;
  rows: (Cell | null)[][];
  widths: number[];
  freezeRow?: number;
  filter?: string;
  images?: SheetImage[];
  /** ao imprimir, caber na largura de uma página */
  fitWidth?: boolean;
  /** ao imprimir, caber neste número de páginas em altura */
  fitPages?: number;
  /** altura de linhas (índice a partir de 0 → pontos) */
  heights?: Map<number, number>;
  merges?: string[];
  /** estilo das colunas sem conteúdo */
  defaultStyle?: number;
  /** esconde as colunas a partir desta (a partir de 1) */
  hideFrom?: number;
  /** quebras de página depois destas linhas (a partir de 1) */
  breaks?: number[];
}

function sheetXml(sh: Sheet): string {
  const rows = sh.rows
    .map((r, i) => {
      const cells = r.map((c, j) => cellXml(c, `${colName(j)}${i + 1}`)).join('');
      const h = sh.heights?.get(i);
      return cells || h ? `<row r="${i + 1}"${h ? ` ht="${h}" customHeight="1"` : ''}>${cells}</row>` : '';
    })
    .join('');
  const pane = sh.freezeRow
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sh.freezeRow}" topLeftCell="A${sh.freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const colStyle = sh.defaultStyle ? ` style="${sh.defaultStyle}"` : '';
  const cols = `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}"${colStyle} customWidth="1"/>`).join('')}${sh.hideFrom ? `<col min="${sh.hideFrom}" max="16384" width="9"${colStyle} hidden="1"/>` : ''}</cols>`;
  const merges = sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
  const breaks = sh.breaks?.length ? `<rowBreaks count="${sh.breaks.length}" manualBreakCount="${sh.breaks.length}">${sh.breaks.map((b) => `<brk id="${b}" max="16383" man="1"/>`).join('')}</rowBreaks>` : '';
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    (sh.fitWidth ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '') +
    `${pane}${cols}<sheetData>${rows}</sheetData>${sh.filter ? `<autoFilter ref="${sh.filter}"/>` : ''}${merges}` +
    '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
    `<pageSetup paperSize="9" orientation="landscape"${sh.fitWidth ? ' fitToWidth="1" fitToHeight="' + (sh.fitPages ?? 0) + '"' : ''}/>${breaks}${sh.images?.length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`
  );
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="5"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy hh:mm"/><numFmt numFmtId="166" formatCode="#,##0"/><numFmt numFmtId="167" formatCode="#,##0.000"/><numFmt numFmtId="168" formatCode="#,##0.00####"/></numFmts>' +
  '<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color auto="1"/></top><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="15">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' + // 0 normal
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' + // 1 negrito
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' + // 2 0,00
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' + // 3 data
  '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' + // 4 inteiro
  '<xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' + // 5 total
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' + // 6 título
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>' + // 7 cabeçalho
  '<xf numFmtId="166" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' + // 8 total inteiro
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' + // 9 texto com quebra
  '<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>' + // 10 0,000
  '<xf numFmtId="168" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>' + // 11 até 6 casas
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>' + // 12 texto ao centro
  '<xf numFmtId="167" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>' + // 13 total 0,000
  '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>' + // 14 inteiro ao centro
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

export const str = (v: string | null | undefined, s?: number): Cell => ({ t: 's', v: v ?? '', s });
export const num = (v: number | null, s: number = S.num2): Cell => ({ t: 'n', v, s });

/** Colunas da folha Medições (a ordem é usada pelas fórmulas do resumo). */
export const MEASURE_COLUMNS = [
  'Nº', 'Nome', 'Tipo', 'Estrada', 'PK início', 'PK fim', 'Comprimento (m)', 'Área (m²)', 'Largura da marca (m)', 'Multiplicador',
  'Quantidade', 'Unidade', 'Área pintada (m²)', 'Não contado (m)', 'Origem', 'Precisão GPS (m)', 'Nota sobre o PK', 'Autor', 'Criada', 'Alterada', 'Revisão', 'Observações', 'Interrupções',
] as const;
const COL = (name: (typeof MEASURE_COLUMNS)[number]) => colName(MEASURE_COLUMNS.indexOf(name));

export function buildXlsx(rep: Report): Uint8Array {
  const n = rep.rows.length;
  const last = n + 1; // linha da última medição (cabeçalho na 1)
  const rng = (c: string) => `'Medições'!$${c}$2:$${c}$${Math.max(2, last)}`;
  const qty = rng(COL('Quantidade'));
  const unit = rng(COL('Unidade'));
  const painted = rng(COL('Área pintada (m²)'));
  const tipo = rng(COL('Tipo'));
  const estrada = rng(COL('Estrada'));

  // —— Medições ——
  const measureRows: (Cell | null)[][] = [MEASURE_COLUMNS.map((h) => str(h, S.header))];
  for (const r of rep.rows) {
    measureRows.push([
      num(r.n, S.int), str(r.name), str(r.kindLabel), str(r.road), str(r.pkStart), str(r.pkEnd), num(r.length), num(r.area), num(r.width), num(r.multiplier, S.int),
      num(r.quantity, r.unit === 'un' ? S.int : S.num2), str(r.unit), num(r.painted), num(r.excluded), str(r.origin), num(r.gpsAccuracy, S.num2), str(r.pkNote), str(r.author),
      { t: 'd', v: r.createdAt }, { t: 'd', v: r.updatedAt }, num(r.rev, S.int), str(r.notes), num(interruptionsOf(r), S.int),
    ]);
  }

  // —— Resumo ——
  const m = rep.meta;
  const totalsRow = (label: string, t: Totals, crit: string | null, critRange: string | null): (Cell | null)[] => {
    const cond = (u: string) => (crit && critRange ? `SUMIFS(${qty},${unit},"${u}",${critRange},${crit})` : `SUMIF(${unit},"${u}",${qty})`);
    const paintedF = crit && critRange ? `SUMIFS(${painted},${critRange},${crit})` : `SUM(${painted})`;
    const countF = crit && critRange ? `COUNTIF(${critRange},${crit})` : `COUNTA(${rng(COL('Nº'))})`;
    return [
      str(label),
      { t: 'f', f: countF, v: t.count, s: S.int },
      { t: 'f', f: cond('m'), v: t.lengthM, s: S.num2 },
      { t: 'f', f: cond('m²'), v: t.areaM2, s: S.num2 },
      { t: 'f', f: paintedF, v: t.paintedM2, s: S.num2 },
      { t: 'f', f: cond('un'), v: t.units, s: S.int },
    ];
  };
  const head = ['', 'Medições', 'Comprimento (m)', 'Área (m²)', 'Área pintada (m²)', 'Unidades (un)'].map((h) => str(h, S.header));
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const summary: (Cell | null)[][] = [
    [str(m.title, S.title)],
    [],
    [str('Projeto', S.bold), str(m.projectName)],
    [str('Gerado por', S.bold), str(m.generatedBy)],
    [str('Data', S.bold), { t: 'd', v: m.generatedAt }],
    [str('Seleção', S.bold), str(describeFilters(m.filters))],
    [str('Unidades', S.bold), str('metros (m), metros quadrados (m²), unidades (un)')],
    [str('Aplicação', S.bold), str(`RoadMeasure ${m.appVersion}`)],
    [],
    [str('Totais', S.bold)],
    head,
    [...totalsRow('Total', rep.totals, null, null).map((c, i) => (i === 0 ? str('Total', S.bold) : c && { ...c, s: i === 1 || i === 5 ? S.totalInt : S.totalNum }))],
    [],
    [str('Por tipo', S.bold)],
    head,
    ...rep.byKind.map((g) => totalsRow(g.label, g, q(g.label), tipo)),
    [],
    [str('Qualidade GPS e interrupções', S.bold)],
    [str('Medições com GPS'), num(rep.gps.gpsMeasurements, S.int)],
    [str(`Precisão declarada > ${GPS_ACCURACY_LIMIT} m`), num(rep.gps.worseThanLimit, S.int)],
    [str('Pior precisão declarada (m)'), num(rep.gps.worstAccuracy, S.num2)],
    [str('Sem precisão declarada'), num(rep.gps.withoutAccuracy, S.int)],
    [str('Interrupções (pausas/lacunas)'), num(rep.gps.interruptions, S.int)],
    [str('Não contabilizado (m)'), num(rep.gps.excludedM, S.num2)],
    ...(rep.extras.elementTotals?.length
      ? [[], [str('Inventário de elementos', S.bold)], ['Categoria', 'Elementos', ...STATES.map((k) => STATE_LABEL[k])].map((h) => str(h, S.header)), ...rep.extras.elementTotals.map((t) => [str(t.category), num(t.count, S.int), ...STATES.map((k) => num(t.byState[k] ?? 0, S.int))])]
      : []),
    [],
    [str('Notas', S.bold)],
    ...rep.notes.map((t) => [str(`• ${t}`)]),
  ];

  // —— Por estrada ——
  const roads: (Cell | null)[][] = [
    ['Estrada', 'Medições', 'Comprimento (m)', 'Área (m²)', 'Área pintada (m²)', 'Unidades (un)'].map((h) => str(h, S.header)),
    ...rep.byRoad.map((g) => (g.key.startsWith('Sem ') ? totalsRow(g.label, g, `""`, estrada) : totalsRow(g.label, g, q(g.key), estrada))),
  ];

  const extra: Sheet[] = [];
  const ex = rep.extras;
  if (ex.elements) {
    const h = ['Nº', 'Categoria', 'Tipo', 'Geometria', 'Estrada', 'PK', 'Nota sobre o PK', 'Sentido', 'Estado', 'Posição', 'Fotografias', 'Autor', 'Criado', 'Alterado', 'Revisão', 'Notas'];
    const rows: (Cell | null)[][] = [h.map((x) => str(x, S.header))];
    for (const e of ex.elements) rows.push([num(e.n, S.int), str(e.category), str(e.type), str(e.geom), str(e.road), str(e.pk), str(e.pkNote), str(e.sentido), str(e.state), str(e.position), num(e.photos, S.int), str(e.author), { t: 'd', v: e.createdAt }, { t: 'd', v: e.updatedAt }, num(e.rev, S.int), str(e.notes)]);
    extra.push({ name: 'Elementos', rows, widths: [6, 22, 24, 14, 10, 16, 26, 14, 12, 24, 10, 16, 16, 16, 8, 40], freezeRow: 1 });
  }
  if (ex.photos) {
    const h = ['Nº', 'Ficheiro', 'Hora', 'Posição', 'Estrada / PK (estimado)', 'Ligada a', 'Nota', 'Autor', 'Na base central', 'SHA-256 do original', 'Fora da estrada/PK escolhidos'];
    const rows: (Cell | null)[][] = [h.map((x) => str(x, S.header))];
    for (const p of ex.photos) rows.push([num(p.n, S.int), str(p.fileName), { t: 'd', v: p.takenAt }, str(p.position), str(p.place), str(p.linkedTo), str(p.note), str(p.author), str(p.uploaded ? 'sim' : 'não'), str(p.sha256), str(p.outside ?? '')]);
    extra.push({ name: 'Fotografias', rows, widths: [6, 26, 16, 44, 26, 30, 30, 16, 10, 66, 30], freezeRow: 1 });
  }
  if (ex.history) {
    const h = ['Data', 'Item', 'Ação', 'Autor', 'Revisão', 'Alterações (antes → depois)', 'Motivo'];
    const rows: (Cell | null)[][] = [h.map((x) => str(x, S.header))];
    for (const r of ex.history) rows.push([{ t: 'd', v: r.at }, str(r.item), str(r.action), str(r.user), num(r.rev, S.int), str(r.changes), str(r.reason)]);
    extra.push({ name: 'Histórico', rows, widths: [16, 34, 20, 18, 8, 70, 40], freezeRow: 1, filter: `A1:G${rows.length}` });
  }
  if (ex.progressive) {
    const p = ex.progressive;
    const rows: (Cell | null)[][] = [
      [str(`Progressiva ${p.road} — PK ${formatPk(p.from)} a ${formatPk(p.to)}`, S.title)],
      [str('Cobertura por medições', S.bold), str(`${Math.round(p.coverage * 100)} %`)],
      ...p.warnings.map((w) => [str('Aviso', S.bold), str(w)]),
      [],
      ['PK início', 'PK fim', 'Tipo', 'Designação', 'Detalhe', 'Quantidade', 'Proveniência do PK', 'Fração no intervalo', 'Avisos'].map((x) => str(x, S.header)),
      ...p.items.map((i) => [str(formatPk(i.pkA)), str(formatPk(i.pkB)), str(i.kind === 'medicao' ? 'Medição' : 'Elemento'), str(i.label), str(i.detail), str(i.quantity), str(i.pkNote), num(i.inside, S.num2), str(i.warnings.join(' '))]),
    ];
    extra.push({ name: 'Progressiva', rows, widths: [12, 12, 10, 28, 28, 14, 30, 10, 50] });
  }

  const sheets: Sheet[] = [
    { name: 'Resumo', rows: summary, widths: [22, 14, 18, 14, 18, 14] },
    { name: 'Medições', rows: measureRows, widths: [6, 30, 16, 10, 10, 10, 14, 12, 12, 8, 14, 8, 14, 12, 18, 10, 40, 16, 16, 16, 8, 40, 12], freezeRow: 1, filter: `A1:${colName(MEASURE_COLUMNS.length - 1)}${Math.max(1, last)}` },
    { name: 'Por estrada', rows: roads, widths: [26, 12, 18, 14, 18, 14], freezeRow: 1 },
    ...extra,
  ];

  return packWorkbook(sheets, {
    title: `${m.title} — ${m.projectName}`,
    creator: m.generatedBy,
    created: m.generatedAt,
    names: `<definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">'Medições'!$A$1:$${colName(MEASURE_COLUMNS.length - 1)}$${Math.max(1, last)}</definedName>`,
  });
}

/** Ficheiro .xlsx com as folhas dadas (e as imagens incorporadas nele, sem ligações externas). */
export function packWorkbook(sheets: Sheet[], o: { title: string; creator: string; created: Date; names?: string; styles?: string; theme?: string }): Uint8Array {
  const draws = sheets.flatMap((s, i) => (s.images?.length ? [{ sheet: i + 1, images: s.images }] : []));
  // cada imagem diferente é guardada uma só vez
  const media: { bytes: Uint8Array; name: string }[] = [];
  const mediaName = (im: SheetImage) => {
    const had = media.find((y) => y.bytes === im.bytes);
    if (had) return had.name;
    const name = `image${media.length + 1}.${im.ext}`;
    media.push({ bytes: im.bytes, name });
    return name;
  };
  const drawFiles = draws.flatMap((d, k) => drawingFiles(d.sheet, k + 1, d.images, mediaName));
  const enc = new TextEncoder();
  const files = [
    {
      name: '[Content_Types].xml',
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        (media.length ? '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>' : '') +
        draws.map((_, k) => `<Override PartName="/xl/drawings/drawing${k + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('') +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        (o.theme ? '<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' : '') +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    },
    {
      name: '_rels/.rels',
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
    },
    {
      name: 'docProps/core.xml',
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        `<dc:title>${xmlEsc(o.title)}</dc:title><dc:creator>${xmlEsc(o.creator)}</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${o.created.toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>`,
    },
    {
      name: 'xl/workbook.xml',
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
        (o.names ? `<definedNames>${o.names}</definedNames>` : '') +
        '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${o.theme ? `<Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>` : ''}</Relationships>`,
    },
    { name: 'xl/styles.xml', xml: o.styles ?? STYLES },
    ...(o.theme ? [{ name: 'xl/theme/theme1.xml', xml: o.theme }] : []),
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, xml: sheetXml(s) })),
    ...drawFiles,
  ];
  return zipStore([...files.map((f) => ({ name: f.name, data: enc.encode(f.xml) })), ...media.map((x) => ({ name: `xl/media/${x.name}`, data: x.bytes }))], o.created);
}

const EMU = 9525; // por píxel
function drawingFiles(sheet: number, k: number, images: SheetImage[], mediaName: (i: SheetImage) => string): { name: string; xml: string }[] {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const names = [...new Set(images.map(mediaName))];
  const anchors = images
    .map((im, i) => {
      const size = `cx="${Math.round(im.width * EMU)}" cy="${Math.round(im.height * EMU)}"`;
      return (
        `<xdr:oneCellAnchor><xdr:from><xdr:col>${im.col}</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>${im.row}</xdr:row><xdr:rowOff>38100</xdr:rowOff></xdr:from>` +
        `<xdr:ext ${size}/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="Imagem ${i + 1}" descr="${xmlEsc(im.alt)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
        `<xdr:blipFill><a:blip r:embed="rId${names.indexOf(mediaName(im)) + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
        `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`
      );
    })
    .join('');
  return [
    { name: `xl/worksheets/_rels/sheet${sheet}.xml.rels`, xml: `${head}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${k}.xml"/></Relationships>` },
    { name: `xl/drawings/_rels/drawing${k}.xml.rels`, xml: `${head}<Relationships xmlns="${PKG}">${names.map((n, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/image" Target="../media/${n}"/>`).join('')}</Relationships>` },
    {
      name: `xl/drawings/drawing${k}.xml`,
      xml: `${head}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}">${anchors}</xdr:wsDr>`,
    },
  ];
}
