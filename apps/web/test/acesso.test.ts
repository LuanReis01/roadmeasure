/**
 * Acesso à aplicação: QR lido de volta (o que se gera é o endereço certo), endereço preferido e
 * aviso de mudança, deteção do iPhone/Safari e "Agora não" da sugestão de instalar.
 */
import './browser-env';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import { INSTALL_SNOOZE_MS, installPlatform, installSnoozed, isIosSafari, movedTo, normalizeUrl, qrMatrix, qrSvg, snoozeInstall } from '../src/pwa/access';

/** Lê um QR a partir da matriz de módulos (imagem com margem branca de 4 módulos, 6 px por módulo). */
function decode(m: boolean[][]): string | null {
  const px = 6;
  const n = m.length + 8;
  const w = n * px;
  const data = new Uint8ClampedArray(w * w * 4).fill(255);
  m.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (!dark) return;
      for (let y = 0; y < px; y++)
        for (let x = 0; x < px; x++) {
          const i = (((r + 4) * px + y) * w + (c + 4) * px + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
    }),
  );
  return jsQR(data, w, w)?.data ?? null;
}

/** Matriz a partir do SVG gerado (quadrados "M{x} {y}h1v1h-1z", com a margem de 4). */
function matrixFromSvg(svg: string): boolean[][] {
  const vb = /viewBox="0 0 (\d+) /.exec(svg)!;
  const size = Number(vb[1]) - 8;
  const m = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (const [, x, y] of svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) m[Number(y) - 4][Number(x) - 4] = true;
  return m;
}

const SITE = 'https://luanreis01.github.io/roadmeasure/';
/** Endereço principal desde 17/12/2026 (Cloudflare); o SITE antigo continua a funcionar. */
const SITE_NOVO = 'https://roadmeasure.engluanreis.workers.dev/';

describe('código QR', () => {
  it('o QR da aplicação lê-se e dá o endereço exato', () => {
    expect(decode(qrMatrix(SITE))).toBe(SITE);
    expect(decode(qrMatrix('https://roadmeasure.pages.dev/'))).toBe('https://roadmeasure.pages.dev/');
  });

  it('o SVG mostrado na aplicação tem o mesmo QR', () => {
    const svg = qrSvg(SITE, 240);
    expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 37 37"/);
    expect(decode(matrixFromSvg(svg))).toBe(SITE);
  });

  it('o QR para imprimir (docs/acesso) aponta para o endereço principal (Cloudflare)', () => {
    const svg = readFileSync(resolve(__dirname, '../../../docs/acesso/qr-roadmeasure.svg'), 'utf8');
    expect(decode(matrixFromSvg(svg))).toBe(SITE_NOVO);
  });
});

describe('endereço preferido e mudança de endereço', () => {
  it('normaliza: protocolo obrigatório, sem parâmetros nem "#", com "/" no fim', () => {
    expect(normalizeUrl(' https://roadmeasure.pt ')).toBe('https://roadmeasure.pt/');
    expect(normalizeUrl('"https://a.pages.dev/app?x=1#mapa=3"')).toBe('https://a.pages.dev/app/');
    expect(normalizeUrl('roadmeasure.pt')).toBeNull();
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('')).toBeNull();
  });

  it('só avisa no endereço antigo, nunca no novo nem em localhost', () => {
    expect(movedTo(SITE, 'https://roadmeasure.pt/')).toBe('https://roadmeasure.pt/');
    expect(movedTo('https://roadmeasure.pt/', 'https://roadmeasure.pt/')).toBeNull();
    expect(movedTo(SITE, null)).toBeNull();
    expect(movedTo('http://localhost:5173/', 'https://roadmeasure.pt/')).toBeNull();
    expect(movedTo('http://127.0.0.1:4173/', 'https://roadmeasure.pt/')).toBeNull();
  });
});

describe('instalação', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
  const CHROME_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';
  const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

  it('deteta o Safari do iPhone e do iPad (que não tem pedido de instalação automático)', () => {
    expect(isIosSafari(IPHONE, 5)).toBe(true);
    expect(isIosSafari(IPAD_DESKTOP, 5)).toBe(true);
    expect(isIosSafari(IPAD_DESKTOP, 0)).toBe(false); // Mac com rato
    expect(isIosSafari(CHROME_IOS, 5)).toBe(false);
    expect(isIosSafari(ANDROID, 5)).toBe(false);
  });

  it('escolhe os passos de instalação pelo aparelho e navegador', () => {
    const SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0 Mobile Safari/537.36';
    const FIREFOX_ANDROID = 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0';
    const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0';
    expect(installPlatform(IPHONE, 5)).toBe('ios-safari');
    expect(installPlatform(IPAD_DESKTOP, 5)).toBe('ios-safari');
    expect(installPlatform(CHROME_IOS, 5)).toBe('ios-outro');
    expect(installPlatform(ANDROID, 5)).toBe('android');
    expect(installPlatform(SAMSUNG, 5)).toBe('android-samsung');
    expect(installPlatform(FIREFOX_ANDROID, 5)).toBe('android-firefox');
    expect(installPlatform(WINDOWS, 0)).toBe('computador');
    expect(installPlatform(IPAD_DESKTOP, 0)).toBe('computador'); // Mac com rato
  });

  it('"Agora não" esconde a sugestão durante 30 dias', () => {
    localStorage.clear();
    expect(installSnoozed(1_000)).toBe(false);
    snoozeInstall(1_000);
    expect(installSnoozed(1_000 + INSTALL_SNOOZE_MS - 1)).toBe(true);
    expect(installSnoozed(1_000 + INSTALL_SNOOZE_MS)).toBe(false);
  });
});
