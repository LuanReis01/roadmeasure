/**
 * Sincronização com a base central: medições, resumos de percursos GPS, projetos (e membros) e
 * referências de PK observadas (estas em refSync.ts).
 *
 * Regras (do plano aprovado):
 *  - o IndexedDB continua a ser a cópia de trabalho; tudo funciona sem rede;
 *  - uma alteração só deixa a fila de envio depois de o servidor a confirmar ("aplicada");
 *  - cada envio leva a última revisão do servidor conhecida (`syncRev`): se entretanto alguém
 *    alterou o mesmo registo, o servidor responde "conflito" e NADA é sobreposto — a operação fica
 *    na fila, marcada, até o utilizador escolher a versão (a outra fica no histórico);
 *  - operações recusadas (permissão/validação) ficam na fila com o motivo;
 *  - a receção só substitui um registo local se não houver alterações locais por enviar;
 *  - projetos: o papel (dono/editor/leitor) vem do servidor; num projeto só de leitura ou de que
 *    o utilizador foi removido nada é enviado (os dados locais ficam);
 *  - percursos: o resumo (estado, filtros, contagens) vai para a base; as posições completas vão
 *    num ficheiro gzip para o Storage privado `gps-percursos` (uploadRawTracks/downloadRawTracks).
 */
import { scoped } from '../../store/account';
import { isUsed } from '@roadmeasure/geo';
import { quantities, measureDb, LOCAL_PROJECT_ID, type ElementRow, type LocalProject, type Measurement, type MeasureHistoryEntry, type OutboxOp, type SurveyMeta, type TrackRow } from '../measure/db';
import { applyElementChange, elementToServer, keepMineElement, useServerElement } from '../elements/elementSync';
import { receivePhotos } from '../photos/photoReceive';
import { diffMeasurement, enqueue } from '../measure/measureRepo';
import { normalizeSurvey } from '../measure/projects';
import { deviceId, userName } from '../pk/identity';
import { decodeRaw, encodeRaw, rawPath, RAW_BUCKET, RAW_MIME } from '../track/rawFile';
import { syncCalibrations, type CalibReport } from './calibSync';
import { emptyDatasetReport, syncDatasets, type DatasetReport } from './datasetShare';
import { applyRefChanges, pushRefs, refCounts, type RefReport } from './refSync';
import { emptyProdReport, prodCounts, syncProduction, type ProdReport } from '../producao/prodSync';
import { docsCounts, emptyDocsReport, syncDocuments, type DocsReport } from '../documentos/docsSync';
import { saveMyCargo } from '../empresa/cargo';
import { isMissing } from '../producao/prodSync';
import { detachForeignLocal } from './accounts';
import { fileOrder } from './fileOrder';
import { isConnectionError, RemoteError } from './http';
import type { OpResult, PullResult, Remote, RemoteProject, ServerOp } from './remote';

export interface SyncReport {
  sent: number;
  applied: number;
  conflicts: number;
  refused: number;
  received: number;
  /** operações que ficaram por enviar nesta vez (ex.: projeto só de leitura) */
  skipped: number;
  /** projetos novos recebidos (partilhados por outros) */
  projectsAdded: number;
  refs: RefReport;
  calibrations: CalibReport;
  datasets: DatasetReport;
  /** Fase 2: folhas, diários e catálogo de pintura */
  production: ProdReport;
  /** documentos do projeto (lista de preços e auto de medições) */
  documents: DocsReport;
  /** ficheiros de posições GPS enviados / recebidos / com falha (a falha não impede o resto) */
  rawUploaded: number;
  rawDownloaded: number;
  rawFailed: number;
  rawError?: string;
  /** E7: cópias reduzidas das fotografias enviadas / com falha */
  photosUploaded: number;
  photosFailed: number;
  /** E7: fotografias recebidas dos colegas, falhas e as que ficaram para a próxima vez. */
  photosReceived: number;
  photosReceiveFailed: number;
  photosReceiveLeft: number;
  /** Projetos ainda não abertos neste aparelho, sem os ficheiros grandes (só do administrador; ver fileOrder.ts). */
  filesLater: number;
  photoError?: string;
  at: string;
}

/** Parte essencial: sem ela não há ligação útil à base central. */
export const RECEIVING = 'Receção de alterações';
/** A sincronização acabou com partes por fazer; o que correu bem está em `report`. */
export class SyncIncomplete extends Error {
  constructor(
    readonly report: SyncReport,
    readonly failures: { part: string; message: string }[],
    /** sem ligação ou sem sessão: nem se tentou o resto */
    readonly stopped: boolean,
  ) {
    super(failures[0].message);
  }
}

/**
 * Partes independentes da sincronização: uma que falha não impede as outras. Só se pára quando não vale
 * a pena continuar: sem sessão, ou à segunda falha de ligação (cada uma pode demorar até ao limite de tempo).
 */
class Parts {
  readonly failures: { part: string; message: string }[] = [];
  stopped = false;
  private lost = 0;
  /** Devolve false se a parte falhou (ou se já se tinha parado). */
  async run(part: string, fn: () => Promise<unknown>): Promise<boolean> {
    if (this.stopped) return false;
    try {
      await fn();
      return true;
    } catch (e) {
      this.failures.push({ part, message: (e as Error).message ?? String(e) });
      if (e instanceof RemoteError && e.status === 401) this.stopped = true;
      if (isConnectionError(e) && ++this.lost > 1) this.stopped = true;
      return false;
    }
  }
}

const BATCH = 50;
const cursorKey = (userId: string) => scoped(`roadmeasure.sync.cursor.${userId}`);
const who = () => userName() || '—';

const UNIT: Record<string, 'm' | 'm2' | 'un'> = { m: 'm', 'm²': 'm2', un: 'un' };

/** Medição local → formato do servidor (rm.apply_op). */
export function toServer(m: Measurement, remoteProjectId: string): Record<string, unknown> {
  const q = quantities(m);
  return {
    projectId: remoteProjectId,
    kind: m.kind,
    name: m.name,
    coords: m.coords,
    breaks: m.breaks,
    origin: m.origin,
    width: m.width,
    multiplier: m.multiplier,
    notes: m.notes,
    road: m.road,
    pkStart: m.pkStart,
    pkEnd: m.pkEnd,
    pkQuality: m.pkQuality,
    pkSource: m.pkSource,
    gpsAccuracy: m.gpsAccuracy,
    trackId: m.trackId,
    calcVersion: m.calcVersion,
    // E5 (migração 0006): metadados do cálculo pela estrada
    route: m.route ?? null,
    calc: {
      length_m: m.kind === 'area' ? q.geo.length : m.kind === 'pontos' ? null : q.geo.length,
      area_m2: m.kind === 'area' ? q.geo.area : null,
      count_un: m.kind === 'pontos' ? q.geo.vertices : null,
      quantity: q.main.value,
      unit: UNIT[q.main.unit],
    },
    createdBy: m.createdBy,
    deviceId: m.deviceId,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    deletedAt: m.deletedAt,
  };
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Medição do servidor (rm.entity_json) → registo local. */
export function fromServer(d: Record<string, unknown>, localProjectId: string, base?: Measurement): Measurement {
  return {
    id: String(d.id),
    name: String(d.name ?? ''),
    kind: d.kind as Measurement['kind'],
    coords: d.coords as Measurement['coords'],
    origin: d.origin as Measurement['origin'],
    width: num(d.width),
    multiplier: num(d.multiplier) ?? 1,
    notes: String(d.notes ?? ''),
    road: (d.road as string) ?? null,
    pkStart: num(d.pkStart),
    pkEnd: num(d.pkEnd),
    pkQuality: (d.pkQuality as Measurement['pkQuality']) ?? null,
    pkSource: (d.pkSource as string) ?? null,
    gpsAccuracy: num(d.gpsAccuracy),
    createdAt: String(d.createdAt),
    updatedAt: String(d.updatedAt),
    projectId: localProjectId,
    rev: (base?.rev ?? 0) + 1,
    deviceId: String(d.deviceId ?? ''),
    createdBy: String(d.createdBy ?? ''),
    updatedBy: d.updatedById && d.updatedById === d.createdById ? String(d.createdBy ?? '') : d.deviceId === deviceId() ? who() : 'outro utilizador',
    deletedAt: (d.deletedAt as string) ?? null,
    calcVersion: num(d.calcVersion) ?? 1,
    breaks: (d.breaks as number[] | null) ?? null,
    trackId: (d.trackId as string) ?? null,
    syncRev: Number(d.rev),
    // E5: ausente num servidor sem a migração 0006 → mantém os metadados locais
    route: d.route !== undefined ? ((d.route as Measurement['route']) ?? null) : (base?.route ?? null),
  };
}

/** Resumo de um percurso para o servidor (as posições ficam no dispositivo). */
export async function trackToServer(t: TrackRow, remoteProjectId: string): Promise<Record<string, unknown>> {
  const pts = (await measureDb.trackPoints.where('trackId').equals(t.id).toArray()).filter((p) => p.manual !== 'adicionado');
  const rejected: Record<string, number> = {};
  let used = 0;
  for (const p of pts) {
    if (isUsed(p)) used++;
    else {
      const k = p.excluded ? 'excluido-manualmente' : (p.reason ?? 'outro');
      rejected[k] = (rejected[k] ?? 0) + 1;
    }
  }
  return {
    projectId: remoteProjectId,
    measurementId: t.measurementId,
    name: t.name,
    mode: t.mode,
    status: t.status,
    opts: t.opts,
    includeGaps: t.includeGaps,
    startedAt: t.startedAt,
    endedAt: t.endedAt,
    pointsTotal: pts.length,
    pointsUsed: used,
    rejected,
    rawFile: t.rawPath ?? null,
    deviceId: t.deviceId,
    createdAt: t.startedAt,
    updatedAt: t.updatedAt,
  };
}

/** Percurso recebido (resumo do servidor); as posições chegam depois (rawPending). */
function trackFromServer(d: Record<string, unknown>, localProjectId: string, raw: string): TrackRow {
  return {
    id: String(d.id),
    name: String(d.name ?? ''),
    mode: d.mode as TrackRow['mode'],
    status: d.status as TrackRow['status'],
    opts: d.opts as TrackRow['opts'],
    includeGaps: Boolean(d.includeGaps),
    part: 0,
    startedAt: new Date(String(d.startedAt)).toISOString(),
    endedAt: d.endedAt ? new Date(String(d.endedAt)).toISOString() : null,
    updatedAt: new Date(String(d.updatedAt)).toISOString(),
    measurementId: (d.measurementId as string) ?? null,
    projectId: localProjectId,
    deviceId: String(d.deviceId ?? ''),
    createdBy: 'outro utilizador',
    rev: 1,
    syncRev: Number(d.rev),
    // nada a enviar: a versão local é a do servidor
    rawUploadedRev: 1,
    rawPath: null,
    rawPending: raw,
  };
}

function history(m: Measurement, action: MeasureHistoryEntry['action'], changes: MeasureHistoryEntry['changes'], reason: string): MeasureHistoryEntry {
  return { id: crypto.randomUUID(), measurementId: m.id, at: new Date().toISOString(), user: who(), deviceId: deviceId(), action, rev: m.rev, changes, reason };
}

/**
 * E8: descrição e dados do levantamento a enviar com o projeto. Só os que este dispositivo conhece
 * (com a migração 0007, o servidor mantém os campos que a operação não traz).
 */
function surveyData(p: LocalProject): Record<string, unknown> {
  return { ...(p.description !== undefined ? { description: p.description } : {}), ...(p.survey ? { survey: p.survey } : {}) };
}

/**
 * Garante que o projeto local existe no servidor (cria-o na primeira sincronização). O id e a operação
 * ficam guardados ANTES do envio: se a resposta se perder, repete-se o mesmo pedido (o servidor
 * reconhece-o) em vez de criar outro projeto.
 */
async function ensureRemoteProject(remote: Remote, p: LocalProject): Promise<string> {
  if (p.remoteId) return p.remoteId;
  const saved = await measureDb.transaction('rw', measureDb.projects, async () => {
    const cur = (await measureDb.projects.get(p.id)) ?? p;
    if (cur.remoteId || cur.creating) return cur;
    const creating = { id: p.id === LOCAL_PROJECT_ID ? crypto.randomUUID() : p.id, op: crypto.randomUUID() };
    await measureDb.projects.update(p.id, { creating });
    return { ...cur, creating };
  });
  let role = saved.role;
  let remoteId = saved.remoteId;
  if (!remoteId) {
    const c = saved.creating!;
    const [r] = await remote.push([{ op_id: c.op, entity: 'project', id: c.id, base_rev: null, data: { name: saved.name, deviceId: deviceId(), createdAt: saved.createdAt, ...surveyData(saved) } }]);
    let rev = r?.rev ?? 1;
    role = 'dono';
    if (r?.status === 'conflito' || r?.duplicada) {
      // já lá estava: foi criado numa sincronização anterior cuja resposta não chegou
      const mine = (await remote.myProjects()).find((x) => x.id === c.id);
      if (!mine) throw new Error(`O projeto "${saved.name}" já existe na base central, mas não pertence a esta conta.`);
      role = mine.role;
      rev = mine.rev;
      // o nome e os dados podem ter mudado aqui entretanto
      if (saved.nameUnknown) await measureDb.projects.update(p.id, { name: mine.name, nameUnknown: false, pullPending: true });
      else if (role === 'dono') rev = await pushProjectDeleted(remote, { ...saved, remoteId: c.id, remoteRev: rev }, saved.deletedAt ?? null);
    } else if (r?.status !== 'aplicada') throw new Error(`O servidor recusou criar o projeto "${saved.name}": ${r?.error ?? r?.status ?? 'sem resposta'}`);
    remoteId = c.id;
    await measureDb.projects.update(p.id, { remoteId, remoteRev: rev, role, revoked: false, creating: null });
  }
  p.remoteId = remoteId;
  p.role = role;
  return remoteId;
}

/** Cria o projeto na base central, se ainda não existir (ex.: antes de o partilhar); devolve o id remoto. */
export async function publishProject(remote: Remote, localId: string): Promise<string> {
  const p = await measureDb.projects.get(localId);
  if (!p) throw new Error('Projeto inexistente.');
  return ensureRemoteProject(remote, p);
}

/**
 * Texto de uma recusa do servidor. Uma base central sem a migração 0006 recusa a origem 'estrada'
 * (regra `measurements_origin_check`): a medição fica na fila (não é dada como sincronizada) e é
 * reenviada sozinha em cada sincronização, até a migração ser aplicada.
 */
export function refusalText(r: Pick<OpResult, 'error' | 'code'>): string {
  const msg = r.error ?? 'Recusada pelo servidor.';
  if (r.code === '23514' && /origin/.test(msg))
    return 'A base central ainda não aceita medições com origem «pela estrada»: é preciso aplicar a migração 0006 na base central (GUIA_TESTES §0.5). A medição fica guardada neste dispositivo e é enviada sozinha depois disso.';
  if (r.code === 'RM400' && /Entidade desconhecida: element/.test(msg))
    return 'A base central ainda não guarda o inventário de elementos: é preciso aplicar a migração 0009 (GUIA_TESTES §0.8). O elemento fica guardado neste dispositivo e é enviado sozinho depois disso.';
  return msg;
}

async function applyResult(op: OutboxOp, r: OpResult, report: SyncReport) {
  await measureDb.transaction('rw', [measureDb.measurements, measureDb.tracks, measureDb.elements, measureDb.outbox], async () => {
    const cur = await measureDb.outbox.get(op.seq!);
    const now = new Date().toISOString();
    if (r.status === 'aplicada') {
      report.applied++;
      if (op.entity === 'track') await measureDb.tracks.update(op.entityId, { syncRev: r.rev ?? null });
      else if (op.entity === 'element') await measureDb.elements.update(op.entityId, { syncRev: r.rev ?? null });
      else await measureDb.measurements.update(op.entityId, { syncRev: r.rev ?? null });
      // só sai da fila se não houve outra alteração local entretanto (essa terá outro opId)
      if (cur && cur.opId === op.opId) await measureDb.outbox.delete(op.seq!);
    } else if (r.status === 'conflito') {
      report.conflicts++;
      if (cur && cur.opId === op.opId) await measureDb.outbox.update(op.seq!, { conflict: { serverRev: r.rev ?? 0, server: r.server ?? {}, at: now }, error: null });
    } else {
      report.refused++;
      if (cur && cur.opId === op.opId) await measureDb.outbox.update(op.seq!, { error: { code: r.code ?? '', message: refusalText(r), at: now } });
    }
  });
}

const canWrite = (p: LocalProject) => !p.revoked && !p.deletedAt && p.role !== 'leitor';

/** Operações da fila (medições e percursos) que pertencem a um projeto local. */
async function projectOps(localId: string): Promise<OutboxOp[]> {
  const out: OutboxOp[] = [];
  for (const op of await measureDb.outbox.toArray()) {
    const row = op.entity === 'track' ? await measureDb.tracks.get(op.entityId) : op.entity === 'element' ? await measureDb.elements.get(op.entityId) : await measureDb.measurements.get(op.entityId);
    if (row?.projectId === localId) out.push(op);
  }
  return out;
}

/** Marca o projeto como eliminado (ou reposto) na base central; só o dono consegue (RLS). */
async function pushProjectDeleted(remote: Remote, p: LocalProject, deletedAt: string | null, name = p.name): Promise<number> {
  const [r] = await remote.push([
    { op_id: crypto.randomUUID(), entity: 'project', id: p.remoteId!, base_rev: p.remoteRev ?? null, data: { name, deviceId: deviceId(), createdAt: p.createdAt, deletedAt, ...surveyData(p) } },
  ]);
  if (r?.status === 'conflito') throw new Error(`O projeto "${p.name}" foi alterado noutro dispositivo: sincronize e tente de novo.`);
  if (r?.status !== 'aplicada') throw new Error(`O servidor recusou: ${r?.error ?? r?.status ?? 'sem resposta'}`);
  return r.rev ?? (p.remoteRev ?? 0) + 1;
}

/**
 * Elimina um projeto (eliminação lógica — nada é apagado): deixa de aparecer na lista, neste e nos
 * outros dispositivos dos membros; as medições, percursos e o histórico ficam guardados e o projeto
 * pode ser reposto. Só o dono, ou qualquer pessoa se o projeto ainda só existe neste dispositivo.
 * Um projeto na base central com alterações por enviar não é eliminado (nada se perde em silêncio).
 */
export async function deleteProject(remote: Remote | null, localId: string): Promise<void> {
  const p = await measureDb.projects.get(localId);
  if (!p) throw new Error('Projeto inexistente.');
  if (p.id === LOCAL_PROJECT_ID) throw new Error('O "Projeto local" não pode ser eliminado.');
  if (p.deletedAt) return;
  const at = new Date().toISOString();
  if (p.remoteId) {
    if (p.role !== 'dono' || p.revoked) throw new Error('Só o dono do projeto ou um administrador o pode eliminar.');
    if (!remote) throw new Error('Entre na base central (e com rede) para eliminar um projeto partilhado.');
    const pending = await projectOps(localId);
    if (pending.length) throw new Error(`Há ${pending.length} alteração(ões) deste projeto por enviar ou por resolver: sincronize antes de eliminar.`);
    const rev = await pushProjectDeleted(remote, p, at);
    await measureDb.projects.update(p.id, { deletedAt: at, remoteRev: rev });
    return;
  }
  // só existe neste dispositivo: sai da fila de envio (os dados ficam; voltam à fila se for reposto)
  const ops = await projectOps(localId);
  await measureDb.transaction('rw', measureDb.projects, measureDb.outbox, async () => {
    await measureDb.projects.update(p.id, { deletedAt: at });
    await measureDb.outbox.bulkDelete(ops.map((o) => o.seq!));
  });
}

/**
 * Muda o nome de um projeto. Projeto só deste dispositivo: muda logo (e vai com o novo nome no
 * primeiro envio). Projeto na base central: só o dono, com rede; os outros membros recebem o novo
 * nome na sincronização seguinte. As medições e os percursos não são alterados.
 */
export async function renameProject(remote: Remote | null, localId: string, newName: string): Promise<void> {
  const name = newName.trim();
  if (!name) throw new Error('Indique o nome do projeto.');
  if (name.length > 120) throw new Error('Nome demasiado longo (máx. 120 caracteres).');
  const p = await measureDb.projects.get(localId);
  if (!p) throw new Error('Projeto inexistente.');
  if (p.id === LOCAL_PROJECT_ID) throw new Error('O "Projeto local" não pode mudar de nome: crie um projeto novo.');
  if (p.name === name) return;
  if (p.remoteId) {
    if (p.role !== 'dono' || p.revoked) throw new Error('Só o dono do projeto ou um administrador lhe pode mudar o nome.');
    if (!remote) throw new Error('Entre na base central (e com rede) para mudar o nome de um projeto partilhado.');
    const rev = await pushProjectDeleted(remote, p, p.deletedAt ?? null, name);
    await measureDb.projects.update(p.id, { name, remoteRev: rev });
    return;
  }
  await measureDb.projects.update(p.id, { name });
}

/**
 * E8: altera a descrição e os dados do levantamento. Projeto só deste dispositivo: muda logo.
 * Projeto na base central: só o dono, com rede, e só fica alterado depois de o servidor confirmar que
 * guardou os dados (uma base sem a migração 0007 ignorá-los-ia: nesse caso nada muda aqui e o erro
 * explica o que falta).
 */
export async function updateSurvey(remote: Remote | null, localId: string, input: { description?: string; survey: SurveyMeta }): Promise<void> {
  const survey = normalizeSurvey(input.survey);
  const description = (input.description ?? '').trim();
  if (description.length > 2000) throw new Error('Descrição demasiado longa (máx. 2000 caracteres).');
  const p = await measureDb.projects.get(localId);
  if (!p) throw new Error('Projeto inexistente.');
  if (p.deletedAt) throw new Error('Reponha o projeto antes de alterar o levantamento.');
  if (p.remoteId) {
    if (p.role !== 'dono' || p.revoked) throw new Error('Só o dono do projeto ou um administrador pode alterar os dados deste levantamento.');
    if (!remote) throw new Error('Entre na base central (e com rede) para alterar um levantamento partilhado.');
    const rev = await pushProjectDeleted(remote, { ...p, description, survey }, null);
    await measureDb.projects.update(p.id, { remoteRev: rev });
    const rp = (await remote.myProjects()).find((x) => x.id === p.remoteId);
    if (!rp || rp.survey === undefined)
      throw new Error('A base central ainda não guarda os dados do levantamento: é preciso aplicar a migração 0007 (GUIA_TESTES §0.6). Os dados do levantamento não foram alterados.');
    await measureDb.projects.update(p.id, { description: rp.description ?? description, survey: rp.survey ?? survey });
    return;
  }
  await measureDb.projects.update(p.id, { description, survey });
}

/** Repõe um projeto eliminado (mesmas permissões de quem pode eliminar). */
export async function restoreProject(remote: Remote | null, localId: string): Promise<void> {
  const p = await measureDb.projects.get(localId);
  if (!p) throw new Error('Projeto inexistente.');
  if (!p.deletedAt) return;
  if (p.remoteId) {
    if (p.role !== 'dono' || p.revoked) throw new Error('Só o dono do projeto ou um administrador o pode repor.');
    if (!remote) throw new Error('Entre na base central (e com rede) para repor um projeto partilhado.');
    const rev = await pushProjectDeleted(remote, p, null);
    await measureDb.projects.update(p.id, { deletedAt: null, remoteRev: rev });
    return;
  }
  await measureDb.projects.update(p.id, { deletedAt: null });
  // volta a pôr na fila tudo o que nunca foi enviado
  for (const m of await measureDb.measurements.where('projectId').equals(localId).toArray()) if (m.syncRev == null) await enqueue('measurement', m.id, m.rev);
  for (const t of (await measureDb.tracks.toArray()).filter((x) => x.projectId === localId && x.syncRev == null)) await enqueue('track', t.id, t.rev);
}

/** Envia a fila de medições e percursos; os projetos em `blocked` ficam para a próxima vez. */
async function pushOutbox(remote: Remote, report: SyncReport, blocked: Set<string>, parts: Parts) {
  // um projeto que o servidor não aceita não prende as alterações dos outros
  const remoteOf = async (p: LocalProject): Promise<string | null> => {
    if (!blocked.has(p.id) && (await parts.run(`Projeto "${p.name}"`, () => ensureRemoteProject(remote, p)))) return p.remoteId!;
    blocked.add(p.id);
    report.skipped++;
    return null;
  };
  const ops = await measureDb.outbox.orderBy('seq').toArray();
  const ready: { op: OutboxOp; server: ServerOp }[] = [];
  const sending = new Set<string>();
  const projects = new Map((await measureDb.projects.toArray()).map((p) => [p.id, p]));
  const projectOf = async (id: string, createdAt: string) => {
    let p = projects.get(id);
    if (!p) {
      p = { id, name: id === LOCAL_PROJECT_ID ? 'Projeto local' : 'Projeto', createdAt };
      await measureDb.projects.put(p);
      projects.set(id, p);
    }
    return p;
  };
  for (const op of ops) {
    if (op.conflict) continue; // espera decisão do utilizador
    if (op.entity === 'measurement') {
      const m = await measureDb.measurements.get(op.entityId);
      if (!m) continue;
      const p = await projectOf(m.projectId, m.createdAt);
      if (!canWrite(p)) {
        report.skipped++;
        continue;
      }
      const rp = await remoteOf(p);
      if (!rp) continue;
      sending.add(m.id);
      ready.push({ op, server: { op_id: op.opId, entity: 'measurement', id: m.id, base_rev: m.syncRev ?? null, data: toServer(m, rp) } });
    } else if (op.entity === 'track') {
      const t = await measureDb.tracks.get(op.entityId);
      if (!t) continue;
      const p = await projectOf(t.projectId, t.startedAt);
      if (!canWrite(p)) {
        report.skipped++;
        continue;
      }
      // a medição do percurso tem de existir no servidor antes do resumo
      if (t.measurementId && !sending.has(t.measurementId) && (await measureDb.measurements.get(t.measurementId))?.syncRev == null) {
        report.skipped++;
        continue;
      }
      const rp = await remoteOf(p);
      if (!rp) continue;
      ready.push({ op, server: { op_id: op.opId, entity: 'track', id: t.id, base_rev: t.syncRev ?? null, data: await trackToServer(t, rp) } });
    } else if (op.entity === 'element') {
      const e = await measureDb.elements.get(op.entityId);
      if (!e) continue;
      const p = await projectOf(e.projectId, e.createdAt);
      if (!canWrite(p)) {
        report.skipped++;
        continue;
      }
      const rp = await remoteOf(p);
      if (!rp) continue;
      // a ação e o motivo da última alteração ficam no histórico do servidor (ex.: "arquivado")
      const last = (await measureDb.elementHistory.where('elementId').equals(e.id).toArray()).filter((h) => h.rev === e.rev).at(-1);
      const action = last && ['arquivado', 'reposto', 'conflito'].includes(last.action) ? last.action : undefined;
      ready.push({ op, server: { op_id: op.opId, entity: 'element', id: e.id, base_rev: e.syncRev ?? null, data: elementToServer(e, rp, projects), ...(action ? { action } : {}), ...(last?.reason ? { reason: last.reason } : {}) } });
    }
  }
  for (let i = 0; i < ready.length; i += BATCH) {
    const chunk = ready.slice(i, i + BATCH);
    const results = await remote.push(chunk.map((c) => c.server));
    report.sent += chunk.length;
    for (const c of chunk) {
      const r = results.find((x) => x.op_id === c.op.opId);
      if (r) await applyResult(c.op, r, report);
    }
  }
}

/** Contentor privado das cópias reduzidas das fotografias (migração 0008; decisão D3). */
export const PHOTO_BUCKET = 'fotografias';

/** Mensagem clara quando o contentor ainda não existe (migração 0008 por aplicar). */
function photoUploadError(e: unknown): string {
  const msg = (e as Error).message ?? String(e);
  return /bucket not found|not found|404/i.test(msg) ? `${msg} — falta aplicar a migração 0008 (GUIA_TESTES §0.7); as fotografias continuam completas neste dispositivo.` : msg;
}

/**
 * E7/D3: envia a cópia REDUZIDA de cada fotografia (e um ficheiro com os seus dados) para o
 * contentor privado `fotografias`. O original fica só no dispositivo. Volta a enviar os dados
 * quando a fotografia é alterada; uma falha não impede o resto da sincronização.
 */
async function uploadPhotos(remote: Remote, report: SyncReport, blocked: Set<string>) {
  if (!remote.files) return;
  const projects = new Map((await measureDb.projects.toArray()).map((p) => [p.id, p]));
  for (const ph of await measureDb.photos.toArray()) {
    if (ph.uploadedAt) continue;
    if (ph.received && !(await measureDb.photoFiles.get(`${ph.id}:reduzida`))) continue;
    const p = projects.get(ph.projectId);
    if (!p || !canWrite(p) || blocked.has(p.id)) continue;
    const small = await measureDb.photoFiles.get(`${ph.id}:reduzida`);
    if (!small) continue; // sem cópia reduzida (imagem que o navegador não leu): fica só no aparelho
    try {
      const folder = await ensureRemoteProject(remote, p);
      const path = `${folder}/${ph.id}.jpg`;
      if (ph.remotePath !== path) await remote.files.put(PHOTO_BUCKET, path, small.bytes, 'image/jpeg');
      const { uploadedAt: _u, uploadError: _e, remotePath: _r, uploadedFor: _f, received: _rc, remoteUpdatedAt: _ru, ...meta } = ph;
      const json = new TextEncoder().encode(JSON.stringify({ ...meta, projectId: folder, reduzida: { path, width: small.width, height: small.height, size: small.bytes.length } }));
      await remote.files.put(PHOTO_BUCKET, `${folder}/${ph.id}.json`, json, 'application/json');
      const cur = await measureDb.photos.get(ph.id);
      // só fica "enviada" se não mudou entretanto
      await measureDb.photos.update(ph.id, { remotePath: path, uploadError: null, ...(cur?.updatedAt === ph.updatedAt ? { uploadedAt: new Date().toISOString() } : {}) });
      report.photosUploaded++;
    } catch (e) {
      report.photosFailed++;
      report.photoError = photoUploadError(e);
      await measureDb.photos.update(ph.id, { uploadError: report.photoError });
      if (isConnectionError(e)) throw e; // sem ligação não vale a pena tentar as outras
    }
  }
}

/**
 * Envia o ficheiro das posições de cada percurso terminado cuja revisão ainda não foi enviada.
 * Uma falha (ex.: sem armazenamento configurado) não impede o resto da sincronização: o percurso
 * continua completo neste dispositivo e volta a ser tentado na próxima vez.
 */
async function uploadRawTracks(remote: Remote, report: SyncReport, blocked: Set<string>) {
  if (!remote.files) return;
  const projects = new Map((await measureDb.projects.toArray()).map((p) => [p.id, p]));
  for (const t of await measureDb.tracks.where('status').equals('terminado').toArray()) {
    if (t.rawUploadedRev === t.rev || t.rawPending) continue;
    const p = projects.get(t.projectId);
    if (!p || !canWrite(p) || blocked.has(p.id)) continue;
    try {
      const path = rawPath(await ensureRemoteProject(remote, p), t.id);
      const points = await measureDb.trackPoints.where('trackId').equals(t.id).toArray();
      const edits = await measureDb.trackEdits.where('trackId').equals(t.id).toArray();
      await remote.files.put(RAW_BUCKET, path, await encodeRaw(t, points, edits), RAW_MIME);
      await measureDb.transaction('rw', measureDb.tracks, measureDb.outbox, async () => {
        const cur = await measureDb.tracks.get(t.id);
        await measureDb.tracks.update(t.id, { rawPath: path, rawUploadedRev: t.rev });
        // o resumo no servidor passa a apontar para o ficheiro
        if (cur && cur.rawPath !== path) await enqueue('track', t.id, cur.rev);
      });
      report.rawUploaded++;
    } catch (e) {
      report.rawFailed++;
      report.rawError = (e as Error).message;
      if (isConnectionError(e)) throw e;
    }
  }
}

/** Descarrega as posições dos percursos recebidos de colegas (primeiro as do projeto aberto). */
async function downloadRawTracks(remote: Remote, report: SyncReport) {
  if (!remote.files) return;
  const { now, later } = fileOrder(await measureDb.projects.toArray());
  const wait = new Set(later.map((p) => p.id));
  const first = now[0]?.id;
  const pending = (await measureDb.tracks.toArray()).filter((x) => x.rawPending && !wait.has(x.projectId));
  for (const t of pending.sort((a, b) => Number(b.projectId === first) - Number(a.projectId === first))) {
    try {
      const f = await decodeRaw(await remote.files.get(RAW_BUCKET, t.rawPending!));
      await measureDb.transaction('rw', [measureDb.tracks, measureDb.trackPoints, measureDb.outbox, measureDb.trackEdits], async () => {
        // alterações locais por enviar têm prioridade (nada é sobreposto)
        if (await measureDb.outbox.where('entityId').equals(t.id).first()) return;
        // cópia de um percurso de outro dispositivo: substituída pela versão do servidor
        await measureDb.trackPoints.where('trackId').equals(t.id).delete();
        await measureDb.trackPoints.bulkAdd(f.points.map((p) => ({ ...p, trackId: t.id })));
        // histórico das edições (E4): acrescenta as que faltam, nunca apaga as locais
        for (const e of f.edits ?? []) if (!(await measureDb.trackEdits.get(e.id))) await measureDb.trackEdits.add({ ...e, trackId: t.id });
        await measureDb.tracks.update(t.id, { rawPath: t.rawPending, rawPending: null, createdBy: f.track.createdBy || t.createdBy, opts: f.track.opts ?? t.opts });
      });
      report.rawDownloaded++;
    } catch (e) {
      report.rawFailed++;
      report.rawError = (e as Error).message;
      if (isConnectionError(e)) throw e;
    }
  }
}

/** E8: descrição e levantamento vindos do servidor (ausentes numa base sem a migração 0007: nada muda). */
function remoteSurvey(d: { description?: unknown; survey?: unknown }): Partial<LocalProject> {
  return {
    ...(typeof d.description === 'string' ? { description: d.description } : {}),
    ...(d.survey && typeof d.survey === 'object' ? { survey: d.survey as SurveyMeta } : {}),
  };
}

/** O que a pessoa pode fazer no projeto. Sem a migração 0023 só vem o papel. */
const rightsOf = (rp: RemoteProject): Partial<LocalProject> => ({ role: rp.role, own: rp.mine, manage: rp.manage, prices: rp.prices });

/** O cargo da pessoa na empresa (sem a migração 0023 não há cargos). */
async function receiveCargo(remote: Remote) {
  if (!remote.company) return;
  try {
    saveMyCargo((await remote.company.me()).cargo);
  } catch (e) {
    if (!isMissing(e)) throw e;
    saveMyCargo(null);
  }
}

/**
 * Atualiza a lista local de projetos a partir do servidor; devolve quantos são novos. Os novos (e aqueles
 * a que se voltou a ter acesso) ficam com `pullPending` até terem sido recebidos por inteiro.
 */
async function reconcileProjects(remote: Remote): Promise<number> {
  await receiveCargo(remote);
  const mine = await remote.myProjects();
  const locals = await measureDb.projects.toArray();
  const byRemote = new Map(locals.filter((p) => p.remoteId).map((p) => [p.remoteId!, p]));
  let added = 0;
  for (const rp of mine) {
    const lp = byRemote.get(rp.id);
    const unsent = lp ? undefined : locals.find((p) => !p.remoteId && (p.creating?.id ?? p.id) === rp.id);
    if (unsent) {
      // criado aqui, sem se saber que chegou ao servidor. Eliminado aqui entretanto: não volta a aparecer
      const rev = unsent.deletedAt && !rp.deletedAt && rp.role === 'dono' ? await pushProjectDeleted(remote, { ...unsent, remoteId: rp.id, remoteRev: rp.rev }, unsent.deletedAt) : rp.rev;
      await measureDb.projects.update(unsent.id, { remoteId: rp.id, remoteRev: rev, ...rightsOf(rp), revoked: false, creating: null, ...(unsent.nameUnknown ? { name: rp.name, nameUnknown: false, pullPending: true } : {}) });
    } else if (!lp) {
      await measureDb.projects.put({ id: rp.id, name: rp.name, createdAt: rp.addedAt, remoteId: rp.id, remoteRev: rp.rev, ...rightsOf(rp), revoked: false, deletedAt: rp.deletedAt ?? null, pullPending: true, ...remoteSurvey(rp) });
      added++;
    } else {
      // eliminado/reposto pelo dono noutro dispositivo
      await measureDb.projects.update(lp.id, { name: rp.name, remoteRev: rp.rev, ...rightsOf(rp), revoked: false, deletedAt: rp.deletedAt ?? null, ...(lp.revoked ? { pullPending: true } : {}), ...remoteSurvey(rp) });
    }
  }
  const ids = new Set(mine.map((p) => p.id));
  for (const lp of locals) {
    if (lp.remoteId && !ids.has(lp.remoteId) && !lp.revoked) await measureDb.projects.update(lp.id, { revoked: true });
  }
  // o "Projeto local" é sempre de quem o usa: se está ligado a um projeto que esta conta não tem, é de outra conta
  const local = locals.find((p) => p.id === LOCAL_PROJECT_ID);
  if (local?.remoteId && !ids.has(local.remoteId)) await detachForeignLocal(local);
  return added;
}

/** Aplica as alterações recebidas do servidor (nunca sobrepõe alterações locais por enviar). */
async function applyChanges(changes: PullResult['changes'], report: SyncReport) {
  const byRemote = new Map((await measureDb.projects.toArray()).filter((p) => p.remoteId).map((p) => [p.remoteId!, p]));
  const localProject = async (rp: string) => {
    let lp = byRemote.get(rp);
    if (!lp) {
      lp = { id: rp, name: 'Projeto partilhado', createdAt: new Date().toISOString(), remoteId: rp, remoteRev: null, role: null, pullPending: true };
      await measureDb.projects.put(lp);
      byRemote.set(rp, lp);
    }
    return lp;
  };
  for (const ch of changes) {
    const d = ch.data;
    if (ch.entity === 'project') {
      const lp = await localProject(ch.id);
      await measureDb.projects.update(lp.id, { name: String(d.name), remoteRev: ch.rev, deletedAt: (d.deletedAt as string | null) ?? null, ...remoteSurvey(d) });
    } else if (ch.entity === 'measurement') {
      const lp = await localProject(String(d.projectId));
      await measureDb.transaction('rw', measureDb.measurements, measureDb.history, measureDb.outbox, async () => {
        const cur = await measureDb.measurements.get(ch.id);
        const pending = await measureDb.outbox.where('entityId').equals(ch.id).first();
        if (!cur) {
          const m = fromServer(d, lp.id);
          m.rev = 1;
          await measureDb.measurements.add(m);
          await measureDb.history.add(history(m, 'recebida', {}, 'Recebida da base central'));
          report.received++;
          return;
        }
        if ((cur.syncRev ?? 0) >= ch.rev) return; // já conhecida (inclui as próprias alterações)
        if (pending) return; // há alterações locais por enviar: o envio deteta o conflito, nada é sobreposto
        const next = fromServer(d, cur.projectId, cur);
        await measureDb.measurements.put(next);
        await measureDb.history.add(history(next, 'recebida', diffMeasurement(cur, next), 'Alteração recebida da base central'));
        report.received++;
      });
    } else if (ch.entity === 'track') {
      const lp = await localProject(String(d.projectId));
      await measureDb.transaction('rw', measureDb.tracks, measureDb.outbox, async () => {
        const cur = await measureDb.tracks.get(ch.id);
        const raw = (d.rawFile as string | null) ?? null;
        if (!cur) {
          // percurso de um colega: só depois de as posições estarem no servidor
          if (!raw) return;
          await measureDb.tracks.add(trackFromServer(d, lp.id, raw));
          report.received++;
          return;
        }
        if ((cur.syncRev ?? 0) >= ch.rev) return;
        if (await measureDb.outbox.where('entityId').equals(ch.id).first()) return;
        // revisto noutro dispositivo: volta a descarregar as posições (as deste dispositivo ficam como estão)
        const refetch = raw && cur.deviceId !== deviceId() ? { rawPending: raw } : {};
        await measureDb.tracks.update(cur.id, {
          name: String(d.name ?? cur.name),
          status: d.status as TrackRow['status'],
          includeGaps: Boolean(d.includeGaps),
          measurementId: (d.measurementId as string) ?? cur.measurementId,
          syncRev: ch.rev,
          ...refetch,
        });
        report.received++;
      });
    } else if (ch.entity === 'element') {
      // elemento de um levantamento ligado de que não é membro (0010): fica só para consulta, sem criar
      // aqui um projeto que não lhe foi partilhado
      const localOf = (r: string) => byRemote.get(r)?.id ?? r;
      if (await applyElementChange(ch.id, ch.rev, d, localOf)) report.received++;
    }
  }
  await applyRefChanges(changes, report.refs);
}

/**
 * Uma ronda completa: envia, atualiza os projetos e recebe as alterações dos outros. Lança
 * `SyncIncomplete` no fim se alguma parte falhou; as outras ficam feitas.
 */
export async function syncOnce(remote: Remote, userId: string): Promise<SyncReport> {
  const report: SyncReport = {
    sent: 0,
    applied: 0,
    conflicts: 0,
    refused: 0,
    received: 0,
    skipped: 0,
    projectsAdded: 0,
    refs: { sent: 0, applied: 0, conflicts: 0, refused: 0, received: 0, waiting: 0 },
    calibrations: { sent: 0, received: 0, unavailable: false },
    datasets: emptyDatasetReport(),
    production: emptyProdReport(),
    documents: emptyDocsReport(),
    rawUploaded: 0,
    rawDownloaded: 0,
    rawFailed: 0,
    photosUploaded: 0,
    photosFailed: 0,
    photosReceived: 0,
    photosReceiveFailed: 0,
    photosReceiveLeft: 0,
    filesLater: 0,
    at: new Date().toISOString(),
  };

  // —— envio ——
  // projetos criados neste dispositivo (mesmo vazios, para poderem ser partilhados)
  const parts = new Parts();
  const blocked = new Set<string>();
  for (const p of await measureDb.projects.toArray()) {
    if (p.remoteId || p.id === LOCAL_PROJECT_ID || !canWrite(p)) continue;
    if (!(await parts.run(`Projeto "${p.name}"`, () => ensureRemoteProject(remote, p)))) blocked.add(p.id);
  }
  await parts.run('Posições dos percursos', () => uploadRawTracks(remote, report, blocked)); // antes do resumo, que passa a indicar o ficheiro
  await parts.run('Medições', () => pushOutbox(remote, report, blocked, parts));
  await parts.run('Referências PK', () => pushRefs(remote, userId, report.refs));

  // —— projetos (partilhas novas, papéis, remoções) e receção ——
  // juntos: sem a lista de projetos em dia, o que se recebesse ficava num projeto por conhecer
  await parts.run(RECEIVING, async () => {
    const since = localStorage.getItem(cursorKey(userId)) ?? '0';
    report.projectsAdded = await reconcileProjects(remote);
    const incomplete = await measureDb.projects.filter((p) => !!p.pullPending && !p.revoked && !!p.remoteId).toArray();
    if (since !== '0') {
      // projeto partilhado entretanto: recebe-o por inteiro (as alterações antigas não vêm no cursor)
      for (const p of incomplete) {
        await applyChanges((await remote.pull('0', p.remoteId)).changes, report);
        await measureDb.projects.update(p.id, { pullPending: false });
      }
    }
    const pulled = await remote.pull(since);
    await applyChanges(pulled.changes, report);
    localStorage.setItem(cursorKey(userId), pulled.cursor);
    if (since === '0') for (const p of incomplete) await measureDb.projects.update(p.id, { pullPending: false });
  });
  await parts.run('Calibrações de PK', () => syncCalibrations(remote, userId, report.calibrations));
  await parts.run('Conjuntos de PK', () => syncDatasets(remote, report.datasets));
  await parts.run('Pinturas', () => syncProduction(remote, userId, report.production, (id) => publishProject(remote, id)));
  await parts.run('Documentos do projeto', () => syncDocuments(remote, report.documents, (id) => publishProject(remote, id)));
  // os ficheiros grandes ficam para o fim: numa rede fraca, primeiro passam os dados
  await parts.run('Posições dos percursos', () => downloadRawTracks(remote, report));
  await parts.run('Fotografias', () => uploadPhotos(remote, report, blocked));
  await parts.run('Fotografias', async () => {
    if (!remote.files) return;
    const { now, later } = fileOrder(await measureDb.projects.toArray());
    report.filesLater = later.length;
    await receivePhotos(remote.files, PHOTO_BUCKET, now, report);
  });
  if (parts.failures.length) throw new SyncIncomplete(report, parts.failures, parts.stopped);
  return report;
}

// —— conflitos (medições e percursos; as referências PK resolvem-se no seu detalhe) ——

export async function conflicts(): Promise<(OutboxOp & { measurement: Measurement | undefined; track: TrackRow | undefined; element: ElementRow | undefined })[]> {
  const ops = (await measureDb.outbox.toArray()).filter((o) => o.conflict);
  return Promise.all(
    ops.map(async (o) => ({
      ...o,
      measurement: o.entity === 'measurement' ? await measureDb.measurements.get(o.entityId) : undefined,
      track: o.entity === 'track' ? await measureDb.tracks.get(o.entityId) : undefined,
      element: o.entity === 'element' ? await measureDb.elements.get(o.entityId) : undefined,
    })),
  );
}

/** Ids de projeto do servidor → ids locais (elementos). */
async function remoteToLocal(): Promise<(r: string) => string> {
  const byRemote = new Map((await measureDb.projects.toArray()).filter((p) => p.remoteId).map((p) => [p.remoteId!, p.id]));
  return (r) => byRemote.get(r) ?? r;
}

/** Conflitos de elementos (E9): mesma regra das medições — nada é sobreposto sem decisão. */
async function resolveElement(seq: number, keepMine: boolean) {
  const localOf = await remoteToLocal();
  await measureDb.transaction('rw', [measureDb.elements, measureDb.elementHistory, measureDb.outbox], async () => {
    const op = await measureDb.outbox.get(seq);
    if (!op?.conflict) return;
    if (keepMine) {
      const rev = await keepMineElement(op.entityId, op.conflict.serverRev, op.conflict.server, localOf);
      if (rev != null) await enqueue('element', op.entityId, rev);
    } else {
      await useServerElement(op.entityId, op.conflict.serverRev, op.conflict.server, localOf);
      await measureDb.outbox.delete(seq);
    }
  });
}

/**
 * Mantém a versão local: passa a partir da revisão do servidor e volta a enviar (o servidor regista
 * a substituição no histórico; a versão do servidor fica no histórico local).
 */
export async function resolveKeepMine(seq: number) {
  if ((await measureDb.outbox.get(seq))?.entity === 'element') return resolveElement(seq, true);
  await measureDb.transaction('rw', [measureDb.measurements, measureDb.history, measureDb.outbox, measureDb.tracks], async () => {
    const op = await measureDb.outbox.get(seq);
    if (!op?.conflict) return;
    if (op.entity === 'track') {
      const t = await measureDb.tracks.get(op.entityId);
      if (!t) return;
      await measureDb.tracks.update(t.id, { syncRev: op.conflict.serverRev });
      await enqueue('track', t.id, t.rev);
      return;
    }
    const m = await measureDb.measurements.get(op.entityId);
    if (!m) return;
    const server = fromServer(op.conflict.server, m.projectId, m);
    const next: Measurement = { ...m, rev: m.rev + 1, syncRev: op.conflict.serverRev, updatedAt: new Date().toISOString(), updatedBy: who(), deviceId: deviceId() };
    await measureDb.measurements.put(next);
    await measureDb.history.add(history(next, 'conflito', diffMeasurement(server, next), `Conflito resolvido: mantida a versão deste dispositivo (a do servidor, rev ${op.conflict.serverRev}, fica registada aqui)`));
    await enqueue('measurement', m.id, next.rev);
  });
}

/** Aceita a versão do servidor (a versão local fica registada no histórico). */
export async function resolveUseServer(seq: number) {
  if ((await measureDb.outbox.get(seq))?.entity === 'element') return resolveElement(seq, false);
  await measureDb.transaction('rw', [measureDb.measurements, measureDb.history, measureDb.outbox, measureDb.tracks], async () => {
    const op = await measureDb.outbox.get(seq);
    if (!op?.conflict) return;
    if (op.entity === 'track') {
      const t = await measureDb.tracks.get(op.entityId);
      const d = op.conflict.server;
      if (t) await measureDb.tracks.update(t.id, { name: String(d.name ?? t.name), status: (d.status as TrackRow['status']) ?? t.status, includeGaps: Boolean(d.includeGaps), syncRev: op.conflict.serverRev });
      await measureDb.outbox.delete(seq);
      return;
    }
    const m = await measureDb.measurements.get(op.entityId);
    if (!m) return;
    const next = fromServer(op.conflict.server, m.projectId, m);
    await measureDb.measurements.put(next);
    await measureDb.history.add(history(next, 'conflito', diffMeasurement(m, next), `Conflito resolvido: aceite a versão do servidor (rev ${op.conflict.serverRev}); a versão local fica registada aqui`));
    await measureDb.outbox.delete(seq);
  });
}

/** Resumo para a interface. */
export async function syncCounts(userId?: string | null) {
  const ops = await measureDb.outbox.toArray();
  const prod = await prodCounts();
  const docs = await docsCounts();
  const r = userId ? await refCounts(userId) : { pending: 0, waiting: 0, conflicts: 0, refused: 0 };
  return {
    pending: ops.filter((o) => !o.conflict && !o.error).length + r.pending + prod.pending + docs.pending,
    conflicts: ops.filter((o) => o.conflict).length + prod.conflicts + docs.conflicts,
    refused: ops.filter((o) => o.error && !o.conflict).length + r.refused + prod.refused + docs.refused,
    refConflicts: r.conflicts,
    refsWaiting: r.waiting,
  };
}
