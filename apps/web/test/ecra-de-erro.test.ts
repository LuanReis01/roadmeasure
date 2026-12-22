/** v0.47.0: um erro num ecrã mostra uma mensagem com "Recarregar", nunca uma página em branco. */
import './browser-env';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ErrorBoundary, { ErrorScreen, errorDetails, isMissingPart } from '../src/components/ErrorBoundary';
import { APP_VERSION } from '../src/features/report/ReportPanel';

const html = (o: Partial<Parameters<typeof ErrorScreen>[0]> = {}) => renderToStaticMarkup(createElement(ErrorScreen, { error: new Error('x is undefined'), ...o }));

describe('ecrã de erro', () => {
  it('diz o que aconteceu, que o guardado não se perdeu, e deixa recarregar', () => {
    const h = html({ onRetry: () => undefined, onClose: () => undefined });
    expect(h).toContain('role="alert"');
    for (const t of ['Recarregar', 'Tentar de novo', 'Voltar ao mapa', 'continua neste aparelho', 'Copiar detalhes']) expect(h).toContain(t);
    expect(html()).not.toContain('Voltar ao mapa'); // só quando há um ecrã para fechar
  });

  it('parte que não se descarregou (sem rede ou versão nova): "Tentar de novo" não resolve, só recarregar', () => {
    const error = new TypeError('Failed to fetch dynamically imported module: https://exemplo/assets/ProductionScreen-abc.js');
    expect(isMissingPart(error)).toBe(true);
    expect(isMissingPart(new Error('Importing a module script failed.'))).toBe(true); // iPhone
    expect(isMissingPart(new Error('x is undefined'))).toBe(false);
    const h = html({ error, onRetry: () => undefined });
    expect(h).toContain('versão nova');
    expect(h).not.toContain('Tentar de novo');
  });

  it('o erro fica guardado no ecrã, mesmo que não seja um Error', () => {
    expect(ErrorBoundary.getDerivedStateFromError('falhou').error).toMatchObject({ message: 'falhou' });
    const e = new RangeError('mau');
    expect(ErrorBoundary.getDerivedStateFromError(e).error).toBe(e);
    const text = errorDetails(e, '\n    at MeasurePanel\n    at App');
    expect(text).toContain(APP_VERSION);
    expect(text).toContain('RangeError: mau');
    expect(text).toContain('at MeasurePanel');
  });

  it('antes de a aplicação arrancar a página já diz que está a abrir e como recarregar', () => {
    const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const root = page.slice(page.indexOf('<div id="root">'), page.indexOf('<script type="module"'));
    expect(root).toContain('A abrir o RoadMeasure');
    expect(root).toMatch(/<a href="\.\/">Recarregar<\/a>/);
  });
});
