/** E9 — símbolos por tipo no mapa (formas genéricas) e traço das linhas. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CATALOG } from '../src/features/elements/catalog';
import { DASH_PATTERN, iconId, parseIconId, shapePath, typeDash, typeShape } from '../src/features/elements/symbols';

describe('símbolos por tipo', () => {
  it('tipos do catálogo têm forma; tipos novos/desconhecidos usam o círculo', () => {
    expect(typeShape('Sinal de perigo')).toBe('triangulo');
    expect(typeShape('Sinal de regulamentação')).toBe('circulo');
    expect(typeShape('Candeeiro')).toBe('estrela');
    expect(typeShape('Tipo acrescentado no aparelho')).toBe('circulo');
    const shapes = new Set(DEFAULT_CATALOG.flatMap((c) => c.types.map(typeShape)));
    expect(shapes.size).toBeGreaterThanOrEqual(8);
  });

  it('traço das linhas pelo tipo; desconhecido = contínua', () => {
    expect(typeDash('Linha contínua')).toBe('continua');
    expect(typeDash('Linha descontínua')).toBe('tracejada');
    expect(typeDash('Linha mista')).toBe('mista');
    expect(typeDash('Baliza / delineador')).toBe('pontilhada');
    expect(typeDash('Outro')).toBe('continua');
    for (const p of Object.values(DASH_PATTERN)) expect(p.every((v) => v > 0)).toBe(true);
  });

  it('nome da imagem: ida e volta; nomes estranhos recusados (nada desenhado por injeção)', () => {
    const id = iconId('triangulo', '#ef4444', '#22c55e', true);
    expect(parseIconId(id)).toEqual({ shape: 'triangulo', fill: '#ef4444', stroke: '#22c55e', selected: true });
    expect(parseIconId('marker-15')).toBeNull();
    expect(parseIconId('el|circulo|red|#fff|0')).toBeNull();
  });

  it('as formas ficam dentro do quadrado do ícone', () => {
    for (const s of ['circulo', 'triangulo', 'quadrado', 'retangulo', 'losango', 'estrela', 'grelha', 'gota', 'hexagono', 'barra', 'seta'] as const) {
      const p = shapePath(s, 44);
      expect(p.length).toBeGreaterThanOrEqual(3);
      for (const [x, y] of p) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(44);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(44);
      }
    }
  });
});
