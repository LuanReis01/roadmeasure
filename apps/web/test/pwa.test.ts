import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IMAGERY, OPENFREEMAP_STYLE } from '../src/map/basemaps';
import { RRN_URL } from '../src/map/rrnLayer';
import { TILE_CACHES, TILE_MAX_ENTRIES } from '../src/pwa/pwaStore';
import { TILE_LIMITS, cacheName, needsRefresh, obsoleteCaches, overLimit, routeOf } from '../src/pwa/swLogic';

const SELF = 'https://roadmeasure.example';
const precache = new Set(['/index.html', '/assets/index-abc.js', '/assets/index-abc.css', '/manifest.webmanifest']);
const r = (u: string, method = 'GET', mode?: string) => routeOf(new URL(u, SELF), SELF, method, precache, mode);

describe('service worker publicado numa pasta (GitHub Pages: /roadmeasure/)', () => {
  const B = '/roadmeasure/';
  const pc = new Set([`${B}index.html`, `${B}assets/main-abc.js`]);
  const rb = (u: string, mode?: string) => routeOf(new URL(u, 'https://exemplo.github.io'), 'https://exemplo.github.io', 'GET', pc, mode, B);
  it('só trata pedidos dentro da pasta da aplicação', () => {
    expect(rb('/roadmeasure/', 'navigate')).toBe('app');
    expect(rb('/roadmeasure/index.html', 'navigate')).toBe('app');
    expect(rb('/roadmeasure/assets/main-abc.js')).toBe('app');
    expect(rb('/roadmeasure/data/rrn.geojson')).toBe('data');
    // outros projetos no mesmo domínio github.io nunca são intercetados
    expect(rb('/', 'navigate')).toBe('network');
    expect(rb('/outro-projeto/index.html', 'navigate')).toBe('network');
    expect(rb('/data/rrn.geojson')).toBe('network');
  });
});

describe('service worker — o que é guardado', () => {
  it('aplicação: página e ficheiros compilados da cache; página ArcGIS e outras páginas pela rede', () => {
    expect(r('/', 'GET', 'navigate')).toBe('app');
    expect(r('/?projeto=1', 'GET', 'navigate')).toBe('app');
    expect(r('/arcgis.html', 'GET', 'navigate')).toBe('network');
    expect(r('/assets/index-abc.js')).toBe('app');
    expect(r('/assets/arcgis-xyz.js')).toBe('network'); // fora da lista
    expect(r('/manifest.webmanifest')).toBe('app');
  });

  it('dados da Rede Rodoviária Nacional ficam disponíveis sem rede', () => {
    expect(r(RRN_URL)).toBe('data');
    expect(r('/data/rrn-index.json')).toBe('data');
  });

  it('mapa e imagem: só os servidores conhecidos e só pedidos de imagem (GetMap)', () => {
    expect(r(OPENFREEMAP_STYLE)).toBe('tiles-mapa');
    expect(r('https://tiles.openfreemap.org/planet/20250101_001001_pt/14/7800/6120.pbf')).toBe('tiles-mapa');
    for (const i of IMAGERY) {
      const url = i.source.tiles![0].replace('{bbox-epsg-3857}', '-960000,5000000,-950000,5010000');
      expect(r(url)).toBe('tiles-imagem');
    }
    expect(r('https://cartografia.dgterritorio.gov.pt/wms/ortos2021?SERVICE=WMS&REQUEST=GetCapabilities')).toBe('network');
    expect(r('http://tiles.openfreemap.org/x.pbf')).toBe('network'); // só HTTPS
    expect(r('https://tile.openstreetmap.org/1/1/1.png')).toBe('network'); // servidor não previsto
  });

  it('base central (Supabase), sessões e envios nunca são guardados', () => {
    expect(r('https://accdqjiigjdhmnjqetbd.supabase.co/rest/v1/rpc/sync_pull', 'POST')).toBe('network');
    expect(r('https://accdqjiigjdhmnjqetbd.supabase.co/storage/v1/object/authenticated/gps-percursos/a/b.json.gz')).toBe('network');
    expect(r('https://accdqjiigjdhmnjqetbd.supabase.co/auth/v1/user')).toBe('network');
    expect(r('/api/arcgis/basemap-session')).toBe('network');
    expect(r('/data/rrn.geojson', 'POST')).toBe('network');
  });
});

describe('service worker — limites e versões', () => {
  it('ao ativar uma versão nova apaga só as caches antigas da aplicação/dados, nunca o mapa guardado nem caches alheias', () => {
    const keep = [cacheName('app', 'v2'), cacheName('data', 'd1')];
    const names = [cacheName('app', 'v1'), ...keep, cacheName('data', 'd0'), cacheName('tiles-mapa', ''), cacheName('tiles-imagem', ''), 'outra-app'];
    expect(obsoleteCaches(names, keep).sort()).toEqual([cacheName('app', 'v1'), cacheName('data', 'd0')].sort());
  });

  it('mosaicos: limite de número, sai o mais antigo; pedido de novo só depois de 7 dias', () => {
    expect(overLimit([1, 2, 3, 4, 5], 3)).toEqual([1, 2]);
    expect(overLimit([1, 2], 3)).toEqual([]);
    const lim = TILE_LIMITS['tiles-mapa'];
    expect(lim.maxEntries).toBeGreaterThan(0);
    expect(lim.maxEntries).toBeLessThanOrEqual(5000);
    const now = Date.UTC(2026, 11, 12);
    expect(needsRefresh(null, now, lim)).toBe(true);
    expect(needsRefresh(now - 6 * 86_400_000, now, lim)).toBe(false);
    expect(needsRefresh(now - 8 * 86_400_000, now, lim)).toBe(true);
  });

  it('a cópia dos valores usada pela aplicação é igual à do service worker', () => {
    expect(TILE_CACHES).toEqual({ mapa: cacheName('tiles-mapa', ''), imagem: cacheName('tiles-imagem', '') });
    expect(TILE_MAX_ENTRIES).toBe(TILE_LIMITS['tiles-mapa'].maxEntries);
    expect(TILE_MAX_ENTRIES).toBe(TILE_LIMITS['tiles-imagem'].maxEntries);
  });
});

describe('aplicação instalável', () => {
  const pub = resolve(__dirname, '../public');
  it('manifesto em pt-PT com ícones existentes (incluindo "maskable")', () => {
    const m = JSON.parse(readFileSync(resolve(pub, 'manifest.webmanifest'), 'utf8'));
    expect(m.lang).toBe('pt-PT');
    expect(m.display).toBe('standalone');
    // caminhos relativos ao manifesto: funciona em "/" e em "/roadmeasure/"
    expect(m.start_url).toBe('./');
    expect(m.scope).toBe('./');
    for (const i of m.icons) expect(i.src.startsWith('/')).toBe(false);
    expect(m.icons.some((i: { purpose: string; sizes: string }) => i.purpose === 'maskable' && i.sizes === '512x512')).toBe(true);
    for (const i of m.icons) {
      const png = readFileSync(resolve(pub, i.src));
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      const [w, h] = i.sizes.split('x').map(Number);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([w, h]);
    }
  });

  it('a página principal liga o manifesto e o ícone iOS', () => {
    const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(html).toContain('rel="apple-touch-icon"');
  });
});
