# RoadMeasure — Plano Técnico de Implementação

Versão 0.1 · 11/12/2026

## 1. Análise do ambiente (estado inicial)

| Item | Estado encontrado | Ação |
|---|---|---|
| Ficheiros do projeto | Pasta vazia — projeto novo | Estrutura criada de raiz |
| Node.js / npm | Não instalado | Node 22 LTS portátil (oficial nodejs.org, SHA-256 verificado) em `%USERPROFILE%\.roadmeasure-tools` |
| Git | Não instalado | Recomendado instalar antes da Fase 2 (controlo de versões) |
| PostgreSQL / PostGIS / Docker | Não instalados | Necessários apenas na Fase 5 |
| Acesso à internet | OK | Endpoints externos testados (ver §4) |

## 2. Decisão de arquitetura

### 2.1 Motor cartográfico: MapLibre GL JS (principal) + Google como fonte opcional

O pedido indica preferência pelo Google Maps JavaScript API. Depois de analisar os requisitos, **recomendo MapLibre GL JS como motor principal**, mantendo o Google como fonte de imagem opcional. Motivos:

1. **Funcionamento offline** (requisito §8). Os Termos da Google Maps Platform proíbem pré-carregar, guardar em cache ou armazenar conteúdos fora do permitido — mapas Google offline numa app web não são possíveis legalmente. Com MapLibre e dados abertos (DGT, OSM) o offline é viável.
2. **Medições sobre imagens.** Os Termos da Google proíbem criar conteúdo derivado do Google Maps (ex.: digitalizar/traçar elementos a partir das imagens de satélite). Medir sinalização desenhando sobre a imagem Google pode cair nesta restrição. **Os ortofotomapas oficiais da DGT não têm essa limitação** ("AccessConstraints: None", "no conditions apply"), e têm resolução até 25 cm, adequada para ver marcações rodoviárias.
3. **Custos.** MapLibre + DGT + OpenFreeMap não têm custo por carregamento.
4. **Dados oficiais portugueses.** Os serviços WMS da DGT são em EPSG:3857/4326/3763 e integram-se diretamente.
5. **Terra Draw** (desenho na Fase 3) tem adaptador oficial para MapLibre, Google Maps e Leaflet — a decisão não fecha portas.
   *Atualização (Fase 3):* o desenho foi implementado com código próprio (`features/measure/useDrawing.ts`, ~200 linhas) em vez de Terra Draw, para ter desfazer/refazer, encaixe no eixo oficial da IP e cálculo geodésico integrados sem dependência extra. A lógica de desenho está isolada, por isso trocar para Terra Draw continua possível.

A arquitetura mantém o motor atrás de uma camada própria (`apps/web/src/map/`): fontes de mapa são *configuração* (`basemaps.ts`), não código espalhado. Uma vista Google (Maps JS API ou Map Tiles API) pode ser acrescentada sem reconstruir o módulo.

> **Decisão pendente do cliente:** se o requisito "aspeto Google Earth" for obrigatório, a opção legal é a *Photorealistic 3D Tiles* (Map Tiles API) com CesiumJS, como vista de consulta (sem medição sobre essas imagens). Não existe API pública do Google Earth para incorporar (a Google Earth API foi descontinuada em 2015).

### 2.2 Arquitetura geral

```
┌──────────────────────── Cliente (PWA) ────────────────────────┐
│ React + TypeScript + Vite + Tailwind                           │
│  ├─ map/        MapLibre, fontes de mapa, camadas              │
│  ├─ features/   pesquisa, camadas, PK, GPS, medições, catálogo │
│  ├─ store/      estado (Zustand)                               │
│  ├─ offline/    IndexedDB (Dexie), fila de sincronização,      │
│  │              cache de mosaicos DGT/OSM (Service Worker)     │
│  └─ reports/    PDF (pdfmake), Excel (ExcelJS), GeoJSON, KML   │
│ @roadmeasure/geo (partilhado cliente/servidor)                 │
│  coordenadas, PT-TM06, geodesia, referenciação linear (PK)     │
└───────────────────────────▲───────────────────────────────────┘
                            │ HTTPS / REST (JWT)
┌───────────────────────────┴───────────────────────────────────┐
│ API Node.js (Fastify) — Fase 5                                 │
│  auth, projetos, medições, fotografias, sincronização, logs    │
│  PostgreSQL 16 + PostGIS 3 (geometrias em EPSG:4326 + 3763)    │
│  Armazenamento de ficheiros (S3-compatível / disco)            │
└────────────────────────────────────────────────────────────────┘
```

**Precisão geográfica.** Comprimentos calculados geodesicamente no elipsoide (GRS80/WGS84, algoritmo de Karney via `geographiclib-geodesic`), áreas por área geodésica de polígono (mesma biblioteca). Validação cruzada com PT-TM06 (EPSG:3763, projeção oficial de Portugal Continental). Turf.js é usado para operações topológicas (divisão, união, sobreposições), não como referência de precisão, porque usa esfera.

## 3. Bibliotecas

| Área | Biblioteca | Fase |
|---|---|---|
| UI | React 19, TypeScript, Vite 7, Tailwind CSS 4 | 1 |
| Estado | Zustand | 1 |
| Mapa | MapLibre GL JS 5 | 1 |
| Projeções | proj4 (PT-TM06 ↔ WGS84) | 1 |
| Testes | Vitest | 1 |
| Dados (script) | shapefile, @turf/simplify | 1 |
| Desenho | ~~Terra Draw~~ → código próprio sobre eventos MapLibre (ver §2) | 3 |
| Geodesia | geographiclib-geodesic (usado desde a Fase 2) | 3 |
| Topologia | Validação própria (lados cruzados); @turf/* só se necessário na Fase 4 | 3 |
| Local | Dexie (IndexedDB) — antecipado para as Fases 2–3 | 2 |
| Local/offline | Dexie (IndexedDB), Workbox (Service Worker) | 5 |
| Backend | Fastify, Drizzle ORM ou `pg`, Zod, argon2, JWT | 5 |
| Relatórios | pdfmake, ExcelJS, tokml | 6 |
| E2E | Playwright | 7 |

## 4. APIs e serviços externos (testados em 11/12/2026)

| Serviço | Uso | Estado do teste | Licença / condições |
|---|---|---|---|
| DGT — WMS Ortos2021 `cartografia.dgterritorio.gov.pt/wms/ortos2021` | Ortofotomapa (vista satélite), Portugal Continental | ✅ GetCapabilities 200, camada `Ortos2021-RGB`, EPSG:3857 | Sem restrições declaradas ("None"), sem custos; atribuição DGT |
| DGT — WMS OrtoSat2023 `ortos.dgterritorio.gov.pt/wms/ortosat2023` | Imagem de satélite muito alta resolução 2023 | ✅ 200, camada `ortoSat2023-CorVerdadeira` | Sem restrições declaradas |
| OpenFreeMap `tiles.openfreemap.org` | Mapa vetorial (cartográfico + estradas/nomes para híbrido) | ✅ estilo `liberty` 200 | Gratuito, sem chave; dados OSM ODbL (atribuição obrigatória). Pode ser auto-alojado |
| Nominatim `nominatim.openstreetmap.org` | Pesquisa de localidades/moradas | ✅ 200 | Máx. 1 pedido/s, sem autocomplete, User-Agent identificável. Para produção com muitos utilizadores: instância própria ou fornecedor comercial |
| IP — Rede Rodoviária Nacional (dados.gov.pt) | Geometria oficial das estradas (A, IP, IC, EN, ER, ramos) | ✅ Shapefile descarregado (4077 troços, PT-TM06) | CC-BY 4.0 — atribuição "Infraestruturas de Portugal, S.A." |
| Google Maps Platform | Opcional (vista Google) | ⚠️ Não testado — não há chave | Pago por uso, ver §6 |

## 5. Dados de PK e integração IPKm — requisitos de acesso

Investigação realizada:

- **IPKm** é uma app móvel da IP que devolve o PK a partir do GPS, para a rede rodoviária e ferroviária sob gestão da IP. **Não foi encontrada API pública, serviço WMS/WFS nem documentação de integração.** Não se presume que exista.
- **Dados abertos da IP em dados.gov.pt:** Rede Rodoviária Nacional, Rede Ferroviária, Estações, Ecopistas, Rede Nacional de Autoestradas 1:10 000 (WFS INSPIRE em ArcGIS Online).
- **A Rede Rodoviária Nacional oficial não contém PK.** Verificado no ficheiro: geometria `Polyline` simples (sem valores M), atributos apenas `roadnumber, categoria, distrito, road1–4, estado, gestao, n_vias`. Os troços estão divididos por distrito/gestão e não têm ordem nem sentido de quilometragem.

**Consequência:** com dados públicos não é possível apresentar PK oficiais. Estratégia:

1. **Pedido formal à IP** (recomendado, ação do cliente): solicitar os dados de referenciação linear da rede (eixos calibrados com PK/marcos quilométricos, ex. o modelo usado pelo IPKm), indicando a finalidade (fiscalização/execução de contratos de sinalização). Muitas vezes estes dados são cedidos a prestadores de serviço da IP ao abrigo de contrato. Também as concessionárias (Brisa, Ascendi, etc.) têm a sua própria quilometragem para as autoestradas concessionadas.
2. **Importação de dados autorizados** (Fase 2): módulo de importação GeoJSON / KML / CSV / Shapefile de (a) marcos quilométricos (pontos com estrada + PK) ou (b) eixos calibrados (linhas com PK inicial/final ou valores M). A app calcula o PK por **referenciação linear** — projeção do ponto sobre o eixo da estrada e interpolação ao longo da linha, não distância em linha reta ao marco.
3. **Estimativa assinalada:** sem dados calibrados, a app pode mostrar distâncias medidas ao longo da geometria oficial a partir de um ponto de referência introduzido pelo utilizador, sempre rotuladas "Estimativa — não oficial".
4. **Introdução manual** de PK em qualquer medição.
5. **Interface `PkProvider`**: fontes de PK são adaptadores (importado, manual, futuro IPKm oficial) — uma integração oficial entra como novo adaptador.

*Atualização (v0.3.1 — sistema próprio de referências PK):* os pontos 3 e 4 foram substituídos por uma **base de referências observadas** (`apps/web/src/features/pk/refsDb.ts`, IndexedDB v2): o utilizador regista o PK lido na IPKm/marco + posição GPS; `packages/geo/src/pkrefs.ts` valida (duplicadas, contraditórias, fora do eixo, fora de sequência, escala incompatível/mudança de alinhamento, sentido) e calibra troço a troço sobre o eixo da RRN (reutiliza `linref.ts`). Estradas com faixas separadas: a faixa oposta é tratada como "gémea" do eixo principal (≥ 80 % dos pontos a ≤ 60 m). **Não há extrapolação** — fora do intervalo entre referências não é calculado PK. Prioridade das fontes: oficial > observado > manual > não oficial. Detalhes em `docs/PK_REFERENCIAS_RELATORIO.md`.

## 6. Custos potenciais (indicativos — confirmar em mapsplatform.google.com/pricing)

| Item | Custo |
|---|---|
| DGT WMS, OpenFreeMap, dados IP | 0 € (fair use; risco de disponibilidade — ver §7) |
| Nominatim público | 0 €, mas limitado a 1 pedido/s; instância própria ≈ servidor 8 GB RAM (~20–40 €/mês) |
| Google Maps JS API (Dynamic Maps) | Cota mensal gratuita (≈10 000 carregamentos/mês no modelo de 2025), depois ≈ 7 USD / 1000 |
| Google Map Tiles API (2D / 3D fotorrealista) | Cota gratuita mensal, depois por 1000 pedidos de mosaicos/sessões |
| Google Places (pesquisa) | Pago por pedido após cota gratuita |
| Servidor API + PostGIS (Fase 5) | VPS 4 vCPU/8 GB ≈ 20–60 €/mês, ou PostgreSQL gerido ≈ 30–100 €/mês |
| Armazenamento de fotografias | S3-compatível ≈ 0,01–0,03 €/GB/mês |

## 7. Riscos técnicos

| Risco | Impacto | Mitigação |
|---|---|---|
| Sem PK oficiais públicos | Alto — requisito central | Pedido à IP; importação; PK manual; nunca apresentar estimativas como oficiais |
| Termos Google (sem offline, sem digitalização) | Alto se Google for a base de medição | Medir sobre ortofotos DGT; Google só para consulta |
| Disponibilidade dos serviços DGT/OpenFreeMap | Médio | Fontes configuráveis; cache offline; possibilidade de auto-alojar OpenFreeMap (Planetiler) |
| Ortofotos datadas (2021/2023) | Médio — marcações recentes podem não aparecer | Indicar data da imagem; medição por pontos GPS em campo (Fase 3) |
| Precisão GPS de telemóvel (3–10 m) | Médio para PK em campo | Mostrar precisão; permitir ajuste manual; suporte a GNSS externo no futuro |
| Ortos DGT só cobrem o Continente | Baixo | Açores/Madeira via OSM/Google; Madeira tem WMS próprio |
| iOS Safari: limites de armazenamento e GPS em segundo plano | Médio | PWA instalável; pedir armazenamento persistente; avisos ao utilizador |

## 8. Estratégia offline

1. **Dados do utilizador sempre locais primeiro:** cada alteração é gravada de imediato em IndexedDB (Dexie) com journal; a sincronização com o servidor é uma fila (outbox) com IDs gerados no cliente (UUID v7) e versão por registo — resolução de conflitos por versão + histórico.
2. **App em cache:** Service Worker (Workbox) guarda a própria aplicação (PWA).
3. **Mapas offline por área:** o utilizador seleciona uma zona/troço e a app descarrega os mosaicos DGT (sem restrições) e OpenFreeMap para os níveis de zoom necessários, com limite de tamanho e respeitando limites de pedidos. **Imagens Google nunca são guardadas.**
4. **Dados de referência** (rede IP, PK importados) guardados em IndexedDB para identificação de estrada/PK sem rede.
5. `navigator.storage.persist()` para evitar que o browser apague dados.

## 9. Estrutura de diretórios

```
roadmeasure/
├─ apps/
│  ├─ web/                    Aplicação React (PWA)
│  │  ├─ public/data/         Dados de referência gerados (rede IP)
│  │  └─ src/
│  │     ├─ map/              Motor e fontes cartográficas
│  │     ├─ features/         search, layers, pk*, gps*, measure*, catalog*, projects*, reports*
│  │     ├─ components/       UI (barras, painéis)
│  │     ├─ store/            Estado global
│  │     └─ lib/              Utilitários
│  └─ api/                    API Node.js (Fase 5)
├─ packages/
│  └─ geo/                    Núcleo geoespacial + testes
├─ scripts/                   Conversão de dados (ex.: build-rrn.mjs)
└─ docs/                      Plano, integrações, relatórios de fase
(* = fases seguintes)
```
