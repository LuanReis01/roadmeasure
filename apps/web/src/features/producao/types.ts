/** Formas guardadas no aparelho e trocadas com a base central (migração 0015). */
import type { Cargo } from '../empresa/cargo';
import type { CatalogItem, DocData, DocEvent, DocKind, DocStatus, ProdFunc, Step } from './model';

/** Registo como a base central o devolve (rm.prod_json). */
export interface ServerDoc {
  id: string;
  projectId: string;
  kind: DocKind;
  no: number;
  status: DocStatus;
  version: number;
  workflow: Step[] | null;
  step: number | null;
  rev: number;
  /** operação que criou esta revisão */
  op: string | null;
  data: DocData;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdById: string;
  createdBy: string;
  updatedBy: string;
  events: DocEvent[];
}

export interface ProdDoc {
  id: string;
  /** id LOCAL do projeto (empreitada) */
  projectId: string;
  kind: DocKind;
  /** número dado pela base central; null enquanto só existir neste aparelho */
  no: number | null;
  /** estado OFICIAL (o da base central); sem rede é sempre o último conhecido */
  status: DocStatus;
  version: number;
  workflow: Step[] | null;
  step: number | null;
  data: DocData;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdById: string | null;
  createdBy: string;
  updatedBy: string;
  events: DocEvent[];
  /** revisão da base central em que esta cópia se baseia */
  syncRev: number | null;
  /** alterações por enviar (null = nada por enviar) */
  opId: string | null;
  /** operações já enviadas sem resposta: se o servidor as tiver, não é um conflito */
  sent: string[];
  /** motivo da correção, quando se altera um registo já submetido */
  reason: string;
  /** pedido de submissão feito neste aparelho, à espera de chegar à base central */
  pendingSubmit: { at: string; notes: string } | null;
  conflict: ServerDoc | null;
  syncError: string | null;
}

export interface ProdLogRow {
  id: string;
  docId: string;
  at: string;
  user: string;
  changes: string[];
  /** versão local posta de lado numa resolução de conflito (nunca se perde) */
  discarded?: DocData;
}

export interface Person {
  userId: string;
  name: string;
  role: 'dono' | 'editor' | 'leitor';
  /** migração 0023 (null = cargos por usar) */
  cargo?: Cargo | null;
  funcs: ProdFunc[];
}
export interface ServerSettings {
  workflow: Step[];
  cliente: string;
  local: string;
  centroCusto: string;
  me: string;
  mine: ProdFunc[];
  /** gere as pessoas e as definições (migração 0023) */
  manage?: boolean;
  people: Person[];
}
export type ProdSettings = ServerSettings & { projectId: string };

export interface ServerImage {
  hash: string;
  mime: 'image/svg+xml' | 'image/png';
  /** base64 */
  data: string;
  png: string;
  width: number;
  height: number;
  origin: 'oficial' | 'empresa';
  source: string;
}
export interface PaintImage extends Omit<ServerImage, 'data' | 'png'> {
  data: Uint8Array;
  png: Uint8Array;
}

export interface ServerHistory {
  revisions: { rev: number; version: number; at: string; user: string; reason: string; data: DocData }[];
  approvals: { version: number; at: string; user: string; snapshot: ServerDoc & { linked: ServerDoc[] } }[];
}
export type { CatalogItem };
