/**
 * Cópia de segurança dos dados deste aparelho (versão 3): projetos, medições, percursos, inventário,
 * fotografias e Pinturas, cada um com o seu histórico. As cópias das versões 1 e 2 (só medições e
 * percursos) continuam a ser aceites.
 *
 * A reposição só acrescenta: nada é apagado, e o que já existe só é substituído por uma versão mais
 * recente da mesma origem. O que já estava na base central não volta a ser enviado; o que estava por
 * enviar continua por enviar. Se o projeto não for da conta que repõe, a base central recusa-o como
 * sempre (fica só para consulta).
 */
import type { Table } from 'dexie';
import { LOCAL_PROJECT_ID, measureDb, type ElementHistoryRow, type ElementRow, type LocalProject, type MeasureDb, type MeasureHistoryEntry, type Measurement, type OutboxOp, type PhotoFileRow, type PhotoRow, type TrackEditRow, type TrackPointRow, type TrackRow } from '../measure/db';
import { diffMeasurement, enqueue, historyEntry } from '../measure/measureRepo';
import { deviceId, userName } from '../pk/identity';
import type { ProjDoc, ProjDocLog, ProjFile } from '../documentos/types';
import type { ProdDoc, ProdLogRow, ProdSettings } from '../producao/types';

export const BACKUP_FORMAT = 'roadmeasure-medicoes';
export const BACKUP_VERSION = 3;

export type PhotoFileInfo = Omit<PhotoFileRow, 'bytes'>;
export type ProjFileInfo = Omit<ProjFile, 'bytes'>;

export interface MeasureBackup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  deviceId: string;
  user: string;
  measurements: Measurement[];
  history: MeasureHistoryEntry[];
  tracks: TrackRow[];
  trackPoints: TrackPointRow[];
  /** E4: histórico das edições dos percursos (ausente em cópias antigas). */
  trackEdits?: TrackEditRow[];
  // —— desde a versão 3 ——
  projects?: LocalProject[];
  elements?: ElementRow[];
  elementHistory?: ElementHistoryRow[];
  photos?: PhotoRow[];
  /** Imagens que acompanham a cópia (os bytes vão em ficheiros à parte). */
  photoFiles?: PhotoFileInfo[];
  prodDocs?: ProdDoc[];
  prodLog?: ProdLogRow[];
  prodSettings?: ProdSettings[];
  projDocs?: ProjDoc[];
  projDocLog?: ProjDocLog[];
  /** Ficheiros originais dos documentos (os bytes vão em ficheiros à parte). */
  projFiles?: ProjFileInfo[];
  /** Registos com alterações por enviar quando a cópia foi feita. */
  unsent?: Pick<OutboxOp, 'entity' | 'entityId'>[];
}

/** Cópia integral (inclui o que foi apagado); `only` limita-a a alguns projetos. */
export async function exportBackup(o: { db?: MeasureDb; only?: (p: LocalProject) => boolean; photos?: boolean } = {}): Promise<MeasureBackup> {
  const db = o.db ?? measureDb;
  return db.transaction('r', db.tables, async () => {
    const projects = (await db.projects.toArray()).filter((p) => !o.only || o.only(p));
    const ids = new Set(projects.map((p) => p.id));
    const mine = <T extends { projectId: string }>(rows: T[]) => (o.only ? rows.filter((r) => ids.has(r.projectId)) : rows);
    const of = <T, R extends { id: string }>(rows: T[], owners: R[], key: (r: T) => string) => {
      const set = new Set(owners.map((r) => r.id));
      return o.only ? rows.filter((r) => set.has(key(r))) : rows;
    };
    const measurements = mine(await db.measurements.toArray());
    const tracks = mine(await db.tracks.toArray());
    const elements = mine(await db.elements.toArray());
    const photos = mine(await db.photos.toArray());
    const prodDocs = mine(await db.prodDocs.toArray());
    const projDocs = mine(await db.projDocs.toArray());
    const photoFiles: PhotoFileInfo[] = [];
    // uma a uma: todas as imagens juntas não cabem na memória de um telemóvel
    if (o.photos !== false)
      for (const ph of photos)
        await db.photoFiles
          .where('photoId')
          .equals(ph.id)
          .each(({ bytes: _b, ...f }) => void photoFiles.push(f));
    const outbox = await db.outbox.toArray();
    const entities = new Set([...measurements, ...tracks, ...elements].map((r) => r.id));
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      deviceId: deviceId(),
      user: userName() || '—',
      measurements,
      history: of(await db.history.toArray(), measurements, (h) => h.measurementId),
      tracks,
      trackPoints: of(await db.trackPoints.toArray(), tracks, (p) => p.trackId).map(({ id: _id, ...p }) => p),
      trackEdits: of(await db.trackEdits.toArray(), tracks, (e) => e.trackId),
      projects,
      elements,
      elementHistory: of(await db.elementHistory.toArray(), elements, (h) => h.elementId),
      photos,
      photoFiles,
      prodDocs,
      prodLog: of(await db.prodLog.toArray(), prodDocs, (l) => l.docId),
      prodSettings: mine(await db.prodSettings.toArray()),
      projDocs,
      projDocLog: of(await db.projDocLog.toArray(), projDocs, (l) => l.docId),
      projFiles: mine(await db.projFiles.toArray()).map(({ bytes: _b, ...f }) => f),
      unsent: outbox.filter((op) => entities.has(op.entityId)).map(({ entity, entityId }) => ({ entity, entityId })),
    };
  });
}

export interface RestoreResult {
  added: number;
  updated: number;
  kept: number;
  tracksAdded: number;
  historyAdded: number;
  projectsAdded: number;
  elementsAdded: number;
  photosAdded: number;
  docsAdded: number;
  /** Fotografias da cópia sem a imagem (cópia feita sem fotografias): não são repostas. */
  photosWithoutImage: number;
}

interface Versioned {
  updatedAt: string;
  syncRev?: number | null;
}
/** A versão da cópia é mais recente? Conta primeiro a revisão da base central, igual em todos os aparelhos. */
export function isNewer(copy: Versioned, cur: Versioned): boolean {
  const a = copy.syncRev ?? 0;
  const b = cur.syncRev ?? 0;
  return a !== b ? a > b : copy.updatedAt > cur.updatedAt;
}

async function isEmpty(projectId: string): Promise<boolean> {
  for (const t of [measureDb.measurements, measureDb.tracks, measureDb.elements, measureDb.photos, measureDb.prodDocs, measureDb.projDocs] as unknown as Table<{ projectId: string }>[])
    if (await t.filter((r) => r.projectId === projectId).first()) return false;
  return true;
}

/**
 * Projeto de cada registo da cópia → projeto deste aparelho (criado se não existir). O "Projeto local"
 * da cópia só se junta ao deste aparelho se forem o mesmo na base central, se o da cópia ainda lá não
 * estava ou se o deste aparelho está vazio (aparelho novo).
 */
async function matchProjects(b: Partial<MeasureBackup>, r: RestoreResult): Promise<(id: string) => string> {
  const db = measureDb;
  const map = new Map<string, string>();
  const here = await db.projects.toArray();
  const add = async (p: LocalProject) => {
    await db.projects.add(p);
    here.push(p);
    r.projectsAdded++;
  };
  for (const p of b.projects ?? []) {
    const known = (p.remoteId && here.find((x) => x.remoteId === p.remoteId)) || undefined;
    if (known) map.set(p.id, known.id);
    else if (p.id === LOCAL_PROJECT_ID) {
      const local = here.find((x) => x.id === LOCAL_PROJECT_ID);
      if (!p.remoteId || !local) {
        if (!local) await add(p);
        map.set(p.id, LOCAL_PROJECT_ID);
      } else if (!local.remoteId && !local.creating && (await isEmpty(LOCAL_PROJECT_ID))) {
        await db.projects.update(local.id, { remoteId: p.remoteId, remoteRev: p.remoteRev ?? null, role: p.role ?? null, pullPending: true });
        local.remoteId = p.remoteId;
        map.set(p.id, LOCAL_PROJECT_ID);
      } else {
        await add({ ...p, id: p.remoteId, pullPending: true });
        map.set(p.id, p.remoteId);
      }
    } else {
      if (!here.some((x) => x.id === p.id)) await add({ ...p, ...(p.remoteId ? { pullPending: true } : {}) });
      map.set(p.id, p.id);
    }
  }
  // cópias antigas não traziam os projetos: sem eles, o que se repõe não aparecia em lado nenhum
  for (const { projectId: id } of [...(b.measurements ?? []), ...(b.tracks ?? [])]) {
    if (map.has(id)) continue;
    const known = here.find((x) => x.id === id || x.remoteId === id);
    if (!known) await add({ id, name: `Reposto da cópia de ${(b.exportedAt ?? new Date().toISOString()).slice(0, 10)}`, createdAt: b.exportedAt ?? new Date().toISOString(), role: 'dono', nameUnknown: true });
    map.set(id, known?.id ?? id);
  }
  return (id) => map.get(id) ?? id;
}

/**
 * Repõe uma cópia sem apagar nada. `photoBytes` dá a imagem de cada fotografia (ausente numa cópia sem
 * imagens). `keepUnsent`: o que estava por enviar entra mesmo que a base central já tenha uma versão mais
 * recente (o envio deteta o conflito e a pessoa escolhe).
 */
export async function importBackup(data: unknown, photoBytes?: (f: PhotoFileInfo) => Promise<Uint8Array | null>, o: { keepUnsent?: boolean; docBytes?: (f: ProjFileInfo) => Promise<Uint8Array | null> } = {}): Promise<RestoreResult> {
  const b = data as Partial<MeasureBackup>;
  if (!b || b.format !== BACKUP_FORMAT || !Array.isArray(b.measurements)) throw new Error('O ficheiro não é uma cópia de segurança do RoadMeasure.');
  if ((b.version ?? 0) > BACKUP_VERSION) throw new Error('Cópia criada por uma versão mais recente do RoadMeasure.');
  const db = measureDb;
  const r: RestoreResult = { added: 0, updated: 0, kept: 0, tracksAdded: 0, historyAdded: 0, projectsAdded: 0, elementsAdded: 0, photosAdded: 0, docsAdded: 0, photosWithoutImage: 0 };
  const unsent = new Set((b.unsent ?? []).map((u) => u.entityId));
  // cópias antigas não dizem o que estava por enviar: envia-se tudo (o servidor reconhece o que já tem)
  const send = (row: { id: string; syncRev?: number | null }) => !b.unsent || unsent.has(row.id) || row.syncRev == null;
  const wins = (row: Versioned & { id: string }, cur: Versioned) => isNewer(row, cur) || (!!o.keepUnsent && unsent.has(row.id));
  let localOf: (id: string) => string = (id) => id;

  await db.transaction('rw', db.tables, async () => {
    localOf = await matchProjects(b, r);
    for (const row of b.measurements!) {
      const m = { ...row, projectId: localOf(row.projectId) };
      const cur = await db.measurements.get(m.id);
      if (cur && !wins(m, cur)) {
        r.kept++;
        continue;
      }
      if (cur) m.rev = Math.max(cur.rev + 1, m.rev);
      await db.measurements.put(m);
      await db.history.add({ ...historyEntry(m, 'restaurada', cur ? diffMeasurement(cur, m) : {}), at: new Date().toISOString() });
      if (send(m)) await enqueue('measurement', m.id, m.rev);
      if (cur) r.updated++;
      else r.added++;
    }
    for (const h of b.history ?? []) {
      if (await db.history.get(h.id)) continue;
      await db.history.add(h);
      r.historyAdded++;
    }
    const pointsOf = new Map<string, TrackPointRow[]>();
    for (const { id: _id, ...p } of b.trackPoints ?? []) {
      const l = pointsOf.get(p.trackId);
      if (l) l.push(p);
      else pointsOf.set(p.trackId, [p]);
    }
    for (const t of b.tracks ?? []) {
      if (await db.tracks.get(t.id)) continue;
      await db.tracks.add({ ...t, projectId: localOf(t.projectId) });
      await db.trackPoints.bulkAdd(pointsOf.get(t.id) ?? []);
      if (t.status === 'terminado' && b.unsent && send(t)) await enqueue('track', t.id, t.rev);
      r.tracksAdded++;
    }
    // históricos: acrescenta o que falta (pelo id), nunca substitui
    for (const e of b.trackEdits ?? []) if (!(await db.trackEdits.get(e.id))) await db.trackEdits.add(e);

    for (const row of b.elements ?? []) {
      const e = { ...row, projectId: localOf(row.projectId), surveys: (row.surveys ?? []).map(localOf) };
      const cur = await db.elements.get(e.id);
      if (cur && !wins(e, cur)) continue;
      if (cur) e.rev = Math.max(cur.rev + 1, e.rev);
      await db.elements.put(e);
      if (send(e)) await enqueue('element', e.id, e.rev);
      if (!cur) r.elementsAdded++;
    }
    for (const h of b.elementHistory ?? []) if (!(await db.elementHistory.get(h.id))) await db.elementHistory.add(h);

    for (const d of b.prodDocs ?? []) {
      const cur = await db.prodDocs.get(d.id);
      if (cur && !(isNewer(d, cur) && !cur.opId && !cur.pendingSubmit)) continue;
      await db.prodDocs.put({ ...d, projectId: localOf(d.projectId) });
      if (!cur) r.docsAdded++;
    }
    for (const l of b.prodLog ?? []) if (!(await db.prodLog.get(l.id))) await db.prodLog.add(l);
    for (const s of b.prodSettings ?? []) {
      const projectId = localOf(s.projectId);
      if (!(await db.prodSettings.get(projectId))) await db.prodSettings.add({ ...s, projectId });
    }
    // documentos do projeto: a chave leva o projeto deste aparelho
    const docIds = new Map<string, string>();
    for (const row of b.projDocs ?? []) {
      const projectId = localOf(row.projectId);
      const d = { ...row, projectId, id: `${projectId}|${row.key}` };
      docIds.set(row.id, d.id);
      const cur = await db.projDocs.get(d.id);
      if (cur && !(isNewer(d, cur) && !cur.opId)) continue;
      await db.projDocs.put(d);
      if (!cur) r.docsAdded++;
    }
    for (const l of b.projDocLog ?? []) if (!(await db.projDocLog.get(l.id))) await db.projDocLog.add({ ...l, docId: docIds.get(l.docId) ?? l.docId });
  });

  for (const f of b.projFiles ?? []) {
    const projectId = localOf(f.projectId);
    const id = `${projectId}|${f.hash}`;
    if (await db.projFiles.get(id)) continue;
    const bytes = await o.docBytes?.(f);
    if (bytes) await db.projFiles.add({ ...f, id, projectId, bytes });
  }

  // fotografias: uma de cada vez, fora da transação (as imagens leem-se do ficheiro)
  for (const row of b.photos ?? []) {
    const cur = await db.photos.get(row.id);
    const files: PhotoFileRow[] = [];
    for (const f of (b.photoFiles ?? []).filter((x) => x.photoId === row.id)) {
      if (await db.photoFiles.get(f.id)) continue;
      const bytes = await photoBytes?.(f);
      if (bytes) files.push({ ...f, bytes });
    }
    if (!cur && !files.length) {
      r.photosWithoutImage++;
      continue;
    }
    await db.transaction('rw', db.photos, db.photoFiles, async () => {
      if (files.length) await db.photoFiles.bulkPut(files);
      if (!cur) await db.photos.add({ ...row, projectId: localOf(row.projectId) });
      // já cá estava só a cópia reduzida, vinda da base central: passa a ter também o original
      else if (cur.received && !row.received && files.some((f) => f.kind === 'original')) await db.photos.update(cur.id, { received: false });
    });
    if (!cur) r.photosAdded++;
  }
  return r;
}
