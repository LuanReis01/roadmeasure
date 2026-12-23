/**
 * Medições guardadas localmente (IndexedDB, base "roadmeasure-measure").
 *
 * v1: só a tabela `measurements`.
 * v2 (modelo local uniforme, preparação da sincronização):
 *   - cada medição passa a ter projeto, revisão (`rev`), dispositivo, autor, versão do cálculo e
 *     eliminação lógica (`deletedAt` — nada é apagado fisicamente);
 *   - `history`: histórico de alterações; `outbox`: fila de envio para o servidor (Etapa 6);
 *   - `projects`: projeto local por omissão; `backups`: cópia JSON feita antes da migração;
 *   - `tracks` / `trackPoints`: percursos GPS (todas as posições recebidas, aceites ou rejeitadas).
 * v4 (E5): origem 'estrada'. As medições antigas calculadas pela estrada (ver
 *   `isLegacyRoadMeasurement`) passam a essa origem; cópia prévia das que mudam e registo no histórico.
 *   Não são reenviadas: a base central aplica a mesma regra (migração 0006).
 * v3 (E4): `trackEdits` — histórico das decisões manuais e dos recálculos sobre os pontos de um
 *   percurso (antes/depois). Só acrescenta uma tabela: nenhum dado existente é alterado.
 * O `id` é um UUID para evitar conflitos entre dispositivos.
 */
import { scoped } from '../../store/account';
import Dexie, { type EntityTable } from 'dexie';
import { roleFactor, roleOf, type LineRole } from './lineRole';
import type { CatalogItem } from '../producao/model';
import type { RoadPlan } from '../producao/roadPlan';
import type { PaintImage, ProdDoc, ProdLogRow, ProdSettings } from '../producao/types';
import type { ProjDoc, ProjDocLog, ProjFile } from '../documentos/types';
import { CALC_VERSION, measure, type LonLat, type MeasureKind, type MeasureResult, type PkQuality, type TrackFilterOptions, type TrackMode, type TrackPoint } from '@roadmeasure/geo';

/**
 * Origem da geometria de uma medição (E5):
 *  - desenho: desenhada no mapa;
 *  - gps: pontos ou percurso recolhidos por GPS;
 *  - pk: entre dois PK, ao longo do eixo;
 *  - estrada: calculada pelo seguimento da estrada (2 pontos ligados pelo eixo da RRN).
 */
export type MeasureOrigin = 'desenho' | 'gps' | 'pk' | 'estrada';

/** Metadados do cálculo de uma medição pela estrada (origem 'estrada'). */
/** Só a posição (eixo, guias), numa medida sem outros metadados. Ver lineRole.ts. */
export interface RoleMeta {
  posicao?: LineRole;
  /** Eixo pintado (m), quando não é o comprimento todo (percursos com troços sem eixo). */
  eixoM?: number;
}

export interface RouteMeta extends RoleMeta {
  /** Método de cálculo (por agora só o caminho geométrico mais curto na RRN). */
  metodo: 'rrn-caminho-mais-curto';
  /** Rede usada (ficheiro e entidade de origem). */
  rede?: string;
  /** Designações das estradas percorridas, por ordem. */
  estradas?: string[];
  /** Pontos indicados pelo utilizador (antes do encaixe no eixo). */
  inicio?: LonLat;
  fim?: LonLat;
  /** Afastamento dos pontos indicados ao eixo (m). */
  encaixeInicio?: number;
  encaixeFim?: number;
  /** Hora do cálculo. */
  calculadoEm?: string;
  /** Medição antiga convertida pela migração (os metadados detalhados estão só na nota). */
  legado?: boolean;
  origemAnterior?: 'desenho' | 'gps';
}

/**
 * Medição sobre a ortofoto (rotunda / meia rotunda): estimativa por imagem aérea. Guardada na mesma
 * coluna jsonb `route` (metadados do cálculo). O comprimento é sempre recalculado a partir dos
 * pontos; os valores aqui são o registo do momento do cálculo.
 */
export interface OrthoMeta extends RoleMeta {
  metodo: 'ortofoto-circulo';
  /** Estimativa por imagem aérea, sem precisão topográfica. */
  estimativa: true;
  imagem: { id: string; nome: string; ano: number; resolucaoM: number };
  /** Zoom do mapa e metros por píxel do ecrã ao concluir. */
  zoom: number;
  metrosPorPixel: number;
  /** Incerteza de cada ponto (m) e do comprimento (m). */
  incertezaPontoM: number;
  comprimentoM: number;
  incertezaM: number;
  /** Rotunda: ângulo coberto pelos pontos; meia rotunda: ângulo do arco (graus). */
  anguloGraus: number;
  /** Afastamento médio quadrático dos pontos ao círculo ajustado (m). */
  afastamentoM: number;
  calculadoEm: string;
}

export const isOrthoMeta = (r: Measurement['route']): r is OrthoMeta => !!r && (r as OrthoMeta).metodo === 'ortofoto-circulo';
export const isRouteMeta = (r: Measurement['route']): r is RouteMeta => !!r && !isOrthoMeta(r) && 'metodo' in r;

/** Início da nota gerada pelo cálculo pela estrada (identifica as medições antigas — E5). */
export const ROAD_NOTE_PREFIX = 'Medição por 2 pontos ao longo do eixo da Rede Rodoviária Nacional';

/**
 * Medição antiga calculada pela estrada mas guardada como desenho/GPS (antes da E5). A mesma regra
 * é aplicada no servidor (db/migrations/0006): linha com a nota gerada automaticamente e sem
 * alteração posterior da geometria no histórico.
 */
export function isLegacyRoadMeasurement(m: Pick<Measurement, 'kind' | 'origin' | 'notes'>, history: Pick<MeasureHistoryEntry, 'changes'>[]): boolean {
  return m.kind === 'linha' && (m.origin === 'desenho' || m.origin === 'gps') && (m.notes ?? '').startsWith(ROAD_NOTE_PREFIX) && !history.some((h) => 'coords' in (h.changes ?? {}));
}

export const LOCAL_PROJECT_ID = 'local';

export interface Measurement {
  id: string;
  name: string;
  kind: MeasureKind;
  coords: LonLat[];
  origin: MeasureOrigin;
  /** Largura da marca (m) — numa linha dá a área pintada (comprimento × largura). */
  width: number | null;
  /** Nº de elementos iguais (ex.: 2 linhas paralelas). */
  multiplier: number;
  notes: string;
  /** Medição entre PK: estrada, PK inicial/final e classificação da fonte. */
  road: string | null;
  pkStart: number | null;
  pkEnd: number | null;
  pkQuality: PkQuality | null;
  pkSource: string | null;
  /** Pior precisão (m) dos pontos recolhidos por GPS. */
  gpsAccuracy: number | null;
  createdAt: string;
  updatedAt: string;
  // —— v2 ——
  projectId: string;
  /** Revisão: aumenta a cada alteração (deteção de conflitos na sincronização). */
  rev: number;
  deviceId: string;
  createdBy: string;
  updatedBy: string;
  /** Eliminação lógica (a medição fica guardada e pode ser reposta). */
  deletedAt: string | null;
  /** Versão do método de cálculo usado. */
  calcVersion: number;
  /** Percurso: segmentos não contabilizados (pausas/lacunas), ver `measure()`. */
  breaks: number[] | null;
  /** Percurso: percurso GPS de origem. */
  trackId: string | null;
  /** Última revisão confirmada pelo servidor (null/ausente = nunca enviada). Ver features/sync. */
  syncRev?: number | null;
  /** E5: metadados do cálculo pela estrada (só na origem 'estrada'); rotundas: metadados da ortofoto. */
  route?: RouteMeta | OrthoMeta | RoleMeta | null;
}

/** Campos acrescentados na v2 (valores atribuídos às medições da v1 na migração). */
export type V2Fields = Pick<Measurement, 'projectId' | 'rev' | 'deviceId' | 'createdBy' | 'updatedBy' | 'deletedAt' | 'calcVersion' | 'breaks' | 'trackId'>;

export type HistoryAction = 'criada' | 'editada' | 'apagada' | 'reposta' | 'migrada' | 'restaurada' | 'recebida' | 'conflito';

export interface MeasureHistoryEntry {
  id: string;
  measurementId: string;
  at: string;
  user: string;
  deviceId: string;
  action: HistoryAction;
  /** Revisão resultante. */
  rev: number;
  changes: Record<string, { from: unknown; to: unknown }>;
  reason?: string;
}

export interface OutboxOp {
  seq?: number;
  /** Identificador da operação (idempotência no servidor). */
  opId: string;
  entity: 'measurement' | 'track' | 'element';
  entityId: string;
  op: 'upsert';
  rev: number;
  at: string;
  /** O servidor tem uma versão mais recente: fica à espera de decisão do utilizador (nada é sobreposto). */
  conflict?: { serverRev: number; server: Record<string, unknown>; at: string } | null;
  /** Recusada pelo servidor (permissão/validação): fica na fila com o motivo. */
  error?: { code: string; message: string; at: string } | null;
}

/** Estado de um levantamento (E8). */
export type SurveyState = 'planeado' | 'em-curso' | 'concluido' | 'arquivado';

/**
 * Dados do levantamento (E8; o projeto é o levantamento — decisão D6). Todos opcionais: um projeto
 * antigo fica com `{}`. Datas no formato AAAA-MM-DD.
 */
export interface SurveyMeta {
  tipo?: string;
  estrada?: string;
  zona?: string;
  inicio?: string;
  fim?: string;
  responsavel?: string;
  equipa?: string[];
  estado?: SurveyState;
}

export interface LocalProject {
  id: string;
  name: string;
  createdAt: string;
  /** E8: descrição e dados do levantamento. */
  description?: string;
  survey?: SurveyMeta | null;
  /** Projeto correspondente na base central (uuid) e a sua revisão. */
  remoteId?: string | null;
  remoteRev?: number | null;
  role?: 'dono' | 'editor' | 'leitor' | null;
  /** Migração 0023: criado por esta conta; gere as pessoas; vê os preços (ausentes numa base sem ela). */
  own?: boolean;
  manage?: boolean;
  prices?: boolean;
  /** Deixou de ser membro (removido pelo dono): os dados locais ficam, mas nada é enviado. */
  revoked?: boolean;
  /**
   * Eliminado (eliminação lógica): deixa de aparecer na lista, mas as medições e os percursos
   * ficam guardados e o projeto pode ser reposto. Nada é apagado fisicamente.
   */
  deletedAt?: string | null;
  /** Criação na base central já pedida, por confirmar (repete-se com o mesmo id e a mesma operação). */
  creating?: { id: string; op: string } | null;
  /** Aberto alguma vez neste aparelho (ver sync/fileOrder.ts). */
  openedAt?: string;
  /** Projeto recebido há pouco: falta receber tudo o que já lá estava. */
  pullPending?: boolean;
  /** Reposto de uma cópia antiga, que não trazia os projetos: o nome verdadeiro é o da base central, se lá estiver. */
  nameUnknown?: boolean;
}

export interface BackupRow {
  id: string;
  at: string;
  reason: string;
  fromVersion: number;
  /** Conteúdo JSON (texto) das tabelas copiadas. */
  json: string;
}

export type TrackStatus = 'gravando' | 'pausado' | 'terminado' | 'descartado';

export interface TrackRow {
  /** Eixo + guias: tipo das guias e mudanças do eixo pelo caminho (só neste aparelho; o resultado são medições). */
  road?: RoadPlan;
  id: string;
  name: string;
  mode: TrackMode;
  status: TrackStatus;
  opts: TrackFilterOptions;
  /** Contabilizar as lacunas de sinal como linha reta. */
  includeGaps: boolean;
  /** Parte atual (aumenta em cada pausa). */
  part: number;
  startedAt: string;
  endedAt: string | null;
  updatedAt: string;
  /** Medição criada ao terminar (null até lá). */
  measurementId: string | null;
  projectId: string;
  deviceId: string;
  createdBy: string;
  rev: number;
  /** Última revisão do resumo confirmada pelo servidor. */
  syncRev?: number | null;
  /** Ficheiro das posições na base central e a revisão local que contém (ver track/rawFile.ts). */
  rawPath?: string | null;
  rawUploadedRev?: number | null;
  /** Percurso recebido de um colega: ficheiro de posições ainda por descarregar. */
  rawPending?: string | null;
}

export interface TrackPointRow extends TrackPoint {
  id?: number;
  trackId: string;
}

/** Ação sobre os pontos de um percurso (E4). */
export type TrackEditAction = 'excluido' | 'incluido' | 'seguir-filtro' | 'movido' | 'reposto' | 'acrescentado' | 'refiltrado' | 'lacunas';

/** Estado de um ponto antes/depois de uma edição. */
export type TrackPointState = Pick<TrackPoint, 'lon' | 'lat' | 'status' | 'reason' | 'excluded' | 'manual' | 'orig'>;

export interface TrackEditRow {
  /** UUID (cópias de segurança e sincronização sem duplicados). */
  id: string;
  trackId: string;
  /** Ponto editado (null: ação sobre o percurso inteiro — recálculo, lacunas). */
  seq: number | null;
  at: string;
  user: string;
  deviceId: string;
  action: TrackEditAction;
  before: TrackPointState | null;
  after: TrackPointState | null;
  /** Recálculo: decisões do filtro que mudaram. */
  changed?: { seq: number; from: string; to: string }[];
  note?: string;
}

// —— fotografias georreferenciadas (E7) ——

/** Origem da posição de uma fotografia. `manual` = indicada depois no mapa ("localização posterior"). */
export type PhotoPositionSource = 'gps' | 'exif' | 'manual';

export interface PhotoPosition {
  lon: number;
  lat: number;
  /** Precisão declarada (m): do GPS do aparelho ou do EXIF; null se desconhecida (nunca inventada). */
  accuracy: number | null;
  source: PhotoPositionSource;
  /** Hora da posição (GPS/EXIF) ou da indicação no mapa. */
  at: string;
}

/** Estrada e PK estimados no local da fotografia (motor próprio de PK — NÃO são valores oficiais). */
export interface PhotoPlace {
  road: string;
  pk: number | null;
  /** Sentido da marcha em relação à quilometragem (só com rumo GPS); null se desconhecido. */
  sentido: 'crescente' | 'decrescente' | null;
  quality: string | null;
}

export interface PhotoRow {
  id: string;
  projectId: string;
  /** Hora da fotografia: EXIF (hora local do aparelho, sem fuso) ou a da captura nesta aplicação. */
  takenAt: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  deviceId: string;
  source: 'camara' | 'importada';
  fileName: string;
  mime: string;
  size: number;
  /** SHA-256 do original (para verificar que nunca foi alterado). */
  sha256: string;
  width: number | null;
  height: number | null;
  position: PhotoPosition | null;
  place: PhotoPlace | null;
  measurementId: string | null;
  /** E9: elemento do inventário fotografado (ausente nas fotografias anteriores à E9). */
  elementId?: string | null;
  refId: string | null;
  trackId: string | null;
  note: string;
  deletedAt: string | null;
  /** Cópia reduzida enviada para a base central (D3): quando, para onde, e a última falha. */
  uploadedAt?: string | null;
  uploadedFor?: string | null;
  remotePath?: string | null;
  uploadError?: string | null;
  /** E7: recebida de um colega (só a cópia reduzida; o original está no aparelho de quem a tirou). */
  received?: boolean;
  /** Data do ficheiro de dados na base central quando foi recebida (para receber só alterações). */
  remoteUpdatedAt?: string | null;
}

/** Bytes da fotografia: o original (intacto) e a cópia reduzida (para a nuvem e as miniaturas). */
export interface PhotoFileRow {
  id: string;
  photoId: string;
  kind: 'original' | 'reduzida';
  mime: string;
  bytes: Uint8Array;
  width: number | null;
  height: number | null;
}


// —— inventário de elementos (E9) ——

export type ElementState = 'bom' | 'razoavel' | 'mau' | 'em-falta' | 'a-verificar';
export type ElementSentido = 'crescente' | 'decrescente' | 'ambos';

/** Elemento do inventário (sinal, marca, equipamento…): ponto ou linha, num levantamento. */
export interface ElementRow {
  id: string;
  /** Levantamento a que pertence (permissões e sincronização). */
  projectId: string;
  category: string;
  type: string;
  geomKind: 'ponto' | 'linha';
  coords: LonLat[];
  road: string;
  sentido: ElementSentido | null;
  /** PK (m) no ponto ou no início da linha; `pkEnd` no fim da linha. */
  pk: number | null;
  pkEnd: number | null;
  /** Proveniência do PK: calculado pelo motor próprio (estimado) ou indicado pelo técnico. */
  pkSource: 'calculado' | 'manual' | null;
  pkQuality: string | null;
  state: ElementState;
  notes: string;
  /** Precisão declarada do GPS (m) quando a posição veio do GPS; null se indicada no mapa. */
  accuracy: number | null;
  origin: 'gps' | 'mapa';
  /** Outros levantamentos onde o elemento também aparece (ligação, sem duplicar). */
  surveys: string[];
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
  deviceId: string;
  rev: number;
  syncRev?: number | null;
  /** Arquivado (nunca apagado): sai das listas e do mapa, mas pode ser reposto. */
  archivedAt: string | null;
}

export type ElementAction = 'criado' | 'editado' | 'arquivado' | 'reposto' | 'recebido' | 'conflito';

export interface ElementHistoryRow {
  id: string;
  elementId: string;
  at: string;
  user: string;
  deviceId: string;
  action: ElementAction;
  rev: number;
  changes: Record<string, { from: unknown; to: unknown }>;
  reason: string;
}
export class MeasureDb extends Dexie {
  photos!: EntityTable<PhotoRow, 'id'>;
  photoFiles!: EntityTable<PhotoFileRow, 'id'>;
  prodDocs!: EntityTable<ProdDoc, 'id'>;
  prodLog!: EntityTable<ProdLogRow, 'id'>;
  prodSettings!: EntityTable<ProdSettings, 'projectId'>;
  paintCatalog!: EntityTable<CatalogItem, 'id'>;
  paintImages!: EntityTable<PaintImage, 'hash'>;
  projDocs!: EntityTable<ProjDoc, 'id'>;
  projFiles!: EntityTable<ProjFile, 'id'>;
  projDocLog!: EntityTable<ProjDocLog, 'id'>;
  elements!: EntityTable<ElementRow, 'id'>;
  elementHistory!: EntityTable<ElementHistoryRow, 'id'>;
  measurements!: EntityTable<Measurement, 'id'>;
  history!: EntityTable<MeasureHistoryEntry, 'id'>;
  outbox!: EntityTable<OutboxOp, 'seq'>;
  projects!: EntityTable<LocalProject, 'id'>;
  backups!: EntityTable<BackupRow, 'id'>;
  tracks!: EntityTable<TrackRow, 'id'>;
  trackPoints!: EntityTable<TrackPointRow, 'id'>;
  trackEdits!: EntityTable<TrackEditRow, 'id'>;
  constructor(name = 'roadmeasure-measure') {
    super(name);
    this.version(1).stores({ measurements: 'id, kind, origin, road, updatedAt' });
    this.version(2)
      .stores({
        measurements: 'id, kind, origin, road, updatedAt, projectId, trackId',
        history: 'id, measurementId, at',
        outbox: '++seq, &opId, entityId',
        projects: 'id',
        backups: 'id, at',
        tracks: 'id, status, updatedAt',
        trackPoints: '++id, trackId, [trackId+seq]',
      })
      .upgrade(async (tx) => {
        const now = new Date().toISOString();
        const dev = localStorage.getItem('roadmeasure.deviceId') ?? 'migracao';
        const user = localStorage.getItem('roadmeasure.userName') || '—';
        const old = await tx.table('measurements').toArray();
        // 1) cópia integral antes de alterar
        await tx.table('backups').add({ id: crypto.randomUUID(), at: now, reason: 'Antes da migração v1 → v2', fromVersion: 1, json: JSON.stringify({ measurements: old }) } satisfies BackupRow);
        await tx.table('projects').put({ id: LOCAL_PROJECT_ID, name: 'Projeto local', createdAt: now } satisfies LocalProject);
        // 2) acrescentar os campos novos (os existentes ficam intactos)
        for (const m of old as Measurement[]) {
          const v2: V2Fields = { projectId: LOCAL_PROJECT_ID, rev: 1, deviceId: dev, createdBy: user, updatedBy: user, deletedAt: null, calcVersion: CALC_VERSION, breaks: null, trackId: null };
          await tx.table('measurements').put({ ...m, ...v2 });
          await tx.table('history').add({ id: crypto.randomUUID(), measurementId: m.id, at: now, user, deviceId: dev, action: 'migrada', rev: 1, changes: {}, reason: 'Migração automática v1 → v2' });
          await tx.table('outbox').add({ opId: crypto.randomUUID(), entity: 'measurement', entityId: m.id, op: 'upsert', rev: 1, at: now } satisfies OutboxOp);
        }
      });
    // v3 (E4): só uma tabela nova; as existentes ficam exatamente como estão
    this.version(3).stores({ trackEdits: 'id, trackId, [trackId+seq], at' });
    // v4 (E5): origem 'estrada' — só muda a origem (e acrescenta `route`) das medições antigas calculadas pela estrada
    this.version(4)
      .stores({})
      .upgrade(async (tx) => {
        const all = (await tx.table('measurements').toArray()) as Measurement[];
        const hist = (await tx.table('history').toArray()) as MeasureHistoryEntry[];
        const legacy = all.filter((m) => isLegacyRoadMeasurement(m, hist.filter((h) => h.measurementId === m.id)));
        if (!legacy.length) return;
        const now = new Date().toISOString();
        const dev = localStorage.getItem('roadmeasure.deviceId') ?? 'migracao';
        const user = localStorage.getItem('roadmeasure.userName') || '—';
        // 1) cópia integral das medições que vão mudar
        await tx.table('backups').add({ id: crypto.randomUUID(), at: now, reason: 'Antes da migração v3 → v4 (origem «pela estrada»)', fromVersion: 3, json: JSON.stringify({ measurements: legacy }) } satisfies BackupRow);
        // 2) só a origem e os metadados mudam (geometria, quantidades e revisão ficam iguais)
        for (const m of legacy) {
          const route: RouteMeta = { metodo: 'rrn-caminho-mais-curto', legado: true, origemAnterior: m.origin as 'desenho' | 'gps' };
          await tx.table('measurements').update(m.id, { origin: 'estrada', route });
          await tx.table('history').add({
            id: crypto.randomUUID(),
            measurementId: m.id,
            at: now,
            user,
            deviceId: dev,
            action: 'migrada',
            rev: m.rev,
            changes: { origin: { from: m.origin, to: 'estrada' } },
            reason: 'Migração automática v3 → v4: medição calculada pela estrada (antes registada como ' + (m.origin === 'gps' ? 'GPS' : 'desenho') + ')',
          } satisfies MeasureHistoryEntry);
        }
      });
    // v5 (E7): só tabelas novas (fotografias); as existentes ficam exatamente como estão
    this.version(5).stores({ photos: 'id, projectId, takenAt, measurementId, refId, trackId', photoFiles: 'id, photoId' });
    // v6 (E9): inventário de elementos (tabelas novas) e índice das fotografias por elemento
    this.version(6).stores({ elements: 'id, projectId, category, updatedAt', elementHistory: 'id, elementId, at', photos: 'id, projectId, takenAt, measurementId, refId, trackId, elementId' });
    // v7 (Fase 2): produção de sinalização horizontal (só tabelas novas)
    this.version(7).stores({ prodDocs: 'id, projectId, kind, status', prodLog: 'id, docId, at', prodSettings: 'projectId', paintCatalog: 'id, type', paintImages: 'hash' });
    // v8: documentos do projeto (lista de preços unitários e auto de medições; só tabelas novas)
    this.version(8).stores({ projDocs: 'id, projectId', projFiles: 'id, projectId', projDocLog: 'id, docId, at' });
    this.on('populate', (tx) => {
      void tx.table('projects').add({ id: LOCAL_PROJECT_ID, name: 'Projeto local', createdAt: new Date().toISOString() });
    });
  }
}

/** Base com os dados que já existiam neste aparelho antes de haver contas separadas (store/account.ts). */
export const FIRST_BASE = 'roadmeasure-measure';
export const measureDb = new MeasureDb(scoped(FIRST_BASE));

export interface Quantity {
  value: number;
  unit: 'm' | 'm²' | 'un';
  /** Descrição do cálculo (ex.: "125,40 m × 0,15 m × 2"). */
  formula: string;
}

type QInput = Pick<Measurement, 'kind' | 'coords' | 'width' | 'multiplier'> & { breaks?: number[] | null; route?: Measurement['route'] };

// criado uma só vez: com milhares de medições, toLocaleString pesava mais do que a geometria
const NF2 = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Grandezas geométricas + quantidade final (com largura e multiplicador). */
export function quantities(m: QInput): { geo: MeasureResult; main: Quantity; extra: Quantity | null } {
  const geo = measure(m.kind, m.coords, m.breaks ?? []);
  const role = roleOf(m);
  const mult = m.multiplier > 0 ? m.multiplier : 1;
  // guias: lado direito e lado esquerdo da mesma estrada
  const eixoM = role && role !== 'guias' ? m.route?.eixoM : undefined;
  const k = mult * (eixoM === undefined || !(geo.length > 0) ? roleFactor(role) : (role === 'ambos' ? 2 : 0) + Math.min(1, eixoM / geo.length));
  const nf = (v: number) => NF2.format(v);
  const times = `${mult !== 1 ? ` × ${mult}` : ''}${eixoM !== undefined ? ` · ${role === 'ambos' ? '2 guias + ' : ''}${nf(eixoM)} m de eixo` : role === 'guias' ? ' × 2 guias' : role === 'ambos' ? ' × 3 (eixo + 2 guias)' : ''}`;
  if (m.kind === 'linha') {
    const main: Quantity = { value: geo.length * k, unit: 'm', formula: `${nf(geo.length)} m${times}` };
    const extra = m.width && m.width > 0 ? { value: geo.length * m.width * k, unit: 'm²' as const, formula: `${nf(geo.length)} m × ${nf(m.width)} m${times}` } : null;
    return { geo, main, extra };
  }
  if (m.kind === 'distancia') return { geo, main: { value: geo.length * k, unit: 'm', formula: `${nf(geo.length)} m em linha reta${times}` }, extra: null };
  if (m.kind === 'percurso') {
    const ex = geo.excludedLength > 0 ? ` (exclui ${nf(geo.excludedLength)} m de pausas/lacunas)` : '';
    return { geo, main: { value: geo.length * k, unit: 'm', formula: `soma de ${geo.segments.length - (m.breaks?.length ?? 0)} segmentos${ex}${times}` }, extra: null };
  }
  if (m.kind === 'area') return { geo, main: { value: geo.area * k, unit: 'm²', formula: `${nf(geo.area)} m²${times}` }, extra: null };
  if (m.kind === 'rotunda') return { geo, main: { value: geo.length * k, unit: 'm', formula: `perímetro ${nf(geo.length)} m, na ortofoto${times}` }, extra: null };
  if (m.kind === 'meia-rotunda') return { geo, main: { value: geo.length * k, unit: 'm', formula: `arco ${nf(geo.length)} m, na ortofoto${times}` }, extra: null };
  return { geo, main: { value: geo.vertices * k, unit: 'un', formula: `${geo.vertices} pontos${times}` }, extra: null };
}
