/**
 * Guias, LBC e LBT são categorias independentes ao escolher a linha (pedido do utilizador, 2026-12-21).
 * As guias são sempre contínuas e não são LBC; os fatores, as unidades e as contas não mudam.
 */
import { describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { lineTypes } from '../src/features/producao/lineTypes';
import { familyOf, lineArea, lineFor, newLine, positionFor, type CatalogItem } from '../src/features/producao/model';

const seed = CATALOG_SEED;
const byId = (id: string) => seed.find((c) => c.id === id)!;
const lines = seed.filter((c) => c.active && c.unit === 'ml');
const of = (f: string) => seed.filter((c) => familyOf(c) === f);

describe('categorias das linhas', () => {
  it('Guias: categoria própria, sempre contínuas, de 0,10 a 0,25 m', () => {
    const g = of('guias');
    expect(g.map((c) => c.width)).toEqual([0.1, 0.12, 0.15, 0.2, 0.25]);
    expect(g.every((c) => /^Guia contínua/.test(c.name) && !c.ratio)).toBe(true);
  });

  it('LBC e LBT à parte; nenhuma guia é LBC', () => {
    expect(of('lbc').map((c) => c.width)).toEqual([0.1, 0.12, 0.15, 0.2, 0.25, 0.3]);
    expect(of('lbc').every((c) => /^Linha branca contínua/.test(c.name))).toBe(true);
    // todas as tracejadas, incluindo as da tabela "LBT/LBTA"
    expect(of('lbt')).toHaveLength(seed.filter((c) => /^Linha branca tracejada/.test(c.name)).length);
    expect(of('lbt').some((c) => c.group === 'LBT/LBTA')).toBe(true);
    expect(of('lbt').every((c) => c.width !== null && c.ratio)).toBe(true);
    expect(seed.filter((c) => /^guia/i.test(c.name)).every((c) => familyOf(c) !== 'lbc')).toBe(true);
    expect(familyOf(byId('guia-dent-010'))).toBeNull();
  });

  it('ao escolher: Guias, LBC e LBT primeiro e por esta ordem; as outras linhas continuam todas lá', () => {
    const { main, other } = lineTypes(lines);
    expect(main.map((t) => t.label)).toEqual(['Guias', 'LBC', 'LBT']);
    expect(other.map((t) => t.label)).toEqual(['Guia dentada', 'LBM', 'LBTd', 'LBTa', 'BUS', 'Linhas de guia (M18 — 0,10 a 0,15 m)']);
    // a LBTA deixa de repetir parte da LBT num botão à parte
    expect(other.map((t) => t.label)).not.toContain('LBTA');
    expect([...main, ...other].flatMap((t) => t.items)).toHaveLength(lines.length);
  });

  it('tipo das guias: só Guias e Guia dentada; tipo do eixo: tudo menos guias', () => {
    const guias = lineTypes(lines.filter((c) => positionFor(c) === 'guias'));
    expect(guias.main.map((t) => t.label)).toEqual(['Guias']);
    expect(guias.other.map((t) => t.label)).toEqual(['Guia dentada']);
    const eixo = lineTypes(lines.filter((c) => positionFor(c) === 'eixo'));
    expect(eixo.main.map((t) => t.label)).toEqual(['LBC', 'LBT']);
    expect(eixo.other.map((t) => t.label)).not.toContain('Guia dentada');
    expect(positionFor(byId('man-passadeiras'))).toBeUndefined();
  });

  it('fatores, unidades e contas iguais aos de antes', () => {
    const at = (id: string, qty: number) => {
      const c = byId(id);
      return newLine(c, { qty, by: 'Ana', position: positionFor(c) });
    };
    const g = at('guia-cont-012', 500);
    expect(g).toMatchObject({ unit: 'ml', factor: 0.12, position: 'guias', qty: 1000 });
    expect(lineArea(g)).toBeCloseTo(120);
    const c = at('lbc-012', 500);
    expect(c).toMatchObject({ unit: 'ml', factor: 0.12, position: 'eixo', qty: 500 });
    expect(lineArea(c)).toBeCloseTo(60);
    const t = at('lbt-010-2-5', 700);
    expect(t).toMatchObject({ unit: 'ml', factor: 0.029, position: 'eixo', qty: 700 });
    expect(lineArea(t)).toBeCloseTo(20.3);
  });

  it('último tipo lembrado: uma LBC escolhida antes para as guias passa para a guia da mesma espessura', () => {
    expect(lineFor(seed, 'lbc-012', 'guias')?.id).toBe('guia-cont-012');
    expect(lineFor(seed, 'lbc-030', 'guias')).toBeUndefined();
    expect(lineFor(seed, 'lbt-010-2-5', 'guias')).toBeUndefined();
    expect(lineFor(seed, 'guia-cont-012', 'eixo')).toBeUndefined();
    expect(lineFor(seed, 'lbt-010-2-5', 'eixo')?.id).toBe('lbt-010-2-5');
    expect(lineFor(seed, 'guia-dent-015', 'guias')?.id).toBe('guia-dent-015');
    expect(lineFor(seed, 'nao-existe', 'eixo')).toBeUndefined();
  });

  it('linhas que chegam da base central (migração 0019) ficam no sítio certo', () => {
    const x = (id: string, type: 'spray' | 'manual', group: string, name: string): CatalogItem => ({ ...byId('lbc-010'), id, type, group, name });
    expect(familyOf(x('lbt-050-50-50cm', 'spray', 'LBT', 'Linha branca tracejada 0,50 m — 50/50 cm'))).toBe('lbt');
    expect(familyOf(x('lbm-010-2-5', 'spray', 'LBM', 'Linha branca mista 0,10 m — contínua + 2/5'))).toBeNull();
    const m19 = x('man-guia-010', 'manual', 'Reg. Diário', 'Linhas de guia (M19) 0,10 m — contínua');
    expect([familyOf(m19), positionFor(m19)]).toEqual([null, 'eixo']);
  });
});
