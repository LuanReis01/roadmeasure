/** Medir sinalização → Pinturas: escolha, medida no mapa, área, folha do dia, registo diário e exportações. Dados FICTÍCIOS. */
import './browser-env';
import { beforeEach, describe, expect, it } from 'vitest';
import { geodesicDestination, type LonLat } from '@roadmeasure/geo';
import { measureDb } from '../src/features/measure/db';
import { useMeasureStore } from '../src/features/measure/measureStore';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { addToSheet, createDoc, deleteDoc, docLines, freeSheets, linksByMeasurement, requestSubmit, saveData, setPosition, updateLine } from '../src/features/producao/docRepo';
import { CATEGORIES, categoryOf, configOf, fixedPosition, hasPosition, lineArea, measuredOf, newLine, paintKind, passes, qtyText, roundQty, totals, type Category } from '../src/features/producao/model';
import { trackPaint, usePaintFlow } from '../src/features/producao/paintFlow';
import { measuredQty } from '../src/features/producao/paintTools';
import { buildProdPdf, buildProdXlsx, buildSheetXlsx } from '../src/features/producao/prodExport';
import { NO_FILTER, dashRows } from '../src/features/producao/prodStats';
import { sheetInfo, virtualDoc } from '../src/features/producao/sheetExport';
import { winAnsi } from '../src/features/report/pdfDoc';
import { unzipStore } from '../src/features/report/zip';

const PROJ = 'local';
const A: LonLat = [-8.2, 39.48];
const B = geodesicDestination(A, 90, 100);
const item = (id: string) => CATALOG_SEED.find((c) => c.id === id)!;
const choice = (id: string, variant = '') => ({ item: item(id), variant });
const docs = () => measureDb.prodDocs.toArray();
const flow = () => usePaintFlow.getState();
const line = (id: string, qty: number, o: { measurementId?: string } = {}) => newLine(item(id), { qty, by: 'Ana', ...o });
const pdfHas = (b: Uint8Array, s: string) => Buffer.from(b).toString('latin1').includes(winAnsi(s).map((c) => c.toString(16).padStart(2, '0')).join(''));

async function drawLine(id: string) {
  flow().go({ at: 'medir', choice: choice(id), tool: 'linha' });
  const st = useMeasureStore.getState();
  st.startDraw('linha');
  st.addVertex(A);
  st.addVertex(B);
  return (await useMeasureStore.getState().finish())!;
}

beforeEach(async () => {
  await Promise.all([measureDb.measurements.clear(), measureDb.prodDocs.clear(), measureDb.prodLog.clear()]);
  localStorage.clear();
  useMeasureStore.getState().cancel();
  useMeasureStore.getState().setFollowRoad(false);
  flow().close();
  await useMeasureStore.getState().load();
});

describe('categorias da opção Medir', () => {
  it('todos os elementos da tabela estão numa categoria, e nenhuma fica vazia', () => {
    const n: Partial<Record<Category, string[]>> = {};
    for (const c of CATALOG_SEED) (n[categoryOf(c)] ??= []).push(c.id);
    expect(Object.keys(n).sort()).toEqual(Object.keys(CATEGORIES).sort());
    expect(n.setas).toHaveLength(9);
    expect(n.transversais).toEqual(['man-transversais', 'man-stop-barra', 'man-cedencia', 'man-passadeiras', 'man-ciclistas', 'man-bandas']);
    expect(n.simbolos).toEqual(['man-triangulo-2', 'man-triangulo-4', 'man-triangulo-322', 'man-deficiencia', 'man-simbolos']);
    expect(n.inscricoes).toEqual(['man-outras-inscricoes', 'man-stop-160', 'man-bus', 'man-inscricao-160', 'man-numeracao', 'man-stop-400']);
    expect(n.outras).toEqual(['man-raias-030', 'man-raias-050', 'man-raias-real', 'man-yellow-box']);
    expect(CATALOG_SEED.filter((c) => c.type === 'spray').every((c) => categoryOf(c) === 'linhas')).toBe(true);
  });

  it('cada linha é única por tipo, largura e traço/espaço', () => {
    const seen = new Set<string>();
    for (const c of CATALOG_SEED.filter((x) => x.type === 'spray')) {
      const k = [c.group, c.width, c.ratio].join('|');
      expect(seen.has(k), k).toBe(false);
      seen.add(k);
    }
    expect(configOf(item('lbt-010-2-5'))).toBe('0,10 m · traço/espaço 2/5');
  });

  it('exemplos do pedido: fator da tabela × quantidade', () => {
    const area = (id: string, qty: number) => lineArea(line(id, qty));
    expect([area('lbc-010', 100), area('lbt-010-2-5', 100), area('guia-dent-010', 100), area('man-seta6-simples', 2), area('man-deficiencia', 3)]).toEqual([10, 2.9, 20, 2.8, 1.152]);
  });
});

describe('eixo e guias', () => {
  const at = (id: string, qty: number, position: 'eixo' | 'guias', measurementId?: string) => newLine(item(id), { qty, by: 'Ana', position, measurementId });

  it('nas guias a medida conta a dobrar; no eixo e nas linhas antigas conta uma vez', () => {
    expect(at('lbc-010', 500, 'guias')).toMatchObject({ qty: 1000, position: 'guias' });
    expect(lineArea(at('lbc-010', 500, 'guias'))).toBe(100);
    expect(lineArea(at('lbc-010', 500, 'eixo'))).toBe(50);
    expect(line('lbc-010', 500)).not.toHaveProperty('position');
    expect([passes(undefined), passes('eixo'), passes('guias')]).toEqual([1, 1, 2]);
    expect(measuredOf(at('lbc-010', 123.45, 'guias'))).toBe(123.45);
    expect([qtyText(at('lbc-010', 500, 'guias')), qtyText(at('lbc-010', 500, 'eixo'))]).toEqual(['2 × 500 ml', '500 ml']);
  });

  it('só as linhas têm posição, e os tipos "Guia…" são sempre guias', () => {
    expect(CATALOG_SEED.filter((c) => !hasPosition(c)).every((c) => c.unit !== 'ml')).toBe(true);
    expect([...new Set(CATALOG_SEED.filter(fixedPosition).map((c) => c.group))]).toEqual(['Guia contínua', 'Guia dentada']);
    expect(fixedPosition(item('man-guia-m18'))).toBeUndefined();
  });

  it('trocar a posição mantém o comprimento medido, sem dobrar duas vezes', async () => {
    const l = line('lbc-010', 500);
    const { docId } = await addToSheet(PROJ, l);
    const now = async () => (await measureDb.prodDocs.get(docId))!.data.lines[0];
    for (const [p, qty] of [['eixo', 500], ['guias', 1000], ['guias', 1000], ['eixo', 500]] as const) {
      await setPosition(docId, l.id, p);
      expect(await now()).toMatchObject({ position: p, qty });
    }
  });

  it('a mesma medida pode dar o eixo e as guias, mas não as guias duas vezes', async () => {
    const m = await drawLine('lbc-010');
    await addToSheet(PROJ, at('lbc-010', 100, 'eixo', m.id));
    await addToSheet(PROJ, at('lbc-010', 100, 'guias', m.id));
    await expect(addToSheet(PROJ, at('lbc-010', 100, 'guias', m.id))).rejects.toThrow('já está em Pinturas');
    expect(totals((await docs())[0].data.lines).total).toBe(30);
  });

  it('a posição escolhida sobrevive ao percurso GPS e sai no PDF', async () => {
    flow().go({ at: 'medir', choice: { ...choice('lbc-010'), position: 'guias' }, tool: 'track-carro' });
    trackPaint.started('t9');
    flow().close();
    trackPaint.recovered('t9');
    expect(flow().stage).toMatchObject({ choice: { position: 'guias' } });
    const { docId } = await addToSheet(PROJ, at('lbc-010', 500, 'guias'));
    const doc = (await measureDb.prodDocs.get(docId))!;
    const rows = doc.data.lines.map((l) => ({ line: l, doc, project: 'Obra A' }));
    const base = { doc: virtualDoc(rows), linked: [], projectName: 'Obra A', images: new Map(), photos: new Map(), generatedAt: new Date(), generatedBy: 'Ana', sheet: sheetInfo(rows, { from: '', to: '' }) };
    const b = buildProdPdf(base as unknown as Parameters<typeof buildProdPdf>[0]);
    for (const s of ['Guias: 2 × 500 ml', '100,00 m²']) expect(pdfHas(b, s), s).toBe(true);
  });
});

describe('medir no mapa e adicionar', () => {
  it('a ferramenta acaba e segue para a confirmação, com a medida ligada', async () => {
    const m = await drawLine('lbc-010');
    expect(flow().stage).toMatchObject({ at: 'confirmar', measurementId: m.id, qty: null, choice: { item: { id: 'lbc-010' } } });
    const q = measuredQty(m);
    expect(q.unit).toBe('ml');
    expect(roundQty(q.value)).toBeCloseTo(100, 1);
  });

  it('2 pontos: não mostra o painel antigo de "Guardada" quando há uma marcação', async () => {
    flow().go({ at: 'medir', choice: choice('lbc-010'), tool: 'distancia' });
    const st = useMeasureStore.getState();
    st.startDraw('distancia');
    st.addVertex(A);
    st.addVertex(B);
    await useMeasureStore.getState().finish();
    expect(useMeasureStore.getState().twoPoint).toBeNull();
    expect(flow().stage?.at).toBe('confirmar');
  });

  it('cancelar a ferramenta larga a marcação; medir sem marcação continua como antes', async () => {
    flow().go({ at: 'medir', choice: choice('lbc-010'), tool: 'linha' });
    useMeasureStore.getState().startDraw('linha');
    useMeasureStore.getState().cancel();
    expect(flow().stage).toBeNull();
    const st = useMeasureStore.getState();
    st.startDraw('linha');
    st.addVertex(A);
    st.addVertex(B);
    expect(await useMeasureStore.getState().finish()).not.toBeNull();
    expect(flow().stage).toBeNull();
  });

  it('vai tudo para a mesma folha do dia, mesmo com toques seguidos, e a mesma medida não entra duas vezes', async () => {
    const m = await drawLine('lbc-010');
    const l = line('lbc-010', 100, { measurementId: m.id });
    const r = await Promise.allSettled([addToSheet(PROJ, l), addToSheet(PROJ, line('lbc-010', 100, { measurementId: m.id })), addToSheet(PROJ, line('man-deficiencia', 3))]);
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    const all = await docs();
    expect(all).toHaveLength(1);
    expect(all[0].data.lines.map((x) => x.elementId)).toEqual(['lbc-010', 'man-deficiencia']);
    expect(all[0].data.lines[0]).toMatchObject({ measurementId: m.id, config: '0,10 m', factor: 0.1 });
    expect(linksByMeasurement(all).get(m.id)).toHaveLength(1);
    // outra marcação com a mesma medida é outro trabalho
    await addToSheet(PROJ, line('guia-cont-010', 100, { measurementId: m.id }));
    expect((await docs())[0].data.lines).toHaveLength(3);
  });

  it('folha do dia já submetida: a medição seguinte abre outra, sem mexer na fechada', async () => {
    const { docId } = await addToSheet(PROJ, line('lbc-010', 100));
    await saveData(docId, (d) => ({ ...d, chefe: 'Ana' }));
    await requestSubmit(docId);
    const b = await addToSheet(PROJ, line('lbc-010', 50));
    expect(b.docId).not.toBe(docId);
    expect((await measureDb.prodDocs.get(docId))!.data.lines).toHaveLength(1);
  });

  it('alterar ou apagar a medida no mapa não muda a medição de pintura em silêncio', async () => {
    const m = await drawLine('lbc-010');
    const { docId } = await addToSheet(PROJ, line('lbc-010', 100, { measurementId: m.id }));
    await useMeasureStore.getState().update(m.id, { coords: [A, geodesicDestination(A, 90, 200)] });
    await useMeasureStore.getState().remove(m.id);
    expect((await measureDb.prodDocs.get(docId))!.data.lines[0].qty).toBe(100);
  });

  it('percurso GPS: a marcação espera pelo fim da revisão, mesmo com a aplicação reaberta', () => {
    flow().go({ at: 'medir', choice: choice('lbc-010'), tool: 'track-carro' });
    trackPaint.started('t1');
    flow().close(); // aplicação fechada e reaberta
    trackPaint.reviewed('outro', 'm0');
    expect(flow().stage).toBeNull();
    trackPaint.recovered('t1');
    expect(flow().stage?.at).toBe('medir');
    trackPaint.reviewed('t1', 'm1');
    expect(flow().stage).toMatchObject({ at: 'confirmar', measurementId: 'm1' });
    flow().close();
    trackPaint.reviewed('t1', 'm1'); // rever outra vez não volta a perguntar
    expect(flow().stage).toBeNull();
    flow().go({ at: 'medir', choice: choice('lbc-010'), tool: 'track-pe' });
    trackPaint.started('t2');
    trackPaint.reviewed('t2', null); // sem medida
    expect(flow().stage).toBeNull();
  });
});

describe('registo diário', () => {
  it('nasce com as medições do dia associadas, e cada uma só entra num diário', async () => {
    const { docId } = await addToSheet(PROJ, line('lbc-010', 100));
    await addToSheet(PROJ, line('man-seta6-simples', 2));
    const d = await createDoc(PROJ, 'diario');
    expect(d.data.folhas).toEqual([docId]);
    const all = await docs();
    const { every } = docLines(d, all);
    expect(totals(every)).toMatchObject({ spray: 10, manual: 2.8, total: 12.8, lines: 2 });
    expect(totals(dashRows(all, NO_FILTER).map((r) => r.line)).total).toBe(12.8); // não soma a folha e o diário
    expect(paintKind(d.data, every)).toBe('ambos');
    expect((await createDoc(PROJ, 'diario')).data.folhas).toEqual([]);
    expect((await createDoc(PROJ, 'diario', { date: '2020-01-01' })).data.folhas).toEqual([]);
  });

  it('diário eliminado liberta as medições para outro', async () => {
    const { docId } = await addToSheet(PROJ, line('lbc-010', 100));
    const d = await createDoc(PROJ, 'diario');
    expect(freeSheets(await docs(), d.data.date)).toEqual([]);
    await deleteDoc(d.id);
    expect(freeSheets(await docs(), d.data.date).map((x) => x.id)).toEqual([docId]);
  });
});

describe('exportações', () => {
  const meta = { generatedBy: 'Ana', generatedAt: new Date('2026-12-19T12:00:00Z') };
  async function rows() {
    const { docId } = await addToSheet(PROJ, line('lbt-010-2-5', 100));
    await addToSheet(PROJ, line('man-deficiencia', 3));
    const l = (await measureDb.prodDocs.get(docId))!.data.lines[1];
    await updateLine(docId, l.id, { zone: 'Parque norte' });
    const other = await createDoc('p2', 'folha', { date: '2026-01-05' });
    await saveData(other.id, (d) => ({ ...d, lines: [line('lbc-010', 100)] }));
    return dashRows(await docs(), NO_FILTER).map((r) => ({ ...r, project: r.doc.projectId === 'p2' ? 'Obra B' : 'Obra A' }));
  }

  it('Folha de Medição: junta medições de várias folhas, com totais separados', async () => {
    const r = await rows();
    const sheet = sheetInfo(r, { from: '', to: '' });
    const b = buildProdPdf({ doc: virtualDoc(r), linked: [], projectName: sheet.project, ...meta, appVersion: 'v0', images: new Map(), photos: new Map(), sheet });
    for (const s of ['Folha de Medição', 'Obra A, Obra B', 'Pintura Spray', 'Pintura Manual', 'Configuração', 't/e 2/5', 'Local: Parque norte', '12,90 m²', 'Total geral', '14,052 m²', '0 de 3 medições aprovadas. As restantes ainda não têm valor de aprovação.']) expect(pdfHas(b, s), s).toBe(true);
    expect(pdfHas(b, 'Validações e histórico')).toBe(false);
    const f = unzipStore(buildSheetXlsx(r, new Map(), sheet, meta));
    const text = (n: string) => new TextDecoder().decode(f.get(n)!);
    expect(text('xl/worksheets/sheet1.xml')).toContain('Obra A, Obra B');
    expect(text('xl/worksheets/sheet2.xml')).toContain('traço/espaço 2/5');
    expect(text('xl/worksheets/sheet3.xml')).toContain('<v>14.052</v>');
    expect((await docs()).length).toBe(2); // exportar não cria registos
  });

  it('Registo Diário de Produção: nome, tipo de pintura, trabalhadores, ferramentas e observações', async () => {
    await addToSheet(PROJ, line('lbc-010', 100));
    const { id } = await createDoc(PROJ, 'diario');
    const d = await saveData(id, (x) => ({
      ...x,
      equipa: [{ id: '1', nome: 'Rui', funcao: 'Pintor', entrada: '08:00', saida: '17:00', pausaMin: 60, obs: 'Saiu mais cedo' }, { id: '2', nome: 'Eva', funcao: '', entrada: '08:00', saida: '12:00', pausaMin: 0 }],
      meios: [{ id: '3', tipo: 'ferramenta', nome: 'Rolo', horas: null, avaria: '', obs: 'Emprestado' }],
    }));
    const input = { doc: d, linked: docLines(d, await docs()).linked.map((x) => x.doc), projectName: 'Obra A', ...meta, appVersion: 'v0', images: new Map(), photos: new Map() };
    const b = buildProdPdf(input);
    for (const s of ['Registo Diário de Produção', 'Tipo de pintura', 'Spray', 'Saiu mais cedo', 'Ferramenta', 'Emprestado', '10,00 m²']) expect(pdfHas(b, s), s).toBe(true);
    const x = new TextDecoder().decode(unzipStore(buildProdXlsx(input)).get('xl/worksheets/sheet1.xml')!);
    for (const s of ['Registo Diário de Produção', 'Saiu mais cedo', 'Ferramenta', 'Emprestado']) expect(x).toContain(s);
  });
});
