/**
 * Pedido do utilizador (2026-12-21): o dono da empreitada valida com a sua conta. Sem a função do passo,
 * a aplicação pede primeiro à base central todas as funções para ele (só o dono o pode fazer) e depois decide.
 */
import './browser-env';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProdDoc, ProdSettings, ServerDoc } from '../src/features/producao/types';
import { FUNCS } from '../src/features/producao/model';

const calls: string[] = [];
const production = {
  setFunctions: vi.fn(async (_p: string, _u: string, funcs: string[]) => {
    calls.push('funcoes');
    return { ...settings, mine: funcs };
  }),
  transition: vi.fn(async (id: string, action: string) => {
    calls.push(action);
    return { status: 'ok', doc: { ...server, id, status: 'em-validacao', step: 1 } };
  }),
};
vi.mock('../src/features/sync/syncStore', () => ({
  centralRemote: { production },
  useSyncStore: { getState: () => ({ user: { id: 'u-dono' }, syncNow: () => Promise.resolve() }) },
}));

const { canDecide, decidesAsOwner } = await import('../src/features/producao/docRepo');
const { decide } = await import('../src/features/producao/actions');
const { measureDb } = await import('../src/features/measure/db');

const settings: ProdSettings = {
  projectId: 'p1',
  workflow: ['encarregado', 'responsavel_obra', 'direcao_producao'],
  cliente: '',
  local: '',
  centroCusto: '',
  me: 'u-dono',
  mine: [],
  people: [
    { userId: 'u-dono', name: 'Dono', role: 'dono', funcs: [] },
    { userId: 'u-chefe', name: 'Chefe', role: 'editor', funcs: ['chefe_equipa'] },
  ],
} as unknown as ProdSettings;
const server = { id: 'd1', projectId: 'r1', kind: 'diario', no: 1, status: 'submetido', version: 1, workflow: settings.workflow, step: 0, events: [], rev: 3, data: { lines: [], photos: [], folhas: [] } } as unknown as ServerDoc;
const doc = (o: Partial<ProdDoc> = {}) => ({ id: 'd1', projectId: 'p1', status: 'submetido', workflow: settings.workflow, step: 0, syncRev: 3, opId: null, events: [], data: { lines: [], photos: [], folhas: [] }, ...o }) as unknown as ProdDoc;

beforeEach(async () => {
  calls.length = 0;
  vi.clearAllMocks();
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  await measureDb.projects.put({ id: 'p1', remoteId: 'r1', name: 'Empreitada', role: 'dono' } as never);
});

describe('dono da empreitada valida', () => {
  it('o dono vê o registo à sua espera, mesmo sem funções; os outros só com a função do passo', () => {
    expect(canDecide(doc(), settings)).toBe(true);
    expect(decidesAsOwner(doc(), settings)).toBe(true);
    const chefe = { ...settings, me: 'u-chefe', mine: ['chefe_equipa'] } as ProdSettings;
    expect(canDecide(doc(), chefe)).toBe(false);
    const enc = { ...chefe, mine: ['encarregado'] } as ProdSettings;
    expect(canDecide(doc(), enc)).toBe(true);
    expect(decidesAsOwner(doc(), enc)).toBe(false);
  });

  it('com a função do passo, o dono decide sem mudar funções', () => {
    expect(decidesAsOwner(doc(), { ...settings, mine: ['encarregado'] } as ProdSettings)).toBe(false);
  });

  it('registos fechados ou em rascunho não ficam à espera de ninguém', () => {
    for (const status of ['rascunho', 'aprovado', 'devolvido', 'rejeitado', 'cancelado'] as const) expect(canDecide(doc({ status, step: null }), settings)).toBe(false);
  });

  it('ao validar como dono: primeiro todas as funções, depois a decisão', async () => {
    await decide(doc(), 'validar', { notes: '' }, settings);
    expect(calls).toEqual(['funcoes', 'validar']);
    expect(production.setFunctions).toHaveBeenCalledWith('r1', 'u-dono', FUNCS);
    expect((await measureDb.prodSettings.get('p1'))?.mine).toEqual(FUNCS);
    expect((await measureDb.prodDocs.get('d1'))?.status).toBe('em-validacao');
  });

  it('quem já tem a função decide direto', async () => {
    await decide(doc(), 'validar', { notes: '' });
    expect(calls).toEqual(['validar']);
  });

  it('com alterações por enviar não muda nada', async () => {
    await expect(decide(doc({ opId: 'x' }), 'validar', {}, settings)).rejects.toThrow(/Sincronize/);
    expect(calls).toEqual([]);
  });
});
