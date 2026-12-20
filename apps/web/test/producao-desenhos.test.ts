/** Desenhos das marcações que vêm com a aplicação: cobertura, fontes e áreas conferidas com a tabela da empresa. */
import { describe, expect, it } from 'vitest';
import { CATALOG_SEED } from '../src/features/producao/catalogSeed';
import { deviationArrow, deviationArrowB, lineImageKey, markArt, selectionArrow, yieldTriangle } from '../src/features/producao/markArt';
import { needsImage, newLine } from '../src/features/producao/model';

const area = (p: [number, number][]) => Math.abs(p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0)) / 2;
const factor = (id: string) => CATALOG_SEED.find((c) => c.id === id)!.factor!;

describe('desenhos das marcações', () => {
  it('todas as marcações que precisam de imagem têm desenho, com a fonte; as linhas não', () => {
    for (const c of CATALOG_SEED)
      for (const i of c.images) {
        const a = markArt(c.id, i.label);
        expect(!!a, `${c.id} ${i.label}`).toBe(needsImage(c));
        if (!a) continue;
        expect(a.source).toMatch(/RST|InIR/);
        expect(a.source.length).toBeLessThanOrEqual(300);
        expect(a.svg).not.toMatch(/NaN|undefined|<script|href/);
      }
  });

  it('elemento novo, variante por escolher ou nome estranho: sem desenho (não se adivinha)', () => {
    expect(markArt('man-simbolos')).toBeNull();
    expect(markArt('man-passadeiras-env')!.source).toContain('área a contornar');
    expect(markArt('outro')).toBeNull();
    expect(markArt('constructor')).toBeNull();
  });

  it('os pictogramas que o RST não define para o pavimento dizem-no', () => {
    for (const v of ['Grávidas', 'Idosos', 'Crianças de colo', 'Carros elétricos']) expect(markArt('man-simbolos', v)!.source).toContain('não define versão para o pavimento');
  });

  it('a imagem carregada no catálogo tem prioridade', () => {
    const l = newLine(CATALOG_SEED.find((c) => c.id === 'man-bus')!, { qty: 1, by: 'X' });
    expect(l.imageHash).toBeNull(); // o servidor continua a receber o mesmo
    expect(lineImageKey(l)).toBe('art:man-bus');
    expect(lineImageKey({ ...l, imageHash: 'a'.repeat(64) })).toBe('a'.repeat(64));
  });

  it('geometria pelas cotas: áreas próximas das da tabela da empresa (só controlo, o fator não se calcula)', () => {
    const sum = (p: [number, number][][]) => p.reduce((s, q) => s + area(q), 0);
    const near = (v: number, id: string, tol: number) => expect(Math.abs(v / factor(id) - 1), `${id}: ${v}`).toBeLessThan(tol);
    near(sum(selectionArrow(6, 0)), 'man-seta6-simples', 0.04);
    near(sum(selectionArrow(6, 1)), 'man-seta6-dupla', 0.04);
    near(sum(selectionArrow(6, 2)), 'man-seta6-tripla', 0.04);
    near(sum(selectionArrow(7.5, 0)), 'man-seta75-simples', 0.04);
    near(sum(selectionArrow(7.5, 1)), 'man-seta75-dupla', 0.04);
    near(sum(selectionArrow(7.5, 2)), 'man-seta75-tripla', 0.06); // a tabela da empresa tem 3,63; as cotas dão 3,84
    near(area(deviationArrow(3)), 'man-desvio-a-300', 0.005);
    near(area(deviationArrow(3.5)), 'man-desvio-a-350', 0.005);
    near(area(deviationArrowB), 'man-desvio-b-750', 0.09); // lida na quadrícula: cerca de 2,02; a tabela tem 1,87
    for (const [id, x, y, z] of [['man-triangulo-2', 0.5, 2, 1], ['man-triangulo-4', 1, 4, 2], ['man-triangulo-322', 1, 6, 2]] as const) {
      const [o, i] = yieldTriangle(x, y, z);
      near(area(o) - area(i), id, 0.01);
    }
  });
});
