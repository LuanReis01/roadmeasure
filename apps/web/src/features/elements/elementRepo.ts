/**
 * Inventário de elementos (E9) na base local.
 *
 * - Cada alteração aumenta a revisão, fica no histórico (antes → depois) e entra na fila de envio.
 * - "Apagar" é ARQUIVAR: o elemento sai das listas e do mapa, mas fica guardado e pode ser reposto.
 * - O PK é calculado pelo motor próprio (proveniência "calculado" = estimado) ou indicado pelo
 *   técnico ("manual"). Um PK manual nunca é recalculado sozinho.
 * - Um elemento pertence a um levantamento e pode aparecer noutros levantamentos (`surveys`), sem
 *   ser duplicado.
 */
import type { LonLat } from '@roadmeasure/geo';
import { measureDb, type ElementAction, type ElementHistoryRow, type ElementRow, type ElementSentido, type ElementState } from '../measure/db';
import { enqueue } from '../measure/measureRepo';
import { assertWritable } from '../measure/projects';
import { deviceId, userName } from '../pk/identity';
import type { PlaceFinder } from '../photos/photoRepo';

export type ElementInput = Pick<ElementRow, 'category' | 'type' | 'geomKind' | 'coords' | 'state' | 'notes' | 'origin'> &
  Partial<Pick<ElementRow, 'road' | 'sentido' | 'pk' | 'pkEnd' | 'pkSource' | 'pkQuality' | 'accuracy' | 'surveys'>>;

const STATES: ElementState[] = ['bom', 'razoavel', 'mau', 'em-falta', 'a-verificar'];
const SENTIDOS: ElementSentido[] = ['crescente', 'decrescente', 'ambos'];
const who = () => userName() || '—';

function text(v: string | undefined, max: number, label: string, required = false): string {
  const t = (v ?? '').trim();
  if (required && !t) throw new Error(`Indique ${label}.`);
  if (t.length > max) throw new Error(`${label[0].toUpperCase() + label.slice(1)}: máximo ${max} caracteres.`);
  return t;
}

/** Valida e limpa os dados de um elemento (lança um erro com a explicação). */
export function normalizeElement(i: ElementInput): ElementInput {
  const coords = i.coords ?? [];
  if (!coords.every((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90)) throw new Error('Coordenadas inválidas.');
  if (i.geomKind === 'ponto' && coords.length !== 1) throw new Error('Um elemento pontual tem exatamente uma posição.');
  if (i.geomKind === 'linha' && (coords.length < 2 || coords.length > 5000)) throw new Error('Um elemento linear precisa de pelo menos 2 pontos (máx. 5000).');
  if (i.geomKind !== 'ponto' && i.geomKind !== 'linha') throw new Error('Geometria desconhecida.');
  if (!STATES.includes(i.state)) throw new Error('Estado desconhecido.');
  if (i.sentido != null && !SENTIDOS.includes(i.sentido)) throw new Error('Sentido desconhecido.');
  for (const k of ['pk', 'pkEnd'] as const) if (i[k] != null && !(Number.isFinite(i[k]) && i[k]! >= 0)) throw new Error('PK inválido.');
  if (i.accuracy != null && !(i.accuracy >= 0)) throw new Error('Precisão inválida.');
  if (i.origin !== 'gps' && i.origin !== 'mapa') throw new Error('Origem da posição desconhecida.');
  return {
    ...i,
    category: text(i.category, 120, 'a categoria', true),
    type: text(i.type, 120, 'o tipo', true),
    notes: text(i.notes, 4000, 'as notas'),
    road: text(i.road, 40, 'a estrada'),
    coords: coords.map((c) => [c[0], c[1]] as LonLat),
    surveys: [...new Set(i.surveys ?? [])],
  };
}

/** Estrada e PK estimados no ponto (ou no início e no fim da linha). */
export function placeElement(geomKind: 'ponto' | 'linha', coords: LonLat[], findPlace?: PlaceFinder): Pick<ElementRow, 'road' | 'pk' | 'pkEnd' | 'pkQuality'> | null {
  if (!findPlace || !coords.length) return null;
  try {
    const a = findPlace(coords[0]);
    if (!a) return null;
    const b = geomKind === 'linha' ? findPlace(coords[coords.length - 1]) : null;
    return { road: a.road, pk: a.pk, pkEnd: b && b.road === a.road ? b.pk : null, pkQuality: a.quality };
  } catch {
    return null;
  }
}

const TRACKED: (keyof ElementRow)[] = ['category', 'type', 'geomKind', 'coords', 'road', 'sentido', 'pk', 'pkEnd', 'pkSource', 'pkQuality', 'state', 'notes', 'accuracy', 'origin', 'surveys', 'archivedAt'];

export function diffElement(a: Partial<ElementRow>, b: Partial<ElementRow>): ElementHistoryRow['changes'] {
  const out: ElementHistoryRow['changes'] = {};
  for (const k of TRACKED) if (JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) out[k] = { from: a[k] ?? null, to: b[k] ?? null };
  return out;
}

export function elementHistoryEntry(e: ElementRow, action: ElementAction, changes: ElementHistoryRow['changes'], reason: string): ElementHistoryRow {
  return { id: crypto.randomUUID(), elementId: e.id, at: new Date().toISOString(), user: who(), deviceId: deviceId(), action, rev: e.rev, changes, reason };
}

const tables = () => [measureDb.elements, measureDb.elementHistory, measureDb.outbox, measureDb.projects];

export async function createElement(projectId: string, input: ElementInput, findPlace?: PlaceFinder): Promise<ElementRow> {
  const i = normalizeElement(input);
  const now = new Date().toISOString();
  const manual = i.pkSource === 'manual' && i.pk != null;
  const placed = manual ? null : placeElement(i.geomKind, i.coords, findPlace);
  const e: ElementRow = {
    id: crypto.randomUUID(),
    projectId,
    category: i.category,
    type: i.type,
    geomKind: i.geomKind,
    coords: i.coords,
    road: (manual ? i.road : placed?.road) || i.road || '',
    sentido: i.sentido ?? null,
    pk: manual ? i.pk! : (placed?.pk ?? null),
    pkEnd: manual ? (i.pkEnd ?? null) : (placed?.pkEnd ?? null),
    pkSource: manual ? 'manual' : placed?.pk != null ? 'calculado' : null,
    pkQuality: manual ? null : (placed?.pkQuality ?? null),
    state: i.state,
    notes: i.notes,
    accuracy: i.origin === 'gps' ? (i.accuracy ?? null) : null,
    origin: i.origin,
    surveys: (i.surveys ?? []).filter((s) => s !== projectId),
    createdAt: now,
    updatedAt: now,
    createdBy: who(),
    updatedBy: who(),
    deviceId: deviceId(),
    rev: 1,
    syncRev: null,
    archivedAt: null,
  };
  await measureDb.transaction('rw', tables(), async () => {
    await assertWritable(projectId);
    await measureDb.elements.add(e);
    await measureDb.elementHistory.add(elementHistoryEntry(e, 'criado', {}, ''));
    await enqueue('element', e.id, e.rev);
  });
  return e;
}

/** Elemento recebido de um levantamento ligado de que não é membro (migração 0010). */
export const LINKED_ONLY = 'Este elemento pertence a um levantamento de que não é membro: aparece aqui porque foi ligado a um levantamento seu, só para consulta.';

async function change(id: string, action: ElementAction, reason: string, fn: (e: ElementRow) => Partial<ElementRow>): Promise<ElementRow> {
  return measureDb.transaction('rw', tables(), async () => {
    const cur = await measureDb.elements.get(id);
    if (!cur) throw new Error('Elemento inexistente.');
    if (!(await measureDb.projects.get(cur.projectId))) throw new Error(LINKED_ONLY);
    await assertWritable(cur.projectId);
    const patch = fn(cur);
    const next: ElementRow = { ...cur, ...patch };
    const changes = diffElement(cur, next);
    if (!Object.keys(changes).length) return cur;
    Object.assign(next, { rev: cur.rev + 1, updatedAt: new Date().toISOString(), updatedBy: who(), deviceId: deviceId() });
    await measureDb.elements.put(next);
    await measureDb.elementHistory.add(elementHistoryEntry(next, action, changes, reason));
    await enqueue('element', id, next.rev);
    return next;
  });
}

/**
 * Altera um elemento. Se a geometria mudar e o PK não for manual, o PK é recalculado. Indicar um
 * PK (`pkSource: 'manual'`) fixa-o; `pkSource: 'calculado'` volta ao cálculo automático.
 */
export function updateElement(id: string, patch: Partial<ElementInput>, findPlace?: PlaceFinder, reason = ''): Promise<ElementRow> {
  return change(id, 'editado', reason, (cur) => {
    if (cur.archivedAt) throw new Error('Reponha o elemento antes de o alterar.');
    const i = normalizeElement({ ...cur, ...patch } as ElementInput);
    const geomChanged = JSON.stringify(i.coords) !== JSON.stringify(cur.coords) || i.geomKind !== cur.geomKind;
    const wantManual = patch.pkSource === 'manual' || (patch.pkSource === undefined && cur.pkSource === 'manual');
    const out: Partial<ElementRow> = {
      category: i.category,
      type: i.type,
      geomKind: i.geomKind,
      coords: i.coords,
      sentido: i.sentido ?? null,
      state: i.state,
      notes: i.notes,
      surveys: (i.surveys ?? []).filter((s) => s !== cur.projectId),
      origin: i.origin,
      accuracy: i.origin === 'gps' ? (i.accuracy ?? null) : null,
      road: i.road ?? cur.road,
    };
    if (wantManual) {
      if (i.pk == null) throw new Error('Indique o PK.');
      Object.assign(out, { pk: i.pk, pkEnd: i.geomKind === 'linha' ? (i.pkEnd ?? null) : null, pkSource: 'manual', pkQuality: null });
    } else if (geomChanged || patch.pkSource === 'calculado') {
      const placed = placeElement(i.geomKind, i.coords, findPlace);
      Object.assign(out, { road: placed?.road || i.road || cur.road, pk: placed?.pk ?? null, pkEnd: placed?.pkEnd ?? null, pkSource: placed?.pk != null ? 'calculado' : null, pkQuality: placed?.pkQuality ?? null });
    }
    return out;
  });
}

export function archiveElement(id: string, reason = ''): Promise<ElementRow> {
  return change(id, 'arquivado', reason, (cur) => (cur.archivedAt ? {} : { archivedAt: new Date().toISOString() }));
}

export function restoreElement(id: string): Promise<ElementRow> {
  return change(id, 'reposto', '', () => ({ archivedAt: null }));
}

/** Elementos dos levantamentos indicados (os do próprio levantamento e os ligados a ele). */
export async function listElements(projectIds: string[]): Promise<ElementRow[]> {
  const ids = new Set(projectIds);
  return (await measureDb.elements.toArray()).filter((e) => ids.has(e.projectId) || e.surveys.some((s) => ids.has(s))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function elementHistory(id: string): Promise<ElementHistoryRow[]> {
  return (await measureDb.elementHistory.where('elementId').equals(id).toArray()).sort((a, b) => a.at.localeCompare(b.at) || a.rev - b.rev);
}
