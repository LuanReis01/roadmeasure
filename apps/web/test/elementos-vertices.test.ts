/**
 * E9 — edição dos vértices de um elemento linear (sem redesenhar a linha).
 */
import './browser-env';
import { describe, expect, it } from 'vitest';
import type { LonLat } from '@roadmeasure/geo';
import { deleteVertex, insertVertex, midpoints, moveVertex, sameLine } from '../src/features/elements/vertexEdit';
import { useElementStore } from '../src/features/elements/elementStore';
import { createElement, elementHistory } from '../src/features/elements/elementRepo';
import { activeProjectId } from '../src/features/measure/projects';
import { measureDb } from '../src/features/measure/db';

const L: LonLat[] = [
  [-8.4, 40.2],
  [-8.39, 40.2],
  [-8.38, 40.21],
];

describe('vértices — funções puras', () => {
  it('mover, inserir no troço, apagar (mínimo 2) sem alterar a lista original', () => {
    const copy = L.map((p) => [...p] as LonLat);
    expect(moveVertex(L, 1, [0, 0])[1]).toEqual([0, 0]);
    expect(moveVertex(L, 9, [0, 0])).toBe(L);
    expect(insertVertex(L, 0, [1, 1])).toEqual([L[0], [1, 1], L[1], L[2]]);
    expect(insertVertex(L, 2, [1, 1])).toBe(L); // depois do último não há troço
    expect(deleteVertex(L, 1)).toEqual([L[0], L[2]]);
    expect(deleteVertex([L[0], L[1]], 0)).toHaveLength(2); // uma linha fica com 2 pontos
    expect(L).toEqual(copy);
  });

  it('pontos médios de cada troço e comparação de linhas', () => {
    const m = midpoints(L);
    expect(m.map((x) => x.i)).toEqual([0, 1]);
    expect(m[0].at[0]).toBeCloseTo(-8.395, 9);
    expect(m[0].at[1]).toBeCloseTo(40.2, 9);
    expect(m[1].at[0]).toBeCloseTo(-8.385, 9);
    expect(m[1].at[1]).toBeCloseTo(40.205, 9);
    expect(sameLine(L, L.slice())).toBe(true);
    expect(sameLine(L, moveVertex(L, 0, [0, 0]))).toBe(false);
  });
});

describe('vértices — no inventário', () => {
  it('editar, desfazer e guardar: uma só revisão, com histórico e posição "mapa"', async () => {
    const e = await createElement(activeProjectId(), { category: 'Marcas rodoviárias', type: 'Linha contínua', geomKind: 'linha', coords: L, state: 'bom', notes: '', origin: 'gps', accuracy: 4 });
    const st = useElementStore.getState;
    await st().load();
    st().startEditVertices(e.id);
    expect(st().pick?.edit?.original).toEqual(L);
    // arrastar: 3 movimentos, só o 1.º guarda o estado anterior
    st().vertexMove(1, [-8.391, 40.201], true);
    st().vertexMove(1, [-8.392, 40.202], false);
    st().vertexMove(1, [-8.393, 40.203], false);
    expect(st().pick!.edit!.undo).toHaveLength(1);
    st().vertexInsert(0, [-8.395, 40.2]);
    expect(st().pick!.coords).toHaveLength(4);
    st().undoPickPoint();
    expect(st().pick!.coords).toHaveLength(3);
    expect(st().pick!.coords[1]).toEqual([-8.393, 40.203]);
    // tocar fora dos pontos não acrescenta nada na edição
    await st().addPickPoint([0, 0]);
    expect(st().pick!.coords).toHaveLength(3);
    // apagar: só com um ponto selecionado; nunca abaixo de 2
    st().vertexSelect(2);
    st().vertexDelete();
    expect(st().pick!.coords).toHaveLength(2);
    st().vertexSelect(0);
    st().vertexDelete();
    expect(st().pick!.coords).toHaveLength(2);
    expect(st().error).toMatch(/pelo menos 2/);
    await st().finishPick();
    const after = await measureDb.elements.get(e.id);
    expect(after!.coords).toEqual([L[0], [-8.393, 40.203]]);
    expect(after!.rev).toBe(e.rev + 1);
    expect(after!.origin).toBe('mapa');
    expect(after!.accuracy).toBeNull();
    const h = await elementHistory(e.id);
    expect(h.some((x) => x.reason === 'Vértices da linha alterados no mapa' && 'coords' in x.changes)).toBe(true);
  });

  it('guardar sem alterações não cria revisão; cancelar não altera nada', async () => {
    const e = await createElement(activeProjectId(), { category: 'Marcas rodoviárias', type: 'Linha contínua', geomKind: 'linha', coords: L, state: 'bom', notes: '', origin: 'mapa' });
    const st = useElementStore.getState;
    await st().load();
    st().startEditVertices(e.id);
    st().vertexMove(0, [-8.41, 40.2], true);
    st().undoPickPoint();
    await st().finishPick();
    expect(st().notice).toBe('Sem alterações à linha.');
    st().startEditVertices(e.id);
    st().vertexMove(0, [-8.41, 40.2], true);
    st().cancelPick();
    const after = await measureDb.elements.get(e.id);
    expect(after!.rev).toBe(e.rev);
    expect(after!.coords).toEqual(L);
  });

  it('só para linhas: elementos pontuais não entram na edição de vértices', async () => {
    const p = await createElement(activeProjectId(), { category: 'Sinalização vertical', type: 'Sinal', geomKind: 'ponto', coords: [L[0]], state: 'bom', notes: '', origin: 'mapa' });
    const st = useElementStore.getState;
    await st().load();
    st().startEditVertices(p.id);
    expect(st().pick).toBeNull();
  });
});
