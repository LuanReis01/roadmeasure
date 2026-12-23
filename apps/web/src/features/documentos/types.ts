/** Documentos do projeto: no aparelho e na base central (migração 0022). */
import type { LpuData } from './lpuModel';

/** Tipos de documento já configurados. O primeiro é a lista de preços unitários. */
export type DocumentKind = 'lpu';

/** Documento como a base central o devolve (rm.project_doc_json). */
export interface ServerProjDoc {
  projectId: string;
  key: string;
  kind: DocumentKind;
  rev: number;
  /** operação que criou esta revisão */
  op: string;
  data: LpuData;
  deletedAt: string | null;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  /** false = cópia sem preços (migração 0023) */
  prices?: false;
}

export interface ProjDoc {
  /** `projeto local|chave`: há uma só LPU por projeto */
  id: string;
  projectId: string;
  key: string;
  kind: DocumentKind;
  data: LpuData;
  deletedAt: string | null;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  /** revisão da base central em que esta cópia se baseia */
  syncRev: number | null;
  /** alterações por enviar (null = nada por enviar) */
  opId: string | null;
  /** operações enviadas sem resposta: se o servidor as tiver, não é um conflito */
  sent: string[];
  conflict: ServerProjDoc | null;
  syncError: string | null;
  /** false = cópia sem preços: só para consultar */
  prices?: false;
}

/** Ficheiro original, tal como foi escolhido. */
export interface ProjFile {
  /** `projeto local|hash` */
  id: string;
  projectId: string;
  hash: string;
  name: string;
  mime: string;
  size: number;
  bytes: Uint8Array;
  uploaded: boolean;
}

export interface ProjDocLog {
  id: string;
  docId: string;
  at: string;
  user: string;
  text: string;
  /** versão posta de lado (lista substituída ou conflito resolvido): nunca se perde */
  discarded?: LpuData;
}

export interface ServerFile {
  hash: string;
  name: string;
  mime: string;
  size: number;
  /** base64 */
  data: string;
}

export interface DocumentsApi {
  /**
   * `have`: revisão que já se tem de cada documento ("projeto|chave" → revisão; negativa numa cópia sem
   * preços). `projects`: onde vê os preços; `readers`: onde só vê quantidades (ausente sem a migração 0023).
   */
  pull(have: Record<string, number>): Promise<{ projects: string[]; readers?: string[]; docs: ServerProjDoc[] }>;
  save(d: { projectId: string; key: string; kind: DocumentKind; data: LpuData; deletedAt: string | null }, base: number | null, op: string): Promise<{ status: 'aplicada' | 'conflito'; doc: ServerProjDoc }>;
  filePut(project: string, f: ServerFile): Promise<unknown>;
  fileGet(project: string, hash: string): Promise<ServerFile | null>;
}
