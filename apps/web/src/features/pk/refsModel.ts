/**
 * Modelo das referências de PK observadas (registadas pelo utilizador após consulta ao IPKm ou
 * leitura de um marco) e do respetivo histórico de alterações. Funções puras: usadas pela base de
 * dados local, pela sincronização e pelos testes.
 */
import type { KmDirection, ObservedRef, RefStatus } from '@roadmeasure/geo';

export type CoordSource = 'gps' | 'mapa' | 'manual' | 'importada';
export type PkObservedIn = 'IPKm' | 'marco' | 'outro';

export interface PkReference {
  id: string;
  road: string;
  /** PK observado (m). */
  pk: number;
  lon: number;
  lat: number;
  /** Precisão GPS (m). */
  accuracy: number | null;
  direction: KmDirection | null;
  /** Rumo GPS no momento do registo (graus), se em movimento. */
  heading: number | null;
  coordSource: CoordSource;
  observedIn: PkObservedIn;
  user: string;
  notes: string;
  status: RefStatus;
  /** Data e hora da observação. */
  observedAt: string;
  createdAt: string;
  updatedAt: string;
  /** Revisão (incrementa em cada alteração) — usada na sincronização. */
  rev: number;
  deviceId: string;
  /** Versão recebida noutra sincronização, em conflito com esta, à espera de decisão. */
  conflict: PkReference | null;
  // —— base central (features/sync/refSync.ts); ausentes = nunca sincronizada ——
  /** Última revisão confirmada pelo servidor. */
  syncRev?: number | null;
  /** Revisão local que corresponde a `syncRev` (diferente de `rev` = há alterações por enviar). */
  syncLocalRev?: number | null;
  /** O conflito em `conflict` veio do servidor, com esta revisão. */
  conflictServerRev?: number | null;
  /** Recusada pelo servidor (permissão/validação), com o motivo; volta a ser enviada após nova alteração (rev). */
  syncError?: { code: string; message: string; at: string; rev: number } | null;
  /** Classificação no servidor: só um validador a muda para "oficial", com fonte identificada. */
  classification?: 'observado' | 'oficial';
  sourceEntity?: string | null;
  sourceReference?: string | null;
}

export type HistoryAction = 'criada' | 'editada' | 'validada' | 'rejeitada' | 'reposta' | 'importada' | 'conflito' | 'conflito-resolvido' | 'recebida';

export interface RefHistoryEntry {
  id: string;
  refId: string;
  at: string;
  user: string;
  deviceId: string;
  action: HistoryAction;
  /** Campos alterados: valor anterior e novo. */
  changes: Record<string, { from: unknown; to: unknown }>;
  reason: string;
}

/** Campos que o utilizador pode corrigir. */
export const EDITABLE: (keyof PkReference)[] = ['road', 'pk', 'lon', 'lat', 'accuracy', 'direction', 'heading', 'coordSource', 'observedIn', 'notes', 'observedAt'];

export const FIELD_LABEL: Partial<Record<keyof PkReference, string>> = {
  road: 'Estrada',
  pk: 'PK',
  lon: 'Longitude',
  lat: 'Latitude',
  accuracy: 'Precisão GPS',
  direction: 'Sentido',
  heading: 'Rumo',
  coordSource: 'Origem das coordenadas',
  observedIn: 'PK lido em',
  notes: 'Observações',
  observedAt: 'Data da observação',
  status: 'Estado',
};

export const STATUS_LABEL: Record<RefStatus, string> = { 'por-validar': 'Por validar', validada: 'Validada', rejeitada: 'Rejeitada' };
export const COORD_SOURCE_LABEL: Record<CoordSource, string> = { gps: 'GPS', mapa: 'Ajustada no mapa', manual: 'Introduzida manualmente', importada: 'Importada' };
export const OBSERVED_IN_LABEL: Record<PkObservedIn, string> = { IPKm: 'App IPKm (IP)', marco: 'Marco quilométrico no terreno', outro: 'Outra fonte' };

export function diff(before: PkReference, after: PkReference, keys: (keyof PkReference)[] = [...EDITABLE, 'status']): RefHistoryEntry['changes'] {
  const out: RefHistoryEntry['changes'] = {};
  for (const k of keys) if (before[k] !== after[k]) out[k] = { from: before[k], to: after[k] };
  return out;
}

export function toObserved(r: PkReference): ObservedRef {
  return {
    id: r.id,
    road: r.road,
    pk: r.pk,
    lonLat: [r.lon, r.lat],
    accuracy: r.accuracy,
    direction: r.direction,
    heading: r.heading,
    status: r.status,
    createdAt: r.observedAt,
  };
}

/** Erros de preenchimento (antes de qualquer verificação geográfica). */
export function validateInput(r: Pick<PkReference, 'road' | 'pk' | 'lon' | 'lat' | 'user' | 'accuracy'>): string[] {
  const e: string[] = [];
  if (!r.road.trim()) e.push('Indique a estrada.');
  if (!Number.isFinite(r.pk) || r.pk < 0 || r.pk > 1_000_000) e.push('PK inválido.');
  if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon) || Math.abs(r.lat) > 90 || Math.abs(r.lon) > 180) e.push('Coordenadas inválidas.');
  // continente, Madeira e Açores (mesmos limites do controlo de qualidade em @roadmeasure/geo)
  else if (r.lon < -31.6 || r.lon > -6.1 || r.lat < 32.3 || r.lat > 42.2) e.push('Coordenadas fora de Portugal.');
  if (!r.user.trim()) e.push('Indique o utilizador responsável.');
  if (r.accuracy !== null && !(r.accuracy >= 0 && r.accuracy < 10000)) e.push('Precisão GPS inválida.');
  return e;
}

// ———————————— Sincronização (pacotes trocados entre utilizadores) ————————————

export const SYNC_FORMAT = 'roadmeasure-pk-referencias';
export const SYNC_VERSION = 1;

export interface SyncPackage {
  format: typeof SYNC_FORMAT;
  version: number;
  exportedAt: string;
  deviceId: string;
  user: string;
  refs: PkReference[];
  history: RefHistoryEntry[];
}

export interface MergeResult {
  /** Referências a gravar (novas ou atualizadas). */
  put: PkReference[];
  /** Entradas de histórico novas. */
  history: RefHistoryEntry[];
  added: number;
  updated: number;
  unchanged: number;
  conflicts: number;
}

/** Ações do histórico que alteram o conteúdo de uma referência. */
const CONTENT_ACTIONS = new Set<HistoryAction>(['criada', 'editada', 'validada', 'rejeitada', 'reposta', 'conflito-resolvido', 'recebida']);

/** Estado de sincronização com a base central (é deste dispositivo: não viaja nos pacotes). */
export function syncFields(r: PkReference): Pick<PkReference, 'syncRev' | 'syncLocalRev' | 'conflictServerRev' | 'syncError' | 'classification' | 'sourceEntity' | 'sourceReference'> {
  return { syncRev: r.syncRev ?? null, syncLocalRev: r.syncLocalRev ?? null, conflictServerRev: r.conflictServerRev ?? null, syncError: r.syncError ?? null, classification: r.classification, sourceEntity: r.sourceEntity, sourceReference: r.sourceReference };
}

/** Remove o estado de sincronização deste dispositivo (para exportar num pacote). */
export function withoutSync(r: PkReference): PkReference {
  const { syncRev: _a, syncLocalRev: _b, conflictServerRev: _c, syncError: _d, ...rest } = r;
  return { ...rest, conflict: null };
}

/** Igualdade do conteúdo relevante (ignora conflito pendente). */
export function sameContent(a: PkReference, b: PkReference): boolean {
  return [...EDITABLE, 'status', 'user'].every((k) => a[k as keyof PkReference] === b[k as keyof PkReference]);
}

/**
 * Funde um pacote recebido com os dados locais. Regras:
 * - referência nova → acrescentada;
 * - mesma referência com revisão superior → a recebida substitui (a anterior fica no histórico);
 * - mesma revisão mas conteúdo diferente (edições simultâneas) → CONFLITO: a local mantém-se e a
 *   recebida fica guardada à espera de decisão; nada é substituído automaticamente;
 * - histórico: união por identificador.
 * Nenhuma referência local é apagada.
 */
export function mergePackage(local: PkReference[], localHistory: RefHistoryEntry[], pkg: SyncPackage, me: { user: string; deviceId: string }, now = new Date().toISOString()): MergeResult {
  if (pkg.format !== SYNC_FORMAT) throw new Error('Ficheiro não é um pacote de referências PK do RoadMeasure.');
  if (pkg.version > SYNC_VERSION) throw new Error(`Versão do pacote (${pkg.version}) mais recente do que esta aplicação.`);
  const byId = new Map(local.map((r) => [r.id, r]));
  const haveHist = new Set(localHistory.map((h) => h.id));
  const res: MergeResult = { put: [], history: [], added: 0, updated: 0, unchanged: 0, conflicts: 0 };
  const log = (refId: string, action: HistoryAction, changes: RefHistoryEntry['changes'], reason: string) =>
    res.history.push({ id: crypto.randomUUID(), refId, at: now, user: me.user, deviceId: me.deviceId, action, changes, reason });

  for (const h of pkg.history) if (!haveHist.has(h.id)) res.history.push(h);

  for (const inc of pkg.refs) {
    const incoming: PkReference = { ...inc, conflict: null };
    const cur = byId.get(incoming.id);
    if (!cur) {
      res.put.push(incoming);
      res.added++;
      if (!pkg.history.some((h) => h.refId === incoming.id)) log(incoming.id, 'importada', {}, `Recebida de ${pkg.user || 'outro utilizador'} (${pkg.deviceId.slice(0, 8)})`);
      continue;
    }
    if (sameContent(cur, incoming)) {
      if (incoming.rev > cur.rev) res.put.push({ ...cur, rev: incoming.rev });
      res.unchanged++;
      continue;
    }
    // Linhagem pelo histórico: que alterações conhece cada lado?
    const localEdits = new Set(localHistory.filter((h) => h.refId === cur.id && CONTENT_ACTIONS.has(h.action)).map((h) => h.id));
    const incEdits = new Set(pkg.history.filter((h) => h.refId === cur.id && CONTENT_ACTIONS.has(h.action)).map((h) => h.id));
    const onlyLocal = [...localEdits].filter((id) => !incEdits.has(id)).length;
    const onlyInc = [...incEdits].filter((id) => !localEdits.has(id)).length;
    if (onlyInc > 0 && onlyLocal === 0) {
      // o remetente tem alterações que não temos e já conhecia todas as nossas → avança
      res.put.push({ ...incoming, ...syncFields(cur), rev: Math.max(incoming.rev, cur.rev), conflict: cur.conflict });
      res.updated++;
    } else if (onlyLocal > 0 && onlyInc === 0) {
      res.unchanged++; // a versão local é mais recente do que a recebida
    } else {
      // alterações dos dois lados: nada é substituído — fica a aguardar decisão
      res.put.push({ ...cur, conflict: incoming });
      res.conflicts++;
      log(cur.id, 'conflito', diff(cur, incoming), `Alteração simultânea de ${pkg.user || 'outro utilizador'} — a aguardar decisão`);
    }
  }
  return res;
}
