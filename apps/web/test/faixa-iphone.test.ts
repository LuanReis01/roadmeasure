/**
 * Faixa vazia no fundo do ecrã do iPhone (aplicação instalada). O iOS deixa a página mais curta do que o ecrã
 * pela altura da barra de estado (WebKit 313800); a margem da barra inicial só deve contar com o que falta.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bottomMargin, startIphoneGapFix, type Geometry } from '../src/pwa/iphoneGap';

// iPhone 15/16: 393 x 852 pt, barra de estado 59, barra inicial 34 (a da captura do utilizador)
const iphone: Geometry = { standalone: true, iphone: true, screenW: 393, screenH: 852, viewW: 393, viewH: 852 - 59, safeBottom: 34 };

describe('margem da barra inicial no iPhone instalado', () => {
  it('página mais curta pela barra de estado: a barra inicial já fica fora da página, margem 0', () => {
    expect(bottomMargin(iphone)).toBe(0);
    // iPhone 16 Pro do relatório WebKit 313800: ecrã 874, página 812, barra de estado 62
    expect(bottomMargin({ ...iphone, screenW: 402, screenH: 874, viewW: 402, viewH: 812 })).toBe(0);
  });

  it('falta menos do que a barra inicial: fica só a diferença', () => {
    expect(bottomMargin({ ...iphone, viewH: 852 - 20 })).toBe(14);
  });

  it('deitado: conta a altura do ecrã deitado', () => {
    // deitado, o iOS mantém screen.width/height ao alto; página 59 pt mais curta (WebKit 336512)
    expect(bottomMargin({ ...iphone, viewW: 852, viewH: 393 - 59, safeBottom: 21 })).toBe(0);
    expect(bottomMargin({ ...iphone, viewW: 852, viewH: 393, safeBottom: 21 })).toBeNull();
  });

  it('fica tudo como estava quando a página ocupa o ecrã todo, no Safari, no iPad, sem barra inicial ou com o teclado', () => {
    expect(bottomMargin({ ...iphone, viewH: 852 })).toBeNull();
    expect(bottomMargin({ ...iphone, viewH: 851 })).toBeNull();
    expect(bottomMargin({ ...iphone, standalone: false })).toBeNull();
    expect(bottomMargin({ ...iphone, iphone: false })).toBeNull();
    expect(bottomMargin({ ...iphone, safeBottom: 0 })).toBeNull();
    expect(bottomMargin({ ...iphone, viewH: 852 - 336 })).toBeNull();
  });
});

describe('arranque no telemóvel', () => {
  function fakeWindow(ua: string, viewH: number) {
    const props = new Map<string, string>();
    const on = new Map<string, () => void>();
    const root = {
      clientWidth: 393,
      clientHeight: viewH,
      style: { setProperty: (k: string, v: string) => props.set(k, v), removeProperty: (k: string) => props.delete(k) },
    };
    const probe = { setAttribute() {}, style: { cssText: '' }, getBoundingClientRect: () => ({ height: root.clientHeight }) };
    const w = {
      navigator: { userAgent: ua, standalone: true },
      screen: { width: 393, height: 852 },
      document: { body: { appendChild() {} }, documentElement: root, createElement: () => probe },
      getComputedStyle: () => ({ paddingBottom: '34px' }),
      matchMedia: () => ({ matches: false }),
      addEventListener: (k: string, f: () => void) => on.set(k, f),
      setTimeout: (f: () => void) => f(),
    };
    return { w: w as unknown as Window, props, root, on };
  }

  it('iPhone instalado com a página curta: margem 0; volta ao normal quando a página ocupa o ecrã', () => {
    const { w, props, root, on } = fakeWindow('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)', 793);
    startIphoneGapFix(w);
    expect(props.get('--rm-safe-bottom')).toBe('0px');
    root.clientHeight = 852;
    on.get('resize')!();
    expect(props.has('--rm-safe-bottom')).toBe(false);
  });

  it('noutros aparelhos não mexe em nada', () => {
    const { w, props, on } = fakeWindow('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 793);
    startIphoneGapFix(w);
    expect(props.size).toBe(0);
    expect(on.size).toBe(0);
  });
});

describe('margem de baixo sempre pela variável', () => {
  it('nenhum ecrã usa env(safe-area-inset-bottom) diretamente', () => {
    const src = join(__dirname, '..', 'src');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|css)$/.test(f)) files.push(p);
      }
    };
    walk(src);
    const bad = files.filter((f) => {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const n = code.split('env(safe-area-inset-bottom)').length - 1;
      if (f.endsWith('index.css')) return n !== 1; // a definição de --rm-safe-bottom
      if (f.endsWith('iphoneGap.ts')) return n !== 1; // a medição
      return n > 0;
    });
    expect(bad).toEqual([]);
    expect(readFileSync(join(src, 'index.css'), 'utf8')).toMatch(/#root \{\s*padding: [^;]*var\(--rm-safe-bottom\)/);
  });
});
