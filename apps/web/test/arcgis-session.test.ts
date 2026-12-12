import { describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { SESSION_START_URL, basemapSessionMiddleware, startBasemapSession } from '../server/arcgisSession';

const KEY = 'AAPK-test-key-never-real';

describe('sessão de mapa base ArcGIS (servidor)', () => {
  it('sem chave: não configurado e sem pedido à Esri', async () => {
    const f = vi.fn();
    const r = await startBasemapSession(undefined, 'arcgis', f);
    expect(r.configured).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it('com chave: envia-a só no cabeçalho Authorization e devolve apenas o token de sessão', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ sessionToken: 'sess-123', endTime: 1700000000000 }) }));
    const r = await startBasemapSession(KEY, 'open', f);
    expect(r).toEqual({ configured: true, styleFamily: 'open', sessionToken: 'sess-123', endTime: 1700000000000 });
    const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url.startsWith(SESSION_START_URL)).toBe(true);
    expect(url).toContain('styleFamily=open');
    expect(url).not.toContain(KEY);
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  it('erros da Esri ou de rede não expõem a chave', async () => {
    const denied = await startBasemapSession(KEY, 'arcgis', async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'Invalid token' } }) }));
    expect(denied.error).toMatch(/HTTP 403/);
    const offline = await startBasemapSession(KEY, 'arcgis', async () => {
      throw new Error('ENOTFOUND');
    });
    expect(offline.error).toMatch(/Sem ligação/);
    expect(JSON.stringify([denied, offline])).not.toContain(KEY);
  });

  it('middleware: 503 sem chave, no-store, e ignora outras rotas', async () => {
    const mw = basemapSessionMiddleware(() => undefined);
    const headers: Record<string, string> = {};
    let body = '';
    const res = { statusCode: 0, setHeader: (k: string, v: string) => (headers[k] = v), end: (s: string) => (body = s) };
    await mw({ url: '/api/arcgis/basemap-session?styleFamily=arcgis' }, res, () => {});
    expect(res.statusCode).toBe(503);
    expect(headers['Cache-Control']).toBe('no-store');
    expect(JSON.parse(body).configured).toBe(false);
    const next = vi.fn();
    await mw({ url: '/data/rrn.geojson' }, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('o código do navegador não lê ARCGIS_API_KEY nem variáveis VITE_ da Esri', () => {
    const dirs = ['src/arcgis', 'src/features/arcgis'].map((d) => join(__dirname, '..', d));
    for (const d of dirs)
      for (const f of readdirSync(d)) {
        const src = readFileSync(join(d, f), 'utf8');
        expect(src, f).not.toMatch(/ARCGIS_API_KEY|import\.meta\.env\.VITE_.*ARCGIS/);
      }
    const dist = join(__dirname, '..', 'dist');
    if (existsSync(dist)) expect(readdirSync(dist)).toBeDefined();
  });
});
