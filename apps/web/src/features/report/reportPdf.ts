/**
 * Relatório em PDF (A4 vertical): identificação (projeto, utilizador, data, unidades), totais,
 * totais por tipo e por estrada, mapa das medições (desenho vetorial a partir das geometrias —
 * sem imagens de servidores de mapas), tabela das medições com total e notas de método.
 * Cada página tem rodapé com projeto, data, autor e "página i de N".
 */
import { formatPk, orthoOutline, type LonLat } from '@roadmeasure/geo';
import { STATE_LABEL } from '../elements/catalog';
import { splitAtBreaks } from '../../map/measureLayer';
import { A4, PdfDoc, fit, wrap, type RGB } from './pdfDoc';
import { describeFilters, fmtDate, fmtNum, fmtQty, type GroupTotal, type Report, type ReportRow, type Totals } from './reportModel';

const M = 40; // margem
const W = A4.w - 2 * M;
const BOTTOM = A4.h - 50;
const GREY: RGB = [0.4, 0.45, 0.5];
const LIGHT: RGB = [0.89, 0.91, 0.94];
const DARK: RGB = [0.06, 0.09, 0.16];
const KIND_COLOR: Record<string, RGB> = {
  linha: [0.02, 0.45, 0.75],
  area: [0.85, 0.47, 0.02],
  pontos: [0.55, 0.2, 0.7],
  distancia: [0.1, 0.55, 0.3],
  percurso: [0.86, 0.15, 0.15],
  rotunda: [0.75, 0.1, 0.45],
  'meia-rotunda': [0.75, 0.1, 0.45],
};
const lighten = (c: RGB, k = 0.75): RGB => c.map((v) => v + (1 - v) * k) as RGB;

export interface PdfExtras {
  /** Eixos de estradas para fundo do mapa (opcional, ex.: Rede Rodoviária Nacional). */
  background?: LonLat[][];
  backgroundAttribution?: string;
  /** Miniaturas JPEG das fotografias (id → bytes), para a folha de fotografias (opcional). */
  photoImages?: Map<string, Uint8Array>;
}

class Writer {
  doc = new PdfDoc();
  y = 0;
  constructor(readonly rep: Report) {
    this.newPage();
  }
  newPage() {
    this.doc.addPage();
    this.y = M;
  }
  ensure(h: number) {
    if (this.y + h > BOTTOM) {
      this.newPage();
      return true;
    }
    return false;
  }
  heading(s: string) {
    this.ensure(40);
    this.y += 8;
    this.doc.text(M, this.y + 10, s, { size: 12, bold: true, color: DARK });
    this.y += 16;
    this.doc.line(M, this.y, M + W, this.y, LIGHT, 1);
    this.y += 8;
  }
}

/** Tabela de totais (por tipo / por estrada / geral). */
function totalsTable(w: Writer, first: string, groups: (GroupTotal | (Totals & { label: string }))[], totalRow?: Totals) {
  const cols = [
    { h: first, w: 155, align: 'left' as const },
    { h: 'Medições', w: 60, align: 'right' as const },
    { h: 'Comprimento (m)', w: 85, align: 'right' as const },
    { h: 'Área (m²)', w: 70, align: 'right' as const },
    { h: 'Área pintada (m²)', w: 85, align: 'right' as const },
    { h: 'Unidades', w: 60, align: 'right' as const },
  ];
  const cell = (row: string[], bold = false, fill?: RGB) => {
    w.ensure(16);
    if (fill) w.doc.rect(M, w.y, W, 15, { fill });
    let x = M;
    row.forEach((v, i) => {
      const c = cols[i];
      const tx = c.align === 'right' ? x + c.w - 4 : x + 4;
      w.doc.text(tx, w.y + 10.5, fit(v, c.w - 8, 8.5, bold), { size: 8.5, bold, align: c.align });
      x += c.w;
    });
    w.y += 15;
  };
  const vals = (t: Totals & { label: string }) => [t.label, String(t.count), fmtNum(t.lengthM), fmtNum(t.areaM2), fmtNum(t.paintedM2), fmtNum(t.units, 0)];
  cell(cols.map((c) => c.h), true, LIGHT);
  groups.forEach((g) => cell(vals(g)));
  if (totalRow) {
    w.doc.line(M, w.y, M + W, w.y, DARK, 0.8);
    cell(vals({ ...totalRow, label: 'Total' }), true);
  }
}

/** Projeção Web Mercator (metros) — só para desenhar. */
const merc = ([lon, lat]: LonLat): [number, number] => [(lon * Math.PI * 6378137) / 180, 6378137 * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];

function niceLength(maxM: number): number {
  const p = 10 ** Math.floor(Math.log10(maxM));
  for (const k of [5, 2, 1]) if (k * p <= maxM) return k * p;
  return p;
}

function drawMap(w: Writer, rows: ReportRow[], extras: PdfExtras) {
  const all = rows.flatMap((r) => r.coords);
  if (!all.length) return;
  const H = 330;
  w.ensure(H + 30);
  const box = { x: M, y: w.y, w: W, h: H };
  const pts = all.map(merc);
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  // margem e mínimo de 200 m de extensão
  const span = Math.max(maxX - minX, maxY - minY, 200);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const scale = Math.min((box.w - 40) / Math.max(maxX - minX, span * 0.3), (box.h - 40) / Math.max(maxY - minY, span * 0.3));
  const toPage = (p: LonLat): [number, number] => {
    const [x, y] = merc(p);
    return [box.x + box.w / 2 + (x - cx) * scale, box.y + box.h / 2 - (y - cy) * scale];
  };
  const d = w.doc;
  d.rect(box.x, box.y, box.w, box.h, { fill: [0.98, 0.98, 0.97], stroke: GREY, width: 0.6 });
  d.clipStart(box.x, box.y, box.w, box.h);
  // fundo: eixos de estradas
  for (const line of extras.background ?? []) d.path(line.map(toPage), { stroke: [0.78, 0.8, 0.83], width: 1.2 });
  for (const r of rows) {
    const c = KIND_COLOR[r.kind];
    if (r.kind === 'area') d.path(r.coords.map(toPage), { fill: lighten(c), stroke: c, width: 1, close: true });
    else if (r.kind === 'pontos') r.coords.forEach((p) => { const [x, y] = toPage(p); d.circle(x, y, 2.2, { fill: c }); });
    else if (r.kind === 'rotunda' || r.kind === 'meia-rotunda') d.path(orthoOutline(r.kind, r.coords).map(toPage), { stroke: c, width: 1.8 });
    else if (r.kind === 'percurso') splitAtBreaks(r.coords, r.breaks).forEach((part) => d.path(part.map(toPage), { stroke: c, width: 1.6 }));
    else if (r.role === 'guias' || r.role === 'ambos') {
      // guias: uma linha de cada lado (traço largo com o interior a branco); com o eixo, mais uma ao meio
      d.path(r.coords.map(toPage), { stroke: c, width: 5 });
      d.path(r.coords.map(toPage), { stroke: [1, 1, 1], width: 2.8 });
      if (r.role === 'ambos') d.path(r.coords.map(toPage), { stroke: c, width: 0.9, dash: [4, 2] });
    } else d.path(r.coords.map(toPage), { stroke: c, width: 1.8, dash: r.kind === 'distancia' ? [4, 2] : undefined });
  }
  // números (ligam ao Nº da tabela)
  for (const r of rows) {
    const [x, y] = toPage(r.coords[0]);
    const label = String(r.n);
    const lw = Math.max(10, label.length * 5 + 4);
    d.rect(x - lw / 2, y - 14, lw, 10, { fill: [1, 1, 1], stroke: KIND_COLOR[r.kind], width: 0.6 });
    d.text(x, y - 6.3, label, { size: 6.5, bold: true, align: 'center', color: DARK });
  }
  d.clipEnd();
  // escala (metros reais na latitude central) e norte
  const latC = (Math.atan(Math.sinh(cy / 6378137)) * 180) / Math.PI;
  const mPerPt = Math.cos((latC * Math.PI) / 180) / scale;
  const len = niceLength(mPerPt * 120);
  const lenPt = len / mPerPt;
  const sx = box.x + 12;
  const sy = box.y + box.h - 14;
  d.rect(sx - 4, sy - 14, lenPt + 50, 20, { fill: [1, 1, 1] });
  d.line(sx, sy, sx + lenPt, sy, DARK, 1.5);
  d.line(sx, sy - 3, sx, sy + 1, DARK, 1);
  d.line(sx + lenPt, sy - 3, sx + lenPt, sy + 1, DARK, 1);
  d.text(sx + lenPt + 4, sy + 2, len >= 1000 ? `${fmtNum(len / 1000, len % 1000 ? 1 : 0)} km` : `${len} m`, { size: 7.5 });
  const nx = box.x + box.w - 16;
  const ny = box.y + 14;
  d.path([[nx, ny], [nx - 5, ny + 14], [nx, ny + 10], [nx + 5, ny + 14]], { fill: DARK, close: true });
  d.text(nx, ny - 2, 'N', { size: 8, bold: true, align: 'center' });
  w.y += H + 4;
  // legenda
  const kinds = [...new Set(rows.map((r) => r.kind))];
  let lx = M;
  for (const k of kinds) {
    const label = rows.find((r) => r.kind === k)!.kindLabel;
    d.line(lx, w.y + 6, lx + 14, w.y + 6, KIND_COLOR[k], 2.5);
    d.text(lx + 18, w.y + 9, label, { size: 7.5, color: GREY });
    lx += 30 + label.length * 4.2;
  }
  const attr = ['Desenho esquemático (Web Mercator), sem imagem de fundo', extras.background?.length ? extras.backgroundAttribution : null].filter(Boolean).join(' · ');
  d.text(M + W, w.y + 9, fit(attr, W - (lx - M) - 10, 7, false), { size: 7, color: GREY, align: 'right' });
  w.y += 18;
}

const TABLE = [
  { h: 'Nº', w: 22, align: 'right' as const },
  { h: 'Nome', w: 128, align: 'left' as const },
  { h: 'Tipo', w: 66, align: 'left' as const },
  { h: 'Estrada / PK', w: 100, align: 'left' as const },
  { h: 'Quantidade', w: 76, align: 'right' as const },
  { h: 'Área pintada', w: 64, align: 'right' as const },
  { h: 'Criada', w: W - 22 - 128 - 66 - 100 - 76 - 64, align: 'left' as const },
];

function tableHeader(w: Writer) {
  w.doc.rect(M, w.y, W, 15, { fill: LIGHT });
  let x = M;
  for (const c of TABLE) {
    w.doc.text(c.align === 'right' ? x + c.w - 4 : x + 4, w.y + 10.5, c.h, { size: 8, bold: true, align: c.align });
    x += c.w;
  }
  w.y += 15;
}

function measureTable(w: Writer, rows: ReportRow[], totals: Totals) {
  if (!rows.length) {
    w.doc.text(M, w.y + 10, 'Sem medições para a seleção indicada.', { size: 9, color: GREY });
    w.y += 20;
    return;
  }
  tableHeader(w);
  rows.forEach((r, i) => {
    const road = r.road ? `${r.road}${r.pkStart ? ` ${r.pkStart}–${r.pkEnd}` : ''}` : '—';
    const detail = [
      `${r.author} · rev. ${r.rev}`,
      r.formula,
      r.excluded ? `não contado ${fmtNum(r.excluded)} m` : null,
      r.gpsAccuracy !== null ? `GPS ± ${fmtNum(r.gpsAccuracy, 0)} m` : null,
      r.pkNote,
      r.notes ? `Obs.: ${r.notes}` : null,
      r.warnings.length ? `Aviso: ${r.warnings.join(' ')}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const detailLines = wrap(detail, W - 30, 7).slice(0, 3);
    const h = 13 + detailLines.length * 9 + 3;
    if (w.ensure(h)) tableHeader(w);
    if (i % 2 === 1) w.doc.rect(M, w.y, W, h, { fill: [0.97, 0.975, 0.98] });
    const vals = [String(r.n), r.name, r.kindLabel, road, fmtQty(r.quantity, r.unit), r.painted !== null ? `${fmtNum(r.painted)} m²` : '', fmtDate(r.createdAt).slice(0, 10)];
    let x = M;
    TABLE.forEach((c, j) => {
      const tx = c.align === 'right' ? x + c.w - 4 : x + 4;
      w.doc.text(tx, w.y + 10, fit(vals[j], c.w - 8, 8.5, j === 0), { size: 8.5, bold: j === 0, align: c.align });
      x += c.w;
    });
    detailLines.forEach((l, k) => w.doc.text(M + 26, w.y + 20 + k * 9, l, { size: 7, color: GREY }));
    w.y += h;
  });
  w.ensure(32);
  w.doc.line(M, w.y, M + W, w.y, DARK, 0.8);
  const parts = [`${totals.count} medições`, `${fmtNum(totals.lengthM)} m`, `${fmtNum(totals.areaM2)} m² (áreas)`, `${fmtNum(totals.paintedM2)} m² pintados`, `${fmtNum(totals.units, 0)} un`];
  w.doc.text(M + 4, w.y + 11, `Total: ${parts.join(' · ')}`, { size: 9, bold: true });
  w.y += 20;
}

interface Col {
  h: string;
  w: number;
  align?: 'left' | 'right';
}

/** Tabela simples (E13): uma linha principal e, opcionalmente, uma linha de detalhe em cinzento. */
function listTable(w: Writer, cols: Col[], rows: { vals: string[]; detail?: string }[], empty: string) {
  if (!rows.length) {
    w.doc.text(M, w.y + 10, empty, { size: 9, color: GREY });
    w.y += 20;
    return;
  }
  const head = () => {
    w.doc.rect(M, w.y, W, 15, { fill: LIGHT });
    let x = M;
    for (const c of cols) {
      w.doc.text(c.align === 'right' ? x + c.w - 4 : x + 4, w.y + 10.5, c.h, { size: 8, bold: true, align: c.align ?? 'left' });
      x += c.w;
    }
    w.y += 15;
  };
  head();
  rows.forEach((r, i) => {
    const lines = r.detail ? wrap(r.detail, W - 30, 7).slice(0, 2) : [];
    const h = 13 + lines.length * 9 + 3;
    if (w.ensure(h)) head();
    if (i % 2 === 1) w.doc.rect(M, w.y, W, h, { fill: [0.97, 0.975, 0.98] });
    let x = M;
    cols.forEach((c, j) => {
      w.doc.text(c.align === 'right' ? x + c.w - 4 : x + 4, w.y + 10, fit(r.vals[j] ?? '', c.w - 8, 8.5, false), { size: 8.5, align: c.align ?? 'left' });
      x += c.w;
    });
    lines.forEach((l, k) => w.doc.text(M + 26, w.y + 20 + k * 9, l, { size: 7, color: GREY }));
    w.y += h;
  });
  w.y += 6;
}

function bullets(w: Writer, items: string[], color: RGB = [0.2, 0.22, 0.26]) {
  for (const t of items)
    for (const [i, l] of wrap(t, W - 12, 8).entries()) {
      w.ensure(11);
      if (i === 0) w.doc.text(M, w.y + 8, '•', { size: 8, color: GREY });
      w.doc.text(M + 10, w.y + 8, l, { size: 8, color });
      w.y += 11;
    }
}

/** Secções E13: progressiva, inventário e fotografias (só quando pedidas). */
function extraSections(w: Writer, rep: Report, images?: Map<string, Uint8Array>) {
  const ex = rep.extras;
  if (ex.progressive) {
    const p = ex.progressive;
    w.heading(`Progressiva ${p.road} — PK ${formatPk(p.from)} a ${formatPk(p.to)} (cobertura por medições ${Math.round(p.coverage * 100)} %)`);
    if (p.warnings.length) bullets(w, p.warnings, [0.55, 0.3, 0.02]);
    listTable(
      w,
      [{ h: 'PK', w: 92 }, { h: 'Tipo', w: 52 }, { h: 'Designação', w: 150 }, { h: 'Detalhe', w: 140 }, { h: 'Quantidade', w: W - 434, align: 'right' }],
      p.items.map((i) => ({
        vals: [i.pkA === i.pkB ? formatPk(i.pkA) : `${formatPk(i.pkA)}–${formatPk(i.pkB)}`, i.kind === 'medicao' ? 'Medição' : 'Elemento', i.label, i.detail, i.quantity],
        detail: [`PK ${i.pkNote}`, ...i.warnings].join(' · '),
      })),
      'Sem itens no intervalo.',
    );
  }
  if (ex.elements) {
    w.heading(`Inventário de elementos (${ex.elements.length})`);
    if (ex.elementTotals?.length) bullets(w, ex.elementTotals.map((t) => `${t.category}: ${t.count} (${Object.entries(t.byState).map(([k, n]) => `${STATE_LABEL[k as keyof typeof STATE_LABEL]} ${n}`).join(', ')})`));
    listTable(
      w,
      [{ h: 'Nº', w: 24, align: 'right' }, { h: 'Categoria / tipo', w: 170 }, { h: 'Estrada / PK', w: 110 }, { h: 'Estado', w: 70 }, { h: 'Criado', w: W - 374 }],
      ex.elements.map((e) => ({
        vals: [String(e.n), `${e.category} · ${e.type}`, e.road ? `${e.road}${e.pk ? ` ${e.pk}` : ''}` : '—', e.state, fmtDate(e.createdAt).slice(0, 10)],
        detail: [`${e.author} · rev. ${e.rev}`, e.geom, e.position, e.pkNote ? `PK ${e.pkNote}` : null, e.sentido ? `sentido ${e.sentido}` : null, e.photos ? `${e.photos} fotografia(s)` : null, e.notes ? `Obs.: ${e.notes}` : null].filter(Boolean).join(' · '),
      })),
      'Sem elementos para a seleção indicada.',
    );
  }
  if (ex.photos) {
    w.heading(`Fotografias (${ex.photos.length})`);
    if (ex.photoNote) bullets(w, [ex.photoNote], [0.55, 0.3, 0.02]);
    listTable(
      w,
      [{ h: 'Nº', w: 24, align: 'right' }, { h: 'Ficheiro', w: 150 }, { h: 'Hora', w: 80 }, { h: 'Estrada / PK (estimado)', w: W - 254 }],
      ex.photos.map((p) => ({
        vals: [String(p.n), p.fileName, fmtDate(p.takenAt), p.place || '—'],
        detail: [p.outside ? `Fora da estrada/PK escolhidos (${p.outside})` : null, p.position, p.linkedTo ? `ligada a ${p.linkedTo}` : null, p.note ? `Nota: ${p.note}` : null, `SHA-256 ${p.sha256.slice(0, 16)}…`].filter(Boolean).join(' · '),
      })),
      'Sem fotografias para a seleção indicada.',
    );
    if (images && ex.photos.length) photoSheet(w, ex.photos, images);
  }
  if (ex.history) {
    w.heading(`Histórico de alterações (${ex.history.length})`);
    bullets(w, ['Todas as alterações registadas neste aparelho para as medições e os elementos deste relatório (quem, quando, revisão, antes → depois e motivo). Geometrias resumidas ao número de pontos.'], GREY);
    listTable(
      w,
      [{ h: 'Data', w: 82 }, { h: 'Item', w: 190 }, { h: 'Ação', w: 96 }, { h: 'Autor', w: W - 404 }, { h: 'Rev.', w: 36, align: 'right' }],
      ex.history.map((h) => ({ vals: [fmtDate(h.at), h.item, h.action, h.user, String(h.rev)], detail: [h.changes, h.reason ? `Motivo: ${h.reason}` : null].filter(Boolean).join(' · ') })),
      'Sem alterações registadas para a seleção indicada.',
    );
  }
}

/** Folha de fotografias: miniaturas (cópia reduzida) em 2 colunas, com nº, hora e local estimado. */
function photoSheet(w: Writer, photos: NonNullable<Report['extras']['photos']>, images: Map<string, Uint8Array>) {
  const withImg = photos.filter((p) => images.has(p.id));
  w.heading(`Folha de fotografias (${withImg.length} de ${photos.length})`);
  bullets(w, ['Imagens a partir da cópia reduzida, em tamanho de miniatura; o original fica intacto no aparelho (SHA-256 na lista acima).'], GREY);
  if (withImg.length < photos.length) bullets(w, [`${photos.length - withImg.length} fotografia(s) sem imagem no relatório (sem cópia reduzida legível neste aparelho, ou acima do limite de imagens).`], GREY);
  const GAP = 12;
  const CW = (W - GAP) / 2;
  const BOX = 175;
  const CELL = BOX + 34;
  for (let i = 0; i < withImg.length; i += 2) {
    w.ensure(CELL);
    for (let k = 0; k < 2 && i + k < withImg.length; k++) {
      const p = withImg[i + k];
      const x = M + k * (CW + GAP);
      const y = w.y;
      w.doc.rect(x, y, CW, BOX, { fill: [0.96, 0.97, 0.98] });
      const im = w.doc.addJpeg(images.get(p.id)!);
      if (im) {
        const s = Math.min(CW / im.width, BOX / im.height);
        const iw = im.width * s;
        const ih = im.height * s;
        w.doc.image(im.name, x + (CW - iw) / 2, y + (BOX - ih) / 2, iw, ih);
      } else w.doc.text(x + CW / 2, y + BOX / 2, 'Imagem não legível', { size: 8, color: GREY, align: 'center' });
      w.doc.text(x, y + BOX + 11, fit(`${p.n}. ${fmtDate(p.takenAt)} · ${p.place || 'sem estrada/PK'}`, CW, 8, true), { size: 8, bold: true, color: DARK });
      w.doc.text(x, y + BOX + 22, fit([p.outside ? `fora da estrada/PK (${p.outside})` : null, p.position, p.linkedTo ? `ligada a ${p.linkedTo}` : null].filter(Boolean).join(' · ') || p.fileName, CW, 7), { size: 7, color: GREY });
    }
    w.y += CELL + 6;
  }
}

export function buildPdf(rep: Report, extras: PdfExtras = {}): Uint8Array {
  const w = new Writer(rep);
  const m = rep.meta;
  const d = w.doc;
  // cabeçalho
  d.rect(0, 0, A4.w, 74, { fill: DARK });
  d.text(M, 34, m.title, { size: 18, bold: true, color: [1, 1, 1] });
  d.text(M, 54, fit(m.projectName, W - 120, 11), { size: 11, color: [0.8, 0.85, 0.9] });
  d.text(M + W, 34, 'RoadMeasure', { size: 10, bold: true, color: [0.5, 0.75, 0.95], align: 'right' });
  w.y = 92;
  const info: [string, string][] = [
    ['Projeto', m.projectName],
    ['Gerado por', m.generatedBy],
    ['Data', fmtDate(m.generatedAt)],
    ['Seleção', describeFilters(m.filters)],
    ['Unidades', 'metros (m), metros quadrados (m²), unidades (un)'],
  ];
  for (const [k, v] of info) {
    d.text(M, w.y + 9, k, { size: 9, bold: true, color: GREY });
    d.text(M + 80, w.y + 9, fit(v, W - 80, 9), { size: 9 });
    w.y += 14;
  }
  w.heading('Totais');
  totalsTable(w, 'Tipo', rep.byKind, rep.totals);
  if (rep.byRoad.length) {
    w.heading('Por estrada');
    totalsTable(w, 'Estrada', rep.byRoad);
  }
  if (rep.rows.length) {
    w.heading('Mapa das medições');
    drawMap(w, rep.rows, extras);
  }
  w.heading(`Medições (${rep.rows.length})`);
  measureTable(w, rep.rows, rep.totals);
  extraSections(w, rep, extras.photoImages);
  w.heading('Notas');
  for (const t of rep.notes) {
    for (const [i, l] of wrap(t, W - 12, 8).entries()) {
      w.ensure(11);
      if (i === 0) d.text(M, w.y + 8, '•', { size: 8, color: GREY });
      d.text(M + 10, w.y + 8, l, { size: 8, color: [0.2, 0.22, 0.26] });
      w.y += 11;
    }
  }
  // rodapés
  const total = d.pages.length;
  const foot = `RoadMeasure ${m.appVersion} · ${m.projectName} · gerado em ${fmtDate(m.generatedAt)} por ${m.generatedBy}`;
  d.pages.forEach((p, i) => {
    const tmp = new PdfDoc();
    tmp.addPage();
    tmp.line(M, A4.h - 34, M + W, A4.h - 34, LIGHT, 0.6);
    tmp.text(M, A4.h - 22, fit(foot, W - 80, 7), { size: 7, color: GREY });
    tmp.text(M + W, A4.h - 22, `Página ${i + 1} de ${total}`, { size: 7, color: GREY, align: 'right' });
    p.push(...tmp.pages[0]);
  });
  return d.build({ title: `${m.title} — ${m.projectName}`, author: m.generatedBy, subject: describeFilters(m.filters), created: m.generatedAt });
}
