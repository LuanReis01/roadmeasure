/**
 * Efeito e registo das calibrações de PK.
 *
 * Cada PK confirmado no local é uma referência observada (refsDb.ts). O motor recalcula os PK a partir
 * das referências; os dados originais nunca mudam. Aqui calcula-se o efeito ANTES de confirmar
 * (`simulate`) e guarda-se, por cada alteração, um registo que nunca é editado nem apagado.
 * Reverter = rejeitar a referência (com motivo): o motor volta ao cálculo anterior e fica outro registo.
 */
import { calibrateReferences, formatPk, recalibrateRoute, type KmDirection, type LonLat, type ObservedRef, type RecalScope } from '@roadmeasure/geo';
import { pkDb } from './db';
import { OSM_CALIB_OPTS, mergeObservedIntoOsm } from './osmPk';
import { toObserved, type PkReference } from './refsModel';
import { deviceId, userName } from './identity';
import type { Confidence, PkEngine } from './pkEngine';

export type CalibKind = 'confirmacao' | 'correcao' | 'validacao' | 'reversao' | 'reposicao';
export type CalibOutcome = 'aplicada' | 'pendente-validacao' | 'sem-efeito' | 'revertida';

export const KIND_LABEL: Record<CalibKind, string> = {
  confirmacao: 'PK confirmado no local',
  correcao: 'Confirmação corrigida',
  validacao: 'Confirmação validada',
  reversao: 'Calibração revertida',
  reposicao: 'Confirmação reposta',
};
export const OUTCOME_LABEL: Record<CalibOutcome, string> = {
  aplicada: 'aplicada',
  'pendente-validacao': 'guardada, a aguardar validação',
  'sem-efeito': 'guardada, sem efeito por agora',
  revertida: 'revertida',
};
export const SCOPE_LABEL: Record<RecalScope, string> = {
  local: 'só entre as referências vizinhas',
  segmento: 'segmento à volta da confirmação',
  eixo: 'todo o eixo',
};

export interface CalibEffect {
  /** PK apresentado no local antes da confirmação (null: não havia). */
  pkBefore: number | null;
  /** Fonte desse PK. */
  source: string;
  /** PK confirmado − PK anterior (m). */
  diff: number | null;
  result: Exclude<CalibOutcome, 'revertida'>;
  scope: RecalScope | null;
  /** Troço onde os PK mudam. */
  segment: { pkFrom: number; pkTo: number; length: number } | null;
  /** Referências que limitam o troço. */
  refsUsed: string[];
  method: string;
  message: string;
}

export interface CalibrationRecord extends Omit<CalibEffect, 'result'> {
  id: string;
  at: string;
  kind: CalibKind;
  refId: string;
  road: string;
  pkConfirmed: number;
  /** PK apresentado no local depois da alteração. */
  pkAfter: number | null;
  lon: number;
  lat: number;
  accuracy: number | null;
  direction: KmDirection | null;
  result: CalibOutcome;
  confidence: Confidence | null;
  reason: string;
  user: string;
  deviceId: string;
  /** Confirmada pela base central. */
  syncedAt?: string | null;
  /** Motivo por que a base central recusou o registo. */
  syncError?: string;
}

const IDENT_M = 50;

/** PK apresentado pelo motor num ponto de uma estrada. */
export const pkAt = (engine: PkEngine, road: string, p: LonLat) => engine.identify(p, IDENT_M, road);

/** Efeito de confirmar `ref` (se já existir no motor, é primeiro retirada). */
export function simulate(engine: PkEngine, ref: ObservedRef): CalibEffect {
  const ident = pkAt(engine, ref.road, ref.lonLat);
  const pkBefore = ident.pk?.pk ?? null;
  const base = { pkBefore, source: ident.pk?.sourceName ?? '', diff: pkBefore === null ? null : ref.pk - pkBefore, scope: null, segment: null, refsUsed: [] as string[] };
  const label = (id: string) => {
    const r = engine.refById.get(id);
    return r ? `◆ ${formatPk(r.pk)}` : id;
  };

  // conjunto importado com PK: correção ao longo do seu eixo
  const imp = engine.importRouteFor(ref.road, ref.lonLat);
  if (imp && (!ident.pk || ident.pk.sourceId === imp.datasetId)) {
    const method = 'Correção ao longo do eixo importado, a diminuir até às referências vizinhas';
    const r = recalibrateRoute(imp.base, [...imp.refs.filter((x) => x.id !== ref.id), ref]);
    const applied = r.applied.find((a) => a.refId === ref.id);
    if (r.route && applied) {
      const s = r.segments.find((x) => x.refIds.includes(ref.id))!;
      const ends = [r.route.measureAt(s.alongFrom).pk, r.route.measureAt(s.alongTo).pk].sort((a, b) => a - b);
      return { ...base, result: 'aplicada', scope: applied.scope, segment: { pkFrom: ends[0], pkTo: ends[1], length: s.alongTo - s.alongFrom }, refsUsed: s.refIds.filter((x) => x !== ref.id).map(label), method, message: '' };
    }
    const rej = r.rejected.find((a) => a.refId === ref.id);
    // uma repetição da mesma leitura não muda nada
    return { ...base, result: rej ? 'pendente-validacao' : 'sem-efeito', method, message: rej?.message ?? 'Este local já tinha uma confirmação igual.' };
  }

  // rede nacional: PK interpolado entre referências observadas e marcos do OpenStreetMap
  const lines = engine.rrn.roadLines.get(ref.road);
  if (!lines) return { ...base, result: 'sem-efeito', method: '', message: 'Esta estrada não tem eixo com PK nos dados disponíveis. A confirmação fica guardada.' };
  const method = 'Interpolação ao longo do eixo entre as referências vizinhas';
  const bad = new Set(engine.refCalib.issues.filter((i) => i.severity === 'erro').map((i) => i.refId));
  const others = engine.refs.filter((r) => r.road === ref.road && r.id !== ref.id && !bad.has(r.id)).map(toObserved);
  const merged = mergeObservedIntoOsm(engine.osmRefs(ref.road), [...others, ref]).refs;
  const calib = calibrateReferences(new Map([[ref.road, lines]]), merged, OSM_CALIB_OPTS);
  const error = calib.issues.find((i) => (i.refId === ref.id || i.otherId === ref.id) && i.severity === 'erro');
  if (error) return { ...base, result: 'pendente-validacao', method, message: error.message };
  const around = calib.segments.filter((s) => !s.broken && (s.fromRef === ref.id || s.toRef === ref.id));
  if (!around.length)
    return { ...base, result: 'sem-efeito', method, message: merged.length < 2 ? 'É a primeira referência desta estrada. Com mais uma, a aplicação calcula os PK entre as duas.' : 'Ainda não há outra referência compatível neste eixo para calcular os PK à volta.' };
  const byId = new Map(merged.map((m) => [m.id, m]));
  const pks = around.flatMap((s) => [s.pkFrom, s.pkTo]);
  return {
    ...base,
    result: 'aplicada',
    scope: 'local',
    segment: { pkFrom: Math.min(...pks), pkTo: Math.max(...pks), length: around.reduce((a, s) => a + Math.abs(s.alongTo - s.alongFrom), 0) },
    refsUsed: around.map((s) => (s.fromRef === ref.id ? s.toRef : s.fromRef)).map((id) => (id.startsWith('osm:') ? `marco OpenStreetMap ${formatPk(byId.get(id)!.pk)}` : label(id))),
    method,
    message: '',
  };
}

/** Registo de uma alteração já feita: compara o motor antes e depois. */
export function buildRecord(before: PkEngine | null, after: PkEngine, ref: PkReference, kind: CalibKind, reason: string, who: { user: string; deviceId: string }, now = new Date().toISOString()): CalibrationRecord {
  const p: LonLat = [ref.lon, ref.lat];
  const b = before ? pkAt(before, ref.road, p) : null;
  const a = pkAt(after, ref.road, p);
  const rejected = ref.status === 'rejeitada';
  // numa reversão, o troço é o que estava afetado
  const effect = simulate(rejected && before ? before : after, { ...toObserved(ref), ...(rejected ? { status: before?.refById.get(ref.id)?.status ?? 'por-validar' } : {}) });
  const pkBefore = b?.pk?.pk ?? null;
  const { result: _result, ...rest } = effect;
  return {
    ...rest,
    id: crypto.randomUUID(),
    at: now,
    kind,
    refId: ref.id,
    road: ref.road,
    pkBefore,
    source: b?.pk?.sourceName ?? '',
    pkConfirmed: ref.pk,
    diff: pkBefore === null ? null : ref.pk - pkBefore,
    pkAfter: a.pk?.pk ?? null,
    lon: ref.lon,
    lat: ref.lat,
    accuracy: ref.accuracy,
    direction: ref.direction,
    result: rejected ? 'revertida' : effect.result,
    confidence: a.confidence,
    reason,
    user: who.user || '—',
    deviceId: who.deviceId,
    syncedAt: null,
  };
}

export async function saveRecord(before: PkEngine | null, after: PkEngine, ref: PkReference, kind: CalibKind, reason = ''): Promise<CalibrationRecord> {
  const rec = buildRecord(before, after, ref, kind, reason, { user: userName(), deviceId: deviceId() });
  await pkDb.calibrations.add(rec);
  return rec;
}

/** Calibrações mais recentes primeiro, com o número da versão dentro de cada estrada. */
export async function listCalibrations(): Promise<(CalibrationRecord & { version: number })[]> {
  const all = await pkDb.calibrations.orderBy('at').toArray();
  const n = new Map<string, number>();
  return all
    .map((r) => {
      const version = (n.get(r.road) ?? 0) + 1;
      n.set(r.road, version);
      return { ...r, version };
    })
    .reverse();
}
