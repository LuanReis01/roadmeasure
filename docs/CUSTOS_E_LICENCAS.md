# RoadMeasure — Custos e licenças (Etapa 2)

Data: 2026-12-12. Limites dos planos gratuitos: ver [PLANO_CLOUD_GRATUITA.md](PLANO_CLOUD_GRATUITA.md) (fontes oficiais).
**Custo atual: 0 €. Custo previsto com a arquitetura recomendada: 0 €.**

## 1. Software (bibliotecas)

| Tecnologia | Versão | Licença | Gratuito | Notas |
|---|---|---|---|---|
| React / React DOM | 19.3 | MIT | ✅ | |
| TypeScript | 5.9 | Apache-2.0 | ✅ | |
| Vite / Vitest | 7.3 / 5.1 | MIT | ✅ | |
| Tailwind CSS | 4.3 | MIT | ✅ | |
| Zustand | 5.1 | MIT | ✅ | |
| Dexie (IndexedDB) | 4.4 | Apache-2.0 | ✅ | |
| MapLibre GL JS | 5.24 | BSD-3-Clause | ✅ | |
| proj4 | 2.23 | MIT | ✅ | |
| geographiclib-geodesic | 2.2 | MIT | ✅ | Cálculo geodésico (Karney) |
| shpjs / shapefile | 6.2 / 0.6 | MIT / BSD-3 | ✅ | Shapefile |
| @tmcw/togeojson | 7.1 | BSD-2-Clause | ✅ | KML |
| sql.js | 1.17 | MIT | ✅ | GeoPackage |
| qrcode-generator | 2.0.4 | MIT | ✅ | QR de partilha da aplicação (gerado no aparelho) |
| pdfjs-dist (Mozilla) | 6.5 | Apache-2.0 | ✅ | Ler a lista de preços em PDF, no aparelho; só é carregado ao abrir um PDF |
| osmium-tool / pyosmium | — | GPL-3.0 / BSD-2-Clause | ✅ | Só no GitHub Actions; não são distribuídos com a app |
| jsqr (só testes) | 1.4.0 | Apache-2.0 | ✅ | Ler o QR de volta nos testes |
| fake-indexeddb (testes) | 6.2 | Apache-2.0 | ✅ | |
| **@arcgis/core** | 5.2 | **Proprietária (Esri)** | Biblioteca gratuita; serviços pagos | Só na página experimental; **não é dependência de execução** da app principal. Recomenda-se isolar/remover |
| PostgreSQL / PostGIS | ≥ 15 / ≥ 3.3 | PostgreSQL / GPL-2.0 | ✅ | A GPL do PostGIS não afeta a app (serviço separado) |
| Previstas (a aprovar quando necessárias): `@supabase/supabase-js` | — | MIT | ✅ | Cliente do Supabase |
| Previstas: geração de PDF (ex. pdfmake) e Excel (ex. ExcelJS) | — | MIT | ✅ | Etapa 9 — confirmar licença da versão escolhida |
| Previstas: service worker (ex. Workbox) | — | MIT | ✅ | PWA |

## 2. Serviços externos

| Serviço | Uso | Gratuito | Limites principais | Dependência | Custo futuro possível | Alternativa gratuita |
|---|---|---|---|---|---|---|
| Cloudflare Pages | Alojar a app | ✅ | 500 builds/mês | Baixa (ficheiros estáticos) | Só se usar planos pagos | Qualquer servidor web, GitHub Pages |
| Supabase | Base, Auth, Storage | ✅ | 500 MB base, 1 GB ficheiros, 5 GB tráfego, pausa após 7 dias, sem backups | Média (Auth e API) | Plano pago **só com autorização** | Neon + Auth própria; servidor próprio |
| Neon | Plano B da base | ✅ | 1 GB/projeto, 100 CU-h/mês | Baixa | Idem | Servidor próprio |
| GitHub | Código, backups | ✅ | Minutos de Actions em privados | Baixa | — | GitLab, cópias locais |
| DGT WMS | Ortofotomapas | ✅ | Sem SLA. Certificado renovado a 17/12/2026. A 18/12/2026 a camada de 2021 devolve **imagem em branco** de Santarém e Portalegre para sul (testados 19 locais: 9 bons a norte, 10 em branco); a de 2023 funciona | Baixa | — | OpenFreeMap / imagens próprias |
| Cloudflare Workers | Alojar a app e enviar notificações push | ✅ | 100 000 pedidos/dia, 10 ms de CPU por pedido | Baixa | Só com plano pago (não ativado) | Servidor próprio |
| Serviços de push (Google, Apple, Microsoft, Mozilla) | Notificações com a app fechada | ✅ | Sem garantia de entrega | Baixa (norma Web Push) | — | Central na aplicação |
| Geofabrik | Extrato OSM de Portugal e diffs, 1 vez por dia no GitHub Actions | ✅ | Uso razoável | Baixa | — | planet.osm.org |
| OpenFreeMap | Mapa vetorial | ✅ | Uso razoável | Baixa | — | Mosaicos próprios (PMTiles) |
| Nominatim público | Pesquisa de localidades | ✅ | 1 pedido/s | Baixa | Instância própria (servidor) | Desativar pesquisa de moradas |
| IP — RRN | Eixos | ✅ CC-BY 4.0 | — | Baixa | — | OpenStreetMap |
| Esri (Location Platform) | Só página experimental | Quota gratuita | Ver `docs/ARCGIS_ESTUDO.md` | Nenhuma (desligado) | Pago por uso **se** ativado | DGT/OpenFreeMap |

## 3. Licenças dos dados — obrigações

| Dados | Obrigação |
|---|---|
| RRN (IP) | Atribuição “Infraestruturas de Portugal, S.A.” (CC-BY 4.0) |
| OpenStreetMap (via OpenFreeMap/Nominatim) | Atribuição “© colaboradores do OpenStreetMap”; se for distribuída uma base derivada de dados OSM, aplica-se a ODbL (partilha nos mesmos termos) |
| DGT — Ortos2021 (retirada na v0.40.1) | Atribuição DGT; o serviço não declara restrições. Licença formal **a confirmar com a DGT** antes de uso comercial |
| DGT — OrtoSat2023 (retirada na v0.40.1) | Licença Airbus/DGT: só entidades públicas, **sem ganho direto ou indireto** (art. 1.2 a). Só consulta; não usar para medir em trabalho comercial |
| PK observados | Dados da equipa; consultados no IPKm pelo utilizador — **não** são PK oficiais |

## 4. Comercialização futura (não agora)

Pontos a rever antes de vender: termos de uso comercial do Supabase/Cloudflare nos planos gratuitos; política de uso do Nominatim e do OpenFreeMap (provavelmente instância própria); ODbL se forem distribuídos dados derivados do OSM; remoção ou licenciamento do `@arcgis/core`.

## 5. Riscos de dependência de fornecedores

| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| Fornecedor reduz o plano gratuito | Média | Médio | Modelo em PostgreSQL padrão; `pg_dump` diário; plano B documentado |
| Supabase Auth não migrável sem pedir nova palavra-passe | Média | Baixo | Equipa pequena; aceitável |
| Serviço de mapas indisponível | Média | Baixo | Várias fontes; cálculos não dependem do mapa |
| Custos automáticos | Baixa | Alto | Não associar cartão de crédito; não ativar R2/planos pagos |
