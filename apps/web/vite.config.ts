import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { basemapSessionMiddleware } from './server/arcgisSession';

/**
 * Aplicação instalável e sem rede (Etapa 8): compila src/pwa/sw.ts para dist/sw.js na mesma
 * compilação e injeta a lista de ficheiros da aplicação principal (a página ArcGIS fica de fora)
 * e as versões (hash do conteúdo). Só na compilação — em desenvolvimento não há service worker.
 */
function pwaPlugin(base: string): Plugin {
  const publicDir = resolve(__dirname, 'public');
  const SW_ID = resolve(__dirname, 'src/pwa/sw.ts');
  const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex').slice(0, 12);
  return {
    name: 'roadmeasure-pwa',
    apply: 'build',
    buildStart() {
      this.emitFile({ type: 'chunk', id: SW_ID, fileName: 'sw.js' });
    },
    generateBundle(_opts, bundle) {
      const files = new Set<string>();
      const visit = (fileName: string) => {
        const c = bundle[fileName];
        if (!c || files.has(fileName)) return;
        files.add(fileName);
        if (c.type === 'chunk') {
          c.imports.forEach(visit);
          c.dynamicImports.forEach(visit);
          c.viteMetadata?.importedCss.forEach((f) => files.add(f));
          c.viteMetadata?.importedAssets.forEach((f) => files.add(f));
        }
      };
      for (const c of Object.values(bundle)) if (c.type === 'chunk' && c.isEntry && c.name === 'main') visit(c.fileName);
      const pub = ['manifest.webmanifest', ...readdirSync(join(publicDir, 'icons')).map((f) => `icons/${f}`)];
      const precache = ['index.html', ...files, ...pub].map((f) => `${base}${f}`).sort();
      const dataNames = readdirSync(join(publicDir, 'data')).sort();
      const data = dataNames.map((f) => `${base}data/${f}`);
      const dataVersion = hash(dataNames.map((f) => readFileSync(join(publicDir, 'data', f))).reduce((a, b) => Buffer.concat([a, b]), Buffer.alloc(0)));
      const appVersion = hash(precache.join('\n') + Object.values(bundle).map((c) => (c.type === 'chunk' ? c.code : '')).join(''));
      const sw = bundle['sw.js'];
      if (!sw || sw.type !== 'chunk') throw new Error('sw.js não foi gerado');
      if (/\bimport\s*[{*"'(]|\bimport\s+\w+\s+from\b|\bexport\s*[{*]/.test(sw.code) || sw.imports.length || sw.dynamicImports.length) {
        throw new Error('sw.js não pode importar outros ficheiros (service worker clássico): a aplicação não deve importar src/pwa/swLogic.ts');
      }
      sw.code = sw.code
        .replaceAll('__PRECACHE__', JSON.stringify(precache))
        .replaceAll('__APP_VERSION__', JSON.stringify(appVersion))
        .replaceAll('__DATA_FILES__', JSON.stringify(data))
        .replaceAll('__DATA_VERSION__', JSON.stringify(dataVersion))
        .replaceAll('__BASE__', JSON.stringify(base));
      this.info(`service worker: ${precache.length} ficheiros da aplicação (versão ${appVersion}), dados ${dataVersion}, pasta ${base}`);
    },
  };
}

export default defineConfig(({ mode }) => {
  // variáveis SEM prefixo VITE_: lidas só no servidor, nunca incluídas no bundle do navegador
  const env = loadEnv(mode, __dirname, '');
  // pasta de publicação: "/" (local) ou "/roadmeasure/" no GitHub Pages (definida pela compilação automática)
  const base = env.RM_BASE_PATH || '/';
  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      pwaPlugin(base),
      {
        name: 'roadmeasure-arcgis-session',
        configureServer(server) {
          server.middlewares.use(basemapSessionMiddleware(() => env.ARCGIS_API_KEY));
        },
        configurePreviewServer(server) {
          server.middlewares.use(basemapSessionMiddleware(() => env.ARCGIS_API_KEY));
        },
      },
    ],
    server: { port: 5173, strictPort: true },
    build: {
      chunkSizeWarningLimit: 1500,
      // página experimental ArcGIS (prova de conceito) separada da aplicação principal
      rollupOptions: { input: { main: resolve(__dirname, 'index.html'), arcgis: resolve(__dirname, 'arcgis.html') } },
    },
  };
});
