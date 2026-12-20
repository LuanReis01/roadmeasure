/**
 * PDF e Excel das folhas de medições e dos diários. Geradores próprios (sem bibliotecas nem rede).
 * As linhas não levam imagem. Nas outras marcações vai a guardada com a medição; sem desenho validado vai a imagem
 * "pendente", identificada como tal. As proporções nunca são alteradas.
 */
import { A4, PdfDoc, fit, wrap, type RGB } from '../report/pdfDoc';
import { S, num, packWorkbook, str, type Cell, type Sheet, type SheetImage } from '../report/xlsx';
import {
  ACTION_LABEL, EQUIP_LABEL, FUNC_LABEL, PAINT_KIND_LABEL, POSITION_LABEL, STATUS_LABEL, TEXT_SECTIONS, TYPE_LABEL, byGroup, fmt, fmtDay, fmtFactor, lineArea, lineName, measuredOf, needsImage, paintKind, qtyText, totals, uniqueLines, workedHours,
  type MarkType, type ProdFunc, type ProdLine, type TextSection,
} from './model';
import { lineImageKey } from './markArt';
import { docNumber, docTitle } from './docRepo';
import { PLACEHOLDER, placeholderPixels, placeholderPng } from './placeholderPng';
import type { ProdDoc } from './types';

export interface ExportImage {
  png: Uint8Array;
  /** para o PDF (fundo branco); ausente quando não foi possível converter */
  jpeg?: Uint8Array;
  width: number;
  height: number;
}
export interface ExportInput {
  doc: ProdDoc;
  /** folhas associadas (no diário) */
  linked: ProdDoc[];
  projectName: string;
  generatedBy: string;
  generatedAt: Date;
  appVersion: string;
  images: Map<string, ExportImage>;
  /** miniaturas JPEG das fotografias (id → bytes e dimensões) */
  photos: Map<string, { jpeg: Uint8Array; width: number; height: number }>;
  /** Folha de Medição com medições de várias folhas: cabeçalho próprio, sem os estados de um registo só */
  sheet?: SheetInfo;
}
export interface SheetInfo {
  title: string;
  note: string;
  approved: boolean;
  project: string;
  period: string;
  identity: [string, string][];
  /** data e empreitada de cada medição, quando variam */
  extra: Map<string, string>;
}

const stamp = (iso: string) => new Date(iso).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' });
const fitBox = (w: number, h: number, bw: number, bh: number) => {
  const k = Math.min(bw / w, bh / h);
  return { w: w * k, h: h * k };
};
const funcName = (f: string) => FUNC_LABEL[f as ProdFunc] ?? (f ? f : 'sem função atribuída');
/** Aviso que acompanha qualquer documento que ainda não seja oficial. */
export function statusNote(d: ProdDoc): string {
  if (d.opId || d.pendingSubmit) return `Estado na base central: ${STATUS_LABEL[d.status]}. Inclui dados deste aparelho ainda por enviar — sem valor de aprovação.`;
  return d.status === 'aprovado' ? `Aprovado${d.version > 1 ? ` (revisão ${d.version - 1})` : ''}.` : `Estado: ${STATUS_LABEL[d.status]}. Documento não aprovado.`;
}

const titleOf = (i: ExportInput) => i.sheet?.title ?? docTitle(i.doc);
const noteOf = (i: ExportInput) => i.sheet?.note ?? statusNote(i.doc);
const paintLabel = (i: ExportInput) => {
  const k = paintKind(i.doc.data, [i.doc, ...i.linked].flatMap((d) => d.data.lines));
  return k ? PAINT_KIND_LABEL[k] : '';
};
const identity = (i: ExportInput): [string, string][] => i.sheet?.identity ?? [
  ['Empreitada', i.projectName], ['N.º', docNumber(i.doc)], ['Cliente', i.doc.data.cliente], ['Data', fmtDay(i.doc.data.date)],
  ['Local', i.doc.data.local], ['Centro de custo', i.doc.data.centroCusto], ['Chefe de equipa', i.doc.data.chefe], [i.doc.kind === 'diario' ? 'Resp. registo' : 'Responsável', i.doc.data.responsavel],
  ...(i.doc.kind === 'diario' ? ([['Tipo de pintura', paintLabel(i)]] as [string, string][]) : []),
];

// ───────────────────────────── PDF ─────────────────────────────
const M = 36;
const W = A4.w - 2 * M;
const BOTTOM = A4.h - 46;
const DARK: RGB = [0.06, 0.09, 0.16];
const GREY: RGB = [0.4, 0.45, 0.5];
const LIGHT: RGB = [0.89, 0.91, 0.94];
const AMBER: RGB = [0.7, 0.35, 0];
// imagem | código | designação | configuração | fator | quantidade | un | área
const COLS = [52, 56, 158, 63, 46, 58, 24, 66] as const;
const X = COLS.reduce<number[]>((a, w) => [...a, a[a.length - 1] + w], [M]);

export function buildProdPdf(i: ExportInput): Uint8Array {
  const doc = new PdfDoc();
  let ph: { name: string; width: number; height: number } | undefined;
  const pending = () => (ph ??= doc.addGray(placeholderPixels(), PLACEHOLDER.width, PLACEHOLDER.height));
  const reg = new Map<string, { name: string; width: number; height: number }>();
  const imageOf = (hash: string | null) => {
    if (!hash) return pending();
    const had = reg.get(hash);
    if (had) return had;
    const j = i.images.get(hash)?.jpeg;
    const r = (j && doc.addJpeg(j)) || null;
    if (r) reg.set(hash, r);
    return r ?? pending();
  };
  let y = 0;
  const page = () => {
    doc.addPage();
    y = M;
  };
  const ensure = (h: number, onNew?: () => void) => {
    if (y + h <= BOTTOM) return;
    page();
    onNew?.();
  };
  const heading = (s: string) => {
    ensure(44);
    y += 10;
    doc.text(M, y + 10, s, { size: 12, bold: true, color: DARK });
    y += 15;
    doc.line(M, y, M + W, y, LIGHT, 1);
    y += 6;
  };
  const para = (label: string, text: string) => {
    if (!text.trim()) return;
    const lines = wrap(text, W - 130, 9);
    lines.forEach((l, n) => {
      ensure(12);
      if (n === 0) doc.text(M, y + 9, fit(label, 122, 9, true), { size: 9, bold: true, color: GREY });
      doc.text(M + 130, y + 9, l, { size: 9 });
      y += 12;
    });
    y += 2;
  };
  const table = (head: string[], widths: number[], rows: string[][], right: number[] = []) => {
    const row = (cells: string[], bold: boolean) => {
      const wrapped = cells.map((c, k) => wrap(c, widths[k] - 6, 8, bold));
      const h = Math.max(...wrapped.map((w) => w.length)) * 10 + 4;
      ensure(h, bold ? undefined : () => row(head, true));
      if (bold) doc.rect(M, y, W, h, { fill: LIGHT });
      let x = M;
      wrapped.forEach((ls, k) => {
        ls.forEach((l, n) => doc.text(right.includes(k) ? x + widths[k] - 3 : x + 3, y + 10 + n * 10, l, { size: 8, bold, align: right.includes(k) ? 'right' : 'left' }));
        x += widths[k];
      });
      y += h;
      if (!bold) doc.line(M, y, M + W, y, LIGHT, 0.5);
    };
    row(head, true);
    for (const r of rows) row(r, false);
    y += 4;
  };

  const lineHead = () => {
    doc.rect(M, y, W, 15, { fill: LIGHT });
    ['Imagem', 'Código RST', 'Designação', 'Configuração', 'Fator', 'Quantidade', 'Un.', 'Área (m²)'].forEach((h, k) =>
      doc.text(k >= 4 && k !== 6 ? X[k + 1] - 3 : X[k] + 3, y + 10, h, { size: 8, bold: true, align: k >= 4 && k !== 6 ? 'right' : 'left' }),
    );
    y += 15;
  };
  const sumRow = (label: string, v: number, strong = false) => {
    ensure(16);
    if (strong) doc.rect(M, y, W, 15, { fill: LIGHT });
    doc.text(X[7] - 3, y + 10.5, label, { size: 8.5, bold: true, align: 'right' });
    doc.text(X[8] - 3, y + 10.5, `${fmt(v)} m²`, { size: 8.5, bold: true, align: 'right' });
    y += 16;
  };
  const measures = (lines: ProdLine[]) => {
    for (const type of ['spray', 'manual'] as MarkType[]) {
      const ls = lines.filter((l) => l.type === type);
      if (!ls.length) continue;
      heading(`Pintura ${TYPE_LABEL[type]}`);
      lineHead();
      for (const g of byGroup(ls)) {
        ensure(48, lineHead);
        doc.text(M + 3, y + 11, g.group, { size: 9, bold: true, color: DARK });
        y += 15;
        for (const l of g.lines) {
          const name = wrap(lineName(l), COLS[2] - 6, 8.5);
          const conf = (l.config || '—').split(' · ').filter(Boolean).map((t) => t.replace('traço/espaço ', 't/e '));
          const extra = [l.position && (l.position === 'guias' ? `Guias: ${qtyText(l)}` : POSITION_LABEL[l.position]), l.bars && qtyText(l), i.sheet?.extra.get(l.id), l.zone && `Local: ${l.zone}`, l.notes].filter(Boolean).flatMap((t) => wrap(t as string, COLS[2] - 6, 7.5));
          const key = lineImageKey(l);
          const pic = needsImage(l) || (key && i.images.get(key)?.jpeg);
          const h = Math.max(pic ? 36 : 20, name.length * 10.5 + extra.length * 9 + 8);
          ensure(h, lineHead);
          if (pic) {
            const im = imageOf(key);
            const b = fitBox(im.width, im.height, COLS[0] - 6, 32);
            doc.image(im.name, X[0] + (COLS[0] - b.w) / 2, y + (h - b.h) / 2, b.w, b.h);
          }
          const mid = y + h / 2 + 3;
          doc.text(X[1] + 3, mid, fit(l.code || '—', COLS[1] - 6, 8.5), { size: 8.5 });
          name.forEach((t, n) => doc.text(X[2] + 3, y + 11 + n * 10.5, t, { size: 8.5 }));
          extra.forEach((t, n) => doc.text(X[2] + 3, y + 11 + name.length * 10.5 + n * 9, t, { size: 7.5, color: GREY }));
          conf.forEach((t, n) => doc.text(X[3] + 3, mid + (n - (conf.length - 1) / 2) * 10, fit(t, COLS[3] - 6, 8.5), { size: 8.5 }));
          doc.text(X[5] - 3, mid, l.factor === null ? 'por conf.' : fmtFactor(l.factor), { size: 8.5, align: 'right' });
          doc.text(X[6] - 3, mid, fmt(l.qty, l.unit === 'un' ? 0 : 2), { size: 8.5, align: 'right' });
          doc.text(X[6] + 3, mid, l.unit, { size: 8.5 });
          doc.text(X[8] - 3, mid, fmt(lineArea(l)), { size: 8.5, align: 'right' });
          y += h;
          doc.line(M, y, M + W, y, LIGHT, 0.5);
        }
        sumRow(`Subtotal ${g.group}`, g.area);
      }
      sumRow(`Área total ${TYPE_LABEL[type]}`, totals(ls).total, true);
    }
  };

  // —— cabeçalho e identificação ——
  page();
  const d = i.doc.data;
  doc.text(M, y + 16, fit(titleOf(i), W, 16, true), { size: 16, bold: true, color: DARK });
  y += 24;
  for (const l of wrap(noteOf(i), W, 9, true)) {
    doc.text(M, y + 9, l, { size: 9, bold: true, color: (i.sheet ? i.sheet.approved : i.doc.status === 'aprovado' && !i.doc.opId) ? [0.05, 0.45, 0.25] : AMBER });
    y += 12;
  }
  y += 6;
  const ids = identity(i);
  for (let k = 0; k < ids.length; k += 2) {
    ids.slice(k, k + 2).forEach(([a, b], c) => {
      const x = M + (c * W) / 2;
      doc.text(x, y + 9, a, { size: 8.5, color: GREY });
      doc.text(x + 78, y + 9, fit(b || '—', W / 2 - 84, 9.5, true), { size: 9.5, bold: true });
    });
    y += 15;
  }

  // —— medições e totais ——
  const all = uniqueLines([...d.lines, ...i.linked.flatMap((f) => f.data.lines)]);
  const t = totals(all);
  measures(d.lines);
  if (i.linked.length) {
    heading('Folhas de medições associadas');
    table(['Folha', 'Data', 'Estado', 'Spray (m²)', 'Manual (m²)', 'Total (m²)'], [130, 70, 125, 66, 66, 66], i.linked.map((f) => {
      const x = totals(f.data.lines);
      return [docNumber(f), fmtDay(f.data.date), STATUS_LABEL[f.status], fmt(x.spray), fmt(x.manual), fmt(x.total)];
    }), [3, 4, 5]);
    for (const f of i.linked) {
      heading(docTitle(f));
      measures(f.data.lines);
    }
  }
  if (all.length) {
    heading('Resumo da área efetiva');
    table(['Grupo', 'Tipo', 'Medições', 'Área (m²)'], [270, 90, 73, 90], byGroup(all).map((g) => [g.group, TYPE_LABEL[g.lines[0].type], String(g.lines.length), fmt(g.area)]), [2, 3]);
    sumRow('Total Spray', t.spray);
    sumRow('Total Manual', t.manual);
    sumRow('Total geral', t.total, true);
    if (t.pending) para('Atenção', `${t.pending} medição(ões) com o fator por confirmar não estão incluídas nas somas.`);
    if (all.some((l) => needsImage(l) && !lineImageKey(l))) para('Imagens', 'As marcações com "imagem pendente" ainda não têm desenho técnico validado no catálogo.');
    para('Cálculo', 'Área efetiva = fator do catálogo × quantidade. O fator é o da versão do catálogo em vigor quando a medição foi registada.');
  }

  // —— diário ——
  if (i.doc.kind === 'diario') {
    if (d.equipa.length) {
      heading('Trabalhadores');
      const hours = d.equipa.map(workedHours);
      table(['Trabalhador', 'Função', 'Entrada', 'Saída', 'Pausa (min)', 'Horas', 'Observações'], [130, 85, 42, 42, 56, 42, 126], d.equipa.map((e, k) => [e.nome, e.funcao, e.entrada || '—', e.saida || '—', String(e.pausaMin || 0), fmt(hours[k]), e.obs ?? '']), [4, 5]);
      para('Total de horas', fmt(hours.reduce<number>((a, h) => a + (h ?? 0), 0)));
    }
    if (d.meios.length) {
      heading('Viaturas e equipamentos');
      table(['Tipo', 'Viatura / equipamento', 'Horas', 'Avarias ou indisponibilidades', 'Observações'], [105, 135, 40, 130, 113], d.meios.map((e) => [EQUIP_LABEL[e.tipo], e.nome, fmt(e.horas, 0), e.avaria || '—', e.obs ?? '']), [2]);
    }
    if (d.materiais.length) {
      heading('Materiais');
      table(['Material', 'Cor', 'Lote', 'Quantidade', 'Observações'], [140, 70, 85, 78, 150], d.materiais.map((m) => [m.tipo, m.cor, m.lote, `${fmt(m.qtd, 0)} ${m.unidade}`, m.obs]), [3]);
    }
    for (const k of Object.keys(TEXT_SECTIONS) as TextSection[]) {
      const f = TEXT_SECTIONS[k].fields.filter(([n]) => d.textos[k]?.[n]?.trim());
      if (!f.length) continue;
      heading(TEXT_SECTIONS[k].title);
      for (const [n, label] of f) para(label, d.textos[k]![n]);
    }
  }
  if (d.notes.trim()) {
    heading('Observações');
    para('Notas', d.notes);
  }

  // —— fotografias (do registo e das folhas associadas) ——
  const shots = [i.doc, ...i.linked].flatMap((x) => x.data.photos.map((p) => ({ p, line: x.data.lines.find((l) => l.id === p.lineId), of: x })));
  if (shots.length) {
    heading('Fotografias');
    const cw = (W - 12) / 2;
    for (let k = 0; k < shots.length; k += 2) {
      ensure(196);
      shots.slice(k, k + 2).forEach(({ p, line, of }, c) => {
        const x = M + c * (cw + 12);
        const ph = i.photos.get(p.id);
        const im = ph && doc.addJpeg(ph.jpeg);
        if (im) {
          const b = fitBox(im.width, im.height, cw, 150);
          doc.image(im.name, x, y, b.w, b.h);
        } else {
          doc.rect(x, y, cw, 150, { stroke: LIGHT });
          doc.text(x + cw / 2, y + 78, 'Fotografia não disponível neste aparelho', { size: 8, color: GREY, align: 'center' });
        }
        doc.text(x, y + 161, fit(`Foto ${k + c + 1} · ${stamp(p.at)} · ${p.by}${of === i.doc ? '' : ` · ${docNumber(of)}`}`, cw, 8), { size: 8, color: GREY });
        const cap = [line && lineName(line), p.caption].filter(Boolean).join(' — ');
        if (cap) wrap(cap, cw, 8.5).slice(0, 2).forEach((l, n) => doc.text(x, y + 172 + n * 10, l, { size: 8.5 }));
      });
      y += 196;
    }
  }

  // —— validações ——
  // medições de várias folhas: o estado está no cabeçalho
  if (!i.sheet) heading('Validações e histórico de estados');
  if (i.doc.events.length)
    table(['Data', 'Ação', 'Pessoa', 'Função', 'Notas / motivo'], [78, 105, 95, 105, 140], i.doc.events.map((e) => [stamp(e.at), `${ACTION_LABEL[e.action] ?? e.action}${e.version > 1 ? ` (rev. ${e.version - 1})` : ''}`, e.user, funcName(e.func), [e.reason, e.notes].filter(Boolean).join(' — ')]));
  else if (!i.sheet) para('Estado', 'Registo ainda só neste aparelho: sem submissão nem validações.');

  const foot = `${i.projectName} · ${titleOf(i)} · gerado em ${stamp(i.generatedAt.toISOString())} por ${i.generatedBy} · RoadMeasure ${i.appVersion}`;
  doc.pages.forEach((p, n) => {
    const keep = doc.pages.length;
    doc.pages.push(p); // escreve na página n
    doc.line(M, A4.h - 34, M + W, A4.h - 34, LIGHT, 0.5);
    doc.text(M, A4.h - 22, fit(foot, W - 70, 7.5), { size: 7.5, color: GREY });
    doc.text(M + W, A4.h - 22, `página ${n + 1} de ${keep}`, { size: 7.5, color: GREY, align: 'right' });
    doc.pages.pop();
  });
  return doc.build({ title: `${titleOf(i)} — ${i.projectName}`, author: i.generatedBy, created: i.generatedAt });
}

// ───────────────────────────── Excel ─────────────────────────────

export const XLSX_COLUMNS = ['Tipo', 'Grupo', 'Código', 'Designação', 'Imagem', 'Fator', 'Quantidade', 'Unidade', 'Área efetiva (m²)', 'Localização / zona', 'Observações', 'Versão do catálogo', 'Registo', 'Data', 'Estado', 'Chefe de equipa', 'Empreitada', 'Configuração', 'Posição', 'Medido (antes do × 2 das guias)'] as const;
const IMG = { w: 78, h: 52 };
export interface XlsxRow {
  line: ProdLine;
  doc: ProdDoc;
  project: string;
}

/** Folha "Medições" (área por fórmula, imagens incorporadas) e folha "Resumo" (somas por fórmula). */
export function measureSheets(rows: XlsxRow[], images: Map<string, ExportImage>): Sheet[] {
  const ph: ExportImage = { png: placeholderPng(), ...PLACEHOLDER };
  const pics: SheetImage[] = [];
  const heights = new Map<number, number>();
  const body = rows.map(({ line: l, doc: d, project }, k): (Cell | null)[] => {
    const r = k + 2;
    const key = lineImageKey(l);
    const im = (key && images.get(key)) || (needsImage(l) ? ph : null);
    if (im) {
      const b = fitBox(im.width, im.height, IMG.w, IMG.h);
      pics.push({ row: k + 1, col: 4, bytes: im.png, ext: 'png', width: b.w, height: b.h, alt: im === ph ? `Imagem pendente: ${lineName(l)}` : lineName(l) });
      heights.set(k + 1, 45);
    }
    const area = lineArea(l);
    return [
      str(TYPE_LABEL[l.type], S.mid), str(l.group, S.mid), str(l.code, S.mid), str(lineName(l), S.mid), null,
      l.factor === null ? str('por confirmar', S.mid) : num(l.factor, S.num6),
      num(l.qty, S.num6), str(l.unit, S.mid),
      area === null ? null : { t: 'f', f: `F${r}*G${r}`, v: area, s: S.num3 },
      str(l.zone, S.mid), str(l.notes, S.mid), num(l.catalogVersion, S.int0), str(docTitle(d), S.mid), str(fmtDay(d.data.date), S.mid), str(STATUS_LABEL[d.status], S.mid), str(d.data.chefe, S.mid), str(project, S.mid), str(l.bars ? qtyText(l) : (l.config ?? ''), S.mid), str(l.position ? POSITION_LABEL[l.position] : '', S.mid), num(measuredOf(l), S.num6),
    ];
  });
  const last = Math.max(2, rows.length + 1);
  const rng = (c: string) => `'Medições'!$${c}$2:$${c}$${last}`;
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = rows.map((r) => r.line);
  const t = totals(lines);
  const groups = (['spray', 'manual'] as MarkType[]).flatMap((type) => byGroup(lines.filter((l) => l.type === type)).map((g) => ({ type, ...g })));
  const firstG = 5;
  const lastG = firstG + groups.length - 1;
  const summary: (Cell | null)[][] = [
    [str('Resumo da área efetiva', S.title)],
    [str('Área = fator do catálogo × quantidade. As somas são fórmulas sobre a folha Medições.')],
    [],
    ['Tipo', 'Grupo', 'Medições', 'Área efetiva (m²)'].map((h) => str(h, S.header)),
    ...groups.map((g): (Cell | null)[] => {
      const cond = `${rng('A')},${q(TYPE_LABEL[g.type])},${rng('B')},${q(g.group)}`;
      return [str(TYPE_LABEL[g.type]), str(g.group), { t: 'f', f: `COUNTIFS(${cond})`, v: g.lines.length, s: S.int }, { t: 'f', f: `SUMIFS(${rng('I')},${cond})`, v: g.area, s: S.num3 }];
    }),
    [],
    ...(['spray', 'manual'] as MarkType[]).map((type): (Cell | null)[] => [str(`Total ${TYPE_LABEL[type]}`, S.bold), null, { t: 'f', f: `COUNTIF(${rng('A')},${q(TYPE_LABEL[type])})`, v: lines.filter((l) => l.type === type).length, s: S.int }, { t: 'f', f: `SUMIF(${rng('A')},${q(TYPE_LABEL[type])},${rng('I')})`, v: t[type], s: S.num3 }]),
    [str('Total geral', S.bold), null, { t: 'f', f: `SUM(C${lastG + 2}:C${lastG + 3})`, v: t.lines, s: S.totalInt }, { t: 'f', f: `SUM(D${lastG + 2}:D${lastG + 3})`, v: t.total, s: S.total3 }],
    ...(t.pending ? [[], [str(`${t.pending} medição(ões) com o fator por confirmar não entram nas somas.`, S.bold)]] : []),
  ];
  return [
    { name: 'Medições', rows: [XLSX_COLUMNS.map((h) => str(h, S.header)), ...body], fitWidth: true, widths: [9, 18, 14, 42, 13, 11, 12, 9, 14, 24, 28, 10, 30, 12, 18, 20, 26, 24, 11, 18], freezeRow: 1, filter: `A1:T${last}`, images: pics, heights },
    { name: 'Resumo', rows: summary, fitWidth: true, widths: [18, 24, 12, 20] },
  ];
}

export function buildProdXlsx(i: ExportInput): Uint8Array {
  const d = i.doc.data;
  const seen = new Set<string>();
  const rows: XlsxRow[] = [i.doc, ...i.linked].flatMap((x) => x.data.lines.filter((l) => !seen.has(l.id) && !!seen.add(l.id)).map((line) => ({ line, doc: x, project: i.projectName })));
  const head = (h: string[]) => h.map((x) => str(x, S.header));
  const kv = (a: string, b: string): (Cell | null)[] => [str(a, S.bold), str(b, S.wrap)];
  const info: (Cell | null)[][] = [[str(docTitle(i.doc), S.title)], [str(statusNote(i.doc), S.bold)], [], ...identity(i).map(([a, b]) => kv(a, b)), ...(d.notes ? [kv('Observações', d.notes)] : [])];
  if (i.linked.length) info.push([], [str('Folhas associadas', S.bold)], ...i.linked.map((f) => [str(docTitle(f)), str(STATUS_LABEL[f.status])]));
  if (i.doc.kind === 'diario') {
    const first = info.length + 4;
    if (d.equipa.length) {
      info.push([], [str('Trabalhadores', S.title)], head(['Trabalhador', 'Função', 'Entrada', 'Saída', 'Pausas (min)', 'Horas', 'Observações']));
      d.equipa.forEach((e) => info.push([str(e.nome), str(e.funcao), str(e.entrada), str(e.saida), num(e.pausaMin || 0, S.int), num(workedHours(e)), str(e.obs ?? '')]));
      info.push([str('Total de horas', S.bold), null, null, null, null, { t: 'f', f: `SUM(F${first}:F${first + d.equipa.length - 1})`, v: d.equipa.reduce((a, e) => a + (workedHours(e) ?? 0), 0), s: S.totalNum }]);
    }
    if (d.meios.length) info.push([], [str('Viaturas e equipamentos', S.title)], head(['Tipo', 'Viatura / equipamento', 'Horas', 'Avarias ou indisponibilidades', 'Observações']), ...d.meios.map((e) => [str(EQUIP_LABEL[e.tipo]), str(e.nome), num(e.horas), str(e.avaria), str(e.obs ?? '')]));
    if (d.materiais.length) info.push([], [str('Materiais', S.title)], head(['Material', 'Cor', 'Lote', 'Quantidade', 'Unidade', 'Observações']), ...d.materiais.map((m) => [str(m.tipo), str(m.cor), str(m.lote), num(m.qtd), str(m.unidade), str(m.obs)]));
    for (const k of Object.keys(TEXT_SECTIONS) as TextSection[]) {
      const f = TEXT_SECTIONS[k].fields.filter(([n]) => d.textos[k]?.[n]?.trim());
      if (f.length) info.push([], [str(TEXT_SECTIONS[k].title, S.title)], ...f.map(([n, label]) => kv(label, d.textos[k]![n])));
    }
  }
  const sheets: Sheet[] = [{ name: i.doc.kind === 'diario' ? 'Registo Diário' : 'Identificação', rows: info, fitWidth: true, widths: [32, 46, 14, 16, 16, 30, 34] }, ...measureSheets(rows, i.images)];
  const shots = [i.doc, ...i.linked].flatMap((x) => x.data.photos.map((p) => ({ p, x })));
  if (shots.length) {
    const images: SheetImage[] = [];
    const heights = new Map<number, number>();
    sheets.push({
      name: 'Fotografias',
      rows: [head(['Fotografia', 'Data', 'Autor', 'Registo', 'Medição', 'Referência']), ...shots.map(({ p, x }, k) => {
        const ph = i.photos.get(p.id);
        if (ph) {
          const b = fitBox(ph.width, ph.height, 180, 130);
          images.push({ row: k + 1, col: 0, bytes: ph.jpeg, ext: 'jpeg', width: b.w, height: b.h, alt: p.caption || 'Fotografia' });
          heights.set(k + 1, 104);
        }
        const l = x.data.lines.find((y) => y.id === p.lineId);
        return [ph ? null : str('não disponível neste aparelho', S.mid), { t: 'd', v: p.at } as Cell, str(p.by, S.mid), str(docTitle(x), S.mid), str(l ? lineName(l) : '', S.mid), str(p.caption, S.mid)];
      })],
      fitWidth: true,
      widths: [27, 16, 20, 30, 34, 34],
      images,
      heights,
    });
  }
  sheets.push({
    name: 'Validações',
    rows: [head(['Data', 'Ação', 'Estado anterior', 'Estado novo', 'Pessoa', 'Função', 'Motivo', 'Observações', 'Versão']), ...i.doc.events.map((e) => [{ t: 'd', v: e.at } as Cell, str(ACTION_LABEL[e.action] ?? e.action), str(e.from ? STATUS_LABEL[e.from] : ''), str(STATUS_LABEL[e.to]), str(e.user), str(funcName(e.func)), str(e.reason), str(e.notes), num(e.version, S.int)])],
    fitWidth: true,
    widths: [16, 26, 22, 22, 22, 24, 34, 34, 8],
    freezeRow: 1,
  });
  return packWorkbook(sheets, { title: `${docTitle(i.doc)} — ${i.projectName}`, creator: i.generatedBy, created: i.generatedAt });
}

/** Folha de Medição em Excel: identificação, medições (com as imagens no ficheiro) e resumo com subtotais. */
export function buildSheetXlsx(rows: XlsxRow[], images: Map<string, ExportImage>, s: SheetInfo, o: { generatedBy: string; generatedAt: Date }): Uint8Array {
  const info: (Cell | null)[][] = [[str(s.title, S.title)], [str(s.note, S.bold)], [], ...s.identity.map(([a, b]): (Cell | null)[] => [str(a, S.bold), str(b, S.wrap)])];
  return packWorkbook([{ name: 'Identificação', rows: info, fitWidth: true, widths: [32, 60] }, ...measureSheets(rows, images)], { title: s.title, creator: o.generatedBy, created: o.generatedAt });
}

/** Excel do painel: todas as medições filtradas, de vários registos. */
export function buildPeriodXlsx(rows: XlsxRow[], images: Map<string, ExportImage>, o: { title: string; by: string; at: Date }): Uint8Array {
  return packWorkbook(measureSheets(rows, images), { title: o.title, creator: o.by, created: o.at });
}
