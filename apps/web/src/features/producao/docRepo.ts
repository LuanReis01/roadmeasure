/**
 * Folhas de medições e diários no aparelho. Tudo se faz sem rede; o ESTADO (submetido, validado,
 * aprovado…) só muda quando a base central o confirma — aqui guarda-se, no máximo, um pedido de
 * submissão por enviar.
 */
import { scoped } from '../../store/account';
import { measureDb } from '../measure/db';
import { assertWritable } from '../measure/projects';
import { userName } from '../pk/identity';
import { roleOf, withRole } from '../measure/lineRole';
import { KIND_LABEL, STATUS_LABEL, POSITION_LABEL, barsQty, configOf, isLocked, isVoid, lineName, passes, measuredOf, qtyText, submitProblems, uniqueLines, type CatalogItem, type DocData, type DocKind, type LinePosition, type ProdFunc, type ProdLine } from './model';
import type { ProdDoc, ProdLogRow, ProdSettings } from './types';

const who = () => userName() || '—';
const now = () => new Date().toISOString();
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Quem pode corrigir um registo já submetido (o servidor volta a verificar). */
export function canFix(doc: ProdDoc, mine: ProdFunc[]): boolean {
  if (!['submetido', 'em-validacao', 'validado'].includes(doc.status)) return false;
  const step = doc.workflow && doc.step !== null ? doc.workflow[doc.step] : null;
  return mine.some((f) => f === 'administrativo' || f === 'responsavel_obra' || f === 'direcao_producao' || f === step);
}

/** Porque é que o registo não se pode alterar agora (null = pode). */
export function lockReason(doc: ProdDoc, fixing = false): string | null {
  if (doc.deletedAt) return 'O registo foi eliminado.';
  if (doc.pendingSubmit) return 'O registo está pronto a submeter: anule a submissão para o alterar.';
  if (doc.conflict) return 'Há duas versões deste registo: escolha primeiro qual fica.';
  if (isLocked(doc.status) && !fixing) return `O registo está "${STATUS_LABEL[doc.status]}" e não pode ser alterado.`;
  return null;
}

export const docNumber = (d: Pick<ProdDoc, 'kind' | 'no' | 'data'>) =>
  d.data.number.trim() || (d.no === null ? 'n.º por atribuir' : `${d.kind === 'folha' ? 'FM' : 'DP'}-${String(d.no).padStart(4, '0')}`);
export const docTitle = (d: Pick<ProdDoc, 'kind' | 'no' | 'data' | 'version'>) => `${KIND_LABEL[d.kind]} ${docNumber(d)}${d.version > 1 ? ` (revisão ${d.version - 1})` : ''}`;

/** Registo novo; os dados que raramente mudam vêm da empreitada ou do registo anterior. */
export async function createDoc(projectId: string, kind: DocKind, o: { date?: string } = {}): Promise<ProdDoc> {
  await assertWritable(projectId);
  const prev = (await measureDb.prodDocs.where('projectId').equals(projectId).toArray()).filter((d) => !d.deletedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.data;
  const set = await measureDb.prodSettings.get(projectId);
  const survey = (await measureDb.projects.get(projectId))?.survey;
  const date = o.date ?? today();
  // diário: as medições desse dia entram logo na produção, por ligação (nunca por cópia)
  const folhas = kind === 'diario' ? freeSheets(await measureDb.prodDocs.where('projectId').equals(projectId).toArray(), date).map((d) => d.id) : [];
  const at = now();
  const doc: ProdDoc = {
    id: crypto.randomUUID(),
    projectId,
    kind,
    no: null,
    status: 'rascunho',
    version: 1,
    workflow: null,
    step: null,
    data: {
      number: '',
      date,
      cliente: set?.cliente || prev?.cliente || '',
      local: prev?.local || set?.local || survey?.zona || '',
      centroCusto: set?.centroCusto || prev?.centroCusto || '',
      chefe: prev?.chefe || who().replace('—', ''),
      responsavel: prev?.responsavel || survey?.responsavel || '',
      notes: '',
      lines: [],
      photos: [],
      folhas,
      // a equipa costuma ser a mesma: nomes e funções, sem horas
      equipa: kind === 'diario' ? (prev?.equipa ?? []).map((e) => ({ ...e, id: crypto.randomUUID(), entrada: '', saida: '', pausaMin: 0, obs: '' })) : [],
      meios: [],
      materiais: [],
      textos: {},
    },
    deletedAt: null,
    createdAt: at,
    updatedAt: at,
    createdById: null,
    createdBy: who(),
    updatedBy: who(),
    events: [],
    syncRev: null,
    opId: crypto.randomUUID(),
    sent: [],
    reason: '',
    pendingSubmit: null,
    conflict: null,
    syncError: null,
  };
  await measureDb.transaction('rw', measureDb.prodDocs, measureDb.prodLog, async () => {
    await measureDb.prodDocs.add(doc);
    await log(doc.id, ['Registo criado']);
  });
  return doc;
}

async function log(docId: string, changes: string[], discarded?: DocData) {
  if (!changes.length) return;
  const at = now();
  const last = (await measureDb.prodLog.where('docId').equals(docId).sortBy('at')).at(-1);
  // gravações seguidas da mesma pessoa ficam juntas (grava-se a cada campo)
  if (!discarded && last && !last.discarded && last.user === who() && Date.parse(at) - Date.parse(last.at) < 10 * 60_000 && last.changes.length < 200) {
    await measureDb.prodLog.update(last.id, { at, changes: [...new Set([...last.changes, ...changes])] });
    return;
  }
  const row: ProdLogRow = { id: crypto.randomUUID(), docId, at, user: who(), changes };
  if (discarded) row.discarded = discarded;
  await measureDb.prodLog.add(row);
}

const FIELD: Partial<Record<keyof DocData, string>> = {
  number: 'Número', date: 'Data', cliente: 'Cliente', local: 'Local', centroCusto: 'Centro de custo', chefe: 'Chefe de equipa', responsavel: 'Responsável', notes: 'Observações',
  tipoPintura: 'Tipo de pintura', photos: 'Fotografias', folhas: 'Folhas associadas', equipa: 'Equipa', meios: 'Viaturas e equipamentos', materiais: 'Materiais', textos: 'Qualidade, segurança e observações',
};

const posText = (l: ProdLine) => (l.position ? `${POSITION_LABEL[l.position]} ` : '');
/** Resumo legível do que mudou entre duas versões. */
export function diffData(a: DocData, b: DocData): string[] {
  const out: string[] = [];
  for (const k of Object.keys(FIELD) as (keyof DocData)[]) {
    if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    out.push(typeof a[k] === 'string' && k !== 'tipoPintura' ? `${FIELD[k]}: "${a[k] as string}" → "${b[k] as string}"` : `${FIELD[k]} alterado(a)`);
  }
  const was = new Map(a.lines.map((l) => [l.id, l]));
  const is = new Map(b.lines.map((l) => [l.id, l]));
  for (const l of b.lines) {
    const o = was.get(l.id);
    if (!o) out.push(`Medição acrescentada: ${lineName(l)} — ${posText(l)}${qtyText(l)}`);
    else if (o.qty !== l.qty || o.position !== l.position || JSON.stringify(o.bars) !== JSON.stringify(l.bars)) out.push(`${lineName(l)}: ${posText(o)}${qtyText(o)} → ${posText(l)}${qtyText(l)}`);
    else if (o.catalogVersion !== l.catalogVersion) out.push(`${lineName(l)}: catálogo v${o.catalogVersion} → v${l.catalogVersion}`);
    else if (o.zone !== l.zone || o.notes !== l.notes || o.variant !== l.variant) out.push(`${lineName(l)}: localização ou notas`);
  }
  for (const l of a.lines) if (!is.has(l.id)) out.push(`Medição retirada: ${lineName(l)} — ${posText(l)}${qtyText(l)}`);
  return out;
}

async function change(id: string, fn: (d: ProdDoc) => { patch: Partial<ProdDoc>; changes: string[] } | null): Promise<ProdDoc> {
  return measureDb.transaction('rw', measureDb.prodDocs, measureDb.prodLog, measureDb.projects, async () => {
    const d = await measureDb.prodDocs.get(id);
    if (!d) throw new Error('Registo inexistente.');
    await assertWritable(d.projectId);
    const r = fn(d);
    if (!r) return d;
    const next: ProdDoc = { ...d, updatedAt: now(), updatedBy: who(), ...r.patch };
    await measureDb.prodDocs.put(next);
    await log(id, r.changes);
    return next;
  });
}

/** Altera o conteúdo. `reason`: correção de um registo já submetido (só quem tem essa função). */
export function saveData(id: string, fn: (d: DocData) => DocData, reason?: string): Promise<ProdDoc> {
  return change(id, (d) => {
    const lock = lockReason(d, !!reason);
    if (lock) throw new Error(lock);
    const data = fn(d.data);
    if (new Set(data.lines.map((l) => l.id)).size !== data.lines.length) throw new Error('Medição repetida.');
    const changes = diffData(d.data, data);
    if (!changes.length) return null;
    return { patch: { data, opId: crypto.randomUUID(), reason: isLocked(d.status) ? (reason ?? d.reason) : '', syncError: null }, changes };
  });
}

export const addLine = (id: string, l: ProdLine, reason?: string) => saveData(id, (d) => ({ ...d, lines: [...d.lines, l] }), reason);

/** Folhas de um dia com medições, que ainda não estão em nenhum diário. */
export function freeSheets(docs: ProdDoc[], date: string): ProdDoc[] {
  const used = new Set(docs.filter((d) => d.kind === 'diario' && !d.deletedAt && !isVoid(d.status)).flatMap((d) => d.data.folhas));
  return docs.filter((d) => d.kind === 'folha' && !d.deletedAt && !isVoid(d.status) && d.data.date === date && d.data.lines.length > 0 && !used.has(d.id));
}

/** Medições de pintura feitas a partir de cada medida do mapa. */
export function linksByMeasurement(docs: ProdDoc[]): Map<string, { line: ProdLine; doc: ProdDoc }[]> {
  const m = new Map<string, { line: ProdLine; doc: ProdDoc }[]>();
  for (const doc of docs)
    if (!doc.deletedAt && !isVoid(doc.status))
      for (const line of doc.data.lines) if (line.measurementId) m.set(line.measurementId, [...(m.get(line.measurementId) ?? []), { line, doc }]);
  return m;
}

const sheetKey = (projectId: string) => scoped(`roadmeasure.pinturas.folha.${projectId}`);
let queue: Promise<unknown> = Promise.resolve();
/**
 * Junta uma medição à folha do dia DESTE aparelho (cria-a se for preciso). Uma folha por aparelho e
 * dia: duas pessoas a medir ao mesmo tempo não escrevem na mesma folha, e por isso não há conflitos.
 * A mesma medida do mapa não entra duas vezes com a mesma marcação e posição (eixo ou guias).
 */
export const addToSheet = (projectId: string, l: ProdLine) => addAllToSheet(projectId, [l]);
/** Várias medições do mesmo trabalho: entram todas ou nenhuma. */
export function addAllToSheet(projectId: string, lines: ProdLine[]): Promise<{ docId: string }> {
  const job = queue.then(async () => {
    if (lines.some((l) => l.measurementId)) {
      const links = linksByMeasurement(await measureDb.prodDocs.where('projectId').equals(projectId).toArray());
      if (lines.some((l) => l.measurementId && links.get(l.measurementId)?.some((x) => x.line.elementId === l.elementId && x.line.variant === l.variant && x.line.position === l.position)))
        throw new Error('Esta medida já está em Pinturas com a mesma marcação.');
    }
    const known = localStorage.getItem(sheetKey(projectId));
    let doc = known ? await measureDb.prodDocs.get(known) : undefined;
    if (!doc || doc.projectId !== projectId || doc.data.date !== today() || lockReason(doc)) {
      doc = await createDoc(projectId, 'folha');
      localStorage.setItem(sheetKey(projectId), doc.id);
    }
    await saveData(doc.id, (d) => ({ ...d, lines: [...d.lines, ...lines] }));
    return { docId: doc.id };
  });
  queue = job.catch(() => undefined);
  return job;
}

export type LinePatch = Partial<Pick<ProdLine, 'qty' | 'zone' | 'notes' | 'bars'>>;
/** `bars` manda na quantidade; uma quantidade escrita por cima deixa de ter barras. */
function patchLine({ bars, ...l }: ProdLine, p: LinePatch): ProdLine {
  if (p.bars) return { ...l, ...p, qty: barsQty(p.bars) };
  return { ...l, ...(bars && p.qty === undefined ? { bars } : {}), ...p };
}
export const updateLine = (id: string, lineId: string, p: LinePatch, reason?: string) =>
  saveData(id, (d) => ({ ...d, lines: d.lines.map((l) => (l.id === lineId ? patchLine(l, p) : l)) }), reason);
export const removeLines = (id: string, lineIds: string[], reason?: string) =>
  saveData(id, (d) => ({ ...d, lines: d.lines.filter((l) => !lineIds.includes(l.id)), photos: d.photos.map((p) => (p.lineId && lineIds.includes(p.lineId) ? { ...p, lineId: null } : p)) }), reason);
export const removeLine = (id: string, lineId: string, reason?: string) => removeLines(id, [lineId], reason);

/** Muda entre eixo e guias, mantendo o comprimento medido (nas guias conta a dobrar). */
export async function setPosition(id: string, lineId: string, position: LinePosition, reason?: string) {
  const was = (await measureDb.prodDocs.get(id))?.data.lines.find((l) => l.id === lineId);
  const doc = await saveData(id, (d) => ({ ...d, lines: d.lines.map((l) => (l.id === lineId ? { ...l, position, qty: measuredOf(l) * passes(position) } : l)) }), reason);
  // a medida do mapa acompanha, se dizia o mesmo que esta marcação (com eixo e guias, fica como está)
  const m = was?.measurementId ? await measureDb.measurements.get(was.measurementId) : undefined;
  if (m && was?.position && roleOf(m) === was.position && was.position !== position) {
    const { useMeasureStore } = await import('../measure/measureStore');
    await useMeasureStore.getState().update(m.id, { route: withRole(m.route, position) });
  }
  return doc;
}

/** Passa uma medição para a versão atual do catálogo — só por decisão de quem edita. */
export const refreshLine = (id: string, lineId: string, c: CatalogItem, reason?: string) =>
  saveData(
    id,
    (d) => ({
      ...d,
      lines: d.lines.map((l) =>
        l.id !== lineId
          ? l
          : { ...l, catalogVersion: c.version, code: c.code, group: c.group, name: c.name, type: c.type, factor: c.factor, unit: c.unit, config: configOf(c), imageHash: c.images.find((i) => i.label === l.variant)?.hash ?? null },
      ),
    }),
    reason,
  );

/** Pede a submissão. Só fica "Submetido" depois de a base central confirmar. */
export function requestSubmit(id: string, notes = ''): Promise<ProdDoc> {
  return change(id, (d) => {
    const lock = lockReason(d);
    if (lock) throw new Error(lock);
    const p = submitProblems(d.kind, d.data);
    if (p.length) throw new Error(p.join(' '));
    return { patch: { pendingSubmit: { at: now(), notes: notes.trim() }, syncError: null }, changes: ['Pedido de submissão'] };
  });
}
export const cancelSubmit = (id: string) => change(id, (d) => (d.pendingSubmit ? { patch: { pendingSubmit: null, syncError: null }, changes: ['Pedido de submissão anulado'] } : null));

/** Elimina (só marca, pode repor-se). Um registo já submetido cancela-se, não se elimina. */
export function deleteDoc(id: string): Promise<ProdDoc> {
  return change(id, (d) => {
    if (d.events.some((e) => e.action === 'submeter') || isLocked(d.status) || d.pendingSubmit) throw new Error('Um registo já submetido não se elimina: cancele-o, com o motivo.');
    return { patch: { deletedAt: now(), opId: crypto.randomUUID(), syncError: null }, changes: ['Registo eliminado'] };
  });
}
export const restoreDoc = (id: string) => change(id, (d) => (d.deletedAt ? { patch: { deletedAt: null, opId: crypto.randomUUID(), syncError: null }, changes: ['Registo reposto'] } : null));

/** Conflito: fica a versão deste aparelho (a outra continua no histórico da base central). */
export function keepMine(id: string): Promise<ProdDoc> {
  return change(id, (d) => {
    if (!d.conflict) return null;
    const s = d.conflict;
    if (isLocked(s.status)) throw new Error(`Na base central o registo já está "${STATUS_LABEL[s.status]}": só pode ficar essa versão. A sua fica guardada no histórico deste aparelho.`);
    return { patch: { conflict: null, syncRev: s.rev, no: s.no, status: s.status, version: s.version, events: s.events, opId: crypto.randomUUID(), syncError: null }, changes: ['Conflito: ficou a versão deste aparelho'] };
  });
}

/** Conflito: fica a da base central; a deste aparelho guarda-se no histórico local. */
export async function useServerVersion(id: string): Promise<void> {
  await measureDb.transaction('rw', measureDb.prodDocs, measureDb.prodLog, async () => {
    const d = await measureDb.prodDocs.get(id);
    if (!d?.conflict) return;
    await log(id, ['Conflito: ficou a versão da base central'], d.data);
    await measureDb.prodDocs.put({ ...fromServer(d.conflict, d.projectId) });
  });
}

export function fromServer(s: NonNullable<ProdDoc['conflict']>, projectId: string): ProdDoc {
  const { rev, op: _op, projectId: _p, ...rest } = s;
  return { ...rest, projectId, syncRev: rev, opId: null, sent: [], reason: '', pendingSubmit: null, conflict: null, syncError: null };
}

/** Linhas próprias e das folhas associadas, sem repetir nenhuma. */
export function docLines(doc: ProdDoc, all: ProdDoc[]): { own: ProdLine[]; linked: { doc: ProdDoc; lines: ProdLine[] }[]; every: ProdLine[] } {
  const ids = new Set(doc.data.folhas);
  const linked = all.filter((d) => ids.has(d.id)).map((d) => ({ doc: d, lines: d.data.lines }));
  return { own: doc.data.lines, linked, every: uniqueLines([...doc.data.lines, ...linked.flatMap((x) => x.lines)]) };
}

/**
 * É o dono da empreitada (pode dar a si próprio todas as funções; a base central confirma). Com cargos, os
 * administradores e coordenadores já as têm: só interessa a quem mede no seu "Projeto local".
 */
export function isOwnerIn(set: ProdSettings | undefined): boolean {
  const me = set?.people.find((p) => p.userId === set.me);
  return !!me && me.role === 'dono' && (!me.cargo || (me.cargo === 'utilizador' && !!set!.manage));
}

/** Passos que a pessoa pode decidir agora: com a função do passo ou, sendo o dono, assumindo as funções. */
export function canDecide(doc: ProdDoc, set: ProdSettings | undefined): boolean {
  return !!set && doc.step !== null && !!doc.workflow && !isLockedFinal(doc) && (set.mine.includes(doc.workflow[doc.step]) || isOwnerIn(set));
}

/** O dono decide sem ter ainda a função do passo: antes de decidir, fica com todas as funções nesta empreitada. */
export const decidesAsOwner = (doc: ProdDoc, set: ProdSettings | undefined): boolean => canDecide(doc, set) && !set!.mine.includes(doc.workflow![doc.step!]);
const isLockedFinal = (d: ProdDoc) => !['submetido', 'em-validacao', 'validado'].includes(d.status);
