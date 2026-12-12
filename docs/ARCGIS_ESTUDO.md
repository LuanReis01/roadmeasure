# Estudo técnico e prova de conceito — integração ArcGIS no RoadMeasure

Data: 2026-12-11 · Estado: **prova de conceito concluída; nenhuma migração feita** (aguarda decisão).

> Regra seguida em todo o estudo: o ArcGIS foi avaliado **ao lado** da implementação existente.
> O mapa MapLibre, o motor de PK, as medições e a base de dados do RoadMeasure não foram alterados.

---

## 1. Resumo executivo

| Pergunta | Resposta curta |
|---|---|
| O ArcGIS Maps SDK funciona no RoadMeasure? | Sim. Página experimental `/arcgis.html` com mapas, RRN, seleção, PK, GPS, desenho, medição e exportação — testada no navegador. |
| O ArcGIS calcula PK melhor do que o motor próprio? | **Não.** Com os mesmos dados, os resultados coincidem ao milímetro (Δ ≤ 0,002 m). O motor próprio **valida** as referências; o ArcGIS (ferramentas Basic) calibra qualquer sequência, mesmo errada. |
| É preciso a extensão empresarial ArcGIS Linear Referencing? | Não para o que o RoadMeasure faz. As 4 ferramentas usadas estão no ArcGIS Pro **Basic**. O serviço REST de LR exige ArcGIS Enterprise + licença Location Referencing — **não recomendado**. |
| Custo mínimo para cartografia Esri? | Conta ArcGIS Location Platform gratuita; 2 M de mosaicos ou 1 000 sessões de mapa base/mês incluídos. Acima disso, preços públicos (secção 7). |
| Recomendação | **Cenário 2** agora (ArcGIS opcional só para cartografia, motor e dados no RoadMeasure), com porta aberta ao **cenário 3** (ArcGIS Pro como ferramenta de preparação de dados, sem dependência em produção). |

---

## 2. Análise do projeto (o que pode ligar ao ArcGIS e o que fica no motor próprio)

| Componente RoadMeasure | Onde está | Pode usar ArcGIS? | Decisão proposta |
|---|---|---|---|
| Mapa e mapas base | `apps/web/src/map/` (MapLibre, DGT WMS, OpenFreeMap) | Sim — o SDK desenha os mesmos WMS DGT e os estilos Esri | Opcional: estilos Esri como **camada extra**, não substituto |
| Rede rodoviária RRN | `public/data/rrn.geojson` (IP, CC-BY) | Sim — `GeoJSONLayer` lê o mesmo ficheiro | Mantém-se o ficheiro próprio; não publicar como Feature Service |
| Eixos (cadeias, eixos principais, faixas gémeas) | `packages/geo/src/linref.ts` | Parcial — Create Routes junta partes por ID, mas não distingue faixas nem rotundas | **Motor próprio** |
| Referências e calibração de PK | `packages/geo/src/pkrefs.ts`, `features/pk/` | Parcial — Calibrate Routes sem validação | **Motor próprio** (fonte de verdade) |
| GPS | `features/gps/` (Geolocation API) | O widget Locate usa a mesma API | Sem ganho; manter |
| Medições (linha, área) | `packages/geo/src/measure.ts` (geodésico GRS80) | Sim — operadores geodésicos dão o mesmo valor | **Motor próprio**; ArcGIS só para comparação |
| Armazenamento | IndexedDB (Dexie), futuro PostgreSQL/PostGIS | Feature Services possível | **Base própria** (secção 6) |
| Importação | `features/pk/fileImport.ts` (CSV, GeoJSON, KML, Shapefile) + novo GeoPackage | Não precisa | Motor próprio (novo leitor GPKG sem ArcGIS) |

---

## 3. Prova de conceito — ArcGIS Maps SDK for JavaScript

**Página:** `http://localhost:5173/arcgis.html` (entrada separada; a aplicação principal não carrega o SDK — verificado no build).
**Biblioteca:** `@arcgis/core` 5.2.13 (ESM, sem APIs obsoletas: operadores com prefixo `*Execute`).

| # | Requisito | Resultado (testado no navegador) |
|---|---|---|
| 1 | Abrir mapa ArcGIS | ✔ `MapView` Web Mercator com 23 níveis de zoom |
| — | Satélite / cartográfico / híbrido | ✔ sem chave: Ortos DGT 2021, Satélite DGT 2023 (WMS oficiais), OSM (só teste), híbrido = ortofoto + RRN rotulada. ⚠ Esri World Imagery / Imagery+rótulos / Topographic: implementados, **não testados** — precisam de chave (secção 9) |
| 2 | Rede rodoviária | ✔ RRN em `GeoJSONLayer`, cor por classe, rótulos ≤ 1:150 000 |
| 3 | Selecionar estrada | ✔ clique (hitTest + tolerância de 8 px) ou designação |
| 4 | Mostrar eixo | ✔ eixos principais do motor próprio realçados |
| 5 | Referências PK | ✔ observadas (IndexedDB, só leitura) + calculadas a cada 100 m, marcadas “(calc.)”; aviso se a estrada não tem referências |
| 6 | GPS | ✔ widget Locate + coordenadas, precisão e PK calculado (teste com posição simulada) |
| 7–8 | Linha / polígono | ✔ `SketchViewModel` |
| 9 | Distâncias e áreas | ✔ linha 222,897 m e polígono 17 155,837 m² — **iguais** no RoadMeasure e no ArcGIS (Δ < 1e-6) |
| 10 | Exportar GeoJSON | ✔ RFC 7946 (WGS84) com as medições dos dois motores |
| — | Importar eixos | ✔ GeoPackage (EPSG 4326/4258/3763/3857), GeoJSON (WGS84/PT-TM06), Shapefile ZIP; teste real EN231 em PT-TM06 |
| — | Comparação de motores | ✔ executa no navegador em ~0,5 s |

**Segurança:** a chave `ARCGIS_API_KEY` só existe no servidor (`apps/web/server/arcgisSession.ts`, sem prefixo `VITE_`). O navegador recebe um token de **sessão** de mapa base (≤ 12 h). Testes automáticos confirmam que a chave não aparece em URL, respostas, erros nem código do navegador; o bundle de produção tem 0 ocorrências.

**Problemas encontrados e corrigidos:** mapa base WMS sem níveis de zoom; a vista adotava EPSG:4326 do WMS (medições a 0 m) — fixado Web Mercator; seleção falhava em linhas finas.

**Limitações:** o SDK pesa ~14 MB de JS (só na página experimental); os recursos do SDK (`assetsPath`) vêm do CDN da Esri por omissão; a política de mosaicos do OSM não permite uso intensivo.

---

## 4. Linear Referencing no ArcGIS — o que existe e o que exige licença

Fonte: [Linear Referencing toolbox licensing](https://doc.esri.com/en/arcgis-pro/latest/tool-reference/linear-referencing/linear-referencing-toolbox-licensing.html), [Linear Referencing service (REST)](https://developers.arcgis.com/rest/services-reference/enterprise/linear-referencing-service/), [Get started with ArcGIS Linear Referencing](https://doc.esri.com/en/arcgis-pro/latest/help/data/linear-referencing/get-started-with-arcgis-linear-referencing.html).

| Ferramenta / capacidade | Licença | Usada no estudo |
|---|---|---|
| Create Routes | Pro Basic, Standard, Advanced | Sim |
| Calibrate Routes | Pro Basic+ | Sim |
| Locate Features Along Routes | Pro Basic+ | Sim |
| Make Route Event Layer | Pro Basic+ | Sim |
| Dissolve / Overlay / Transform Route Events | Pro Basic+ | Não |
| Append Calibration Points, Generate Routes, Generate Events, Calculate Route Concurrencies, toolsets de configuração LRS | **Extensão ArcGIS Linear Referencing** (empresarial) | **Não** — sem aprovação |
| Serviço REST de LR (`MapServer/exts/LRServer`) | ArcGIS **Enterprise** + Location Referencing + modelo de dados LRS | **Não** |

**M-values:** Create Routes com `LENGTH` dá M = comprimento acumulado **planar** no sistema da rota (em PT-TM06, 14 ppm a mais do que o geodésico nesta zona); Calibrate Routes (`DISTANCE`) reescala M entre pontos com medida conhecida. No SDK de JavaScript não existem estas ferramentas — só operadores de geometria com M (`locateBetween`, etc.).

---

## 5. Comparação de motores com os mesmos dados

**A** = motor RoadMeasure (`calibrateReferences`, geodésico GRS80).
**B** = ArcGIS **SDK real** (projeção para PT-TM06, `proximity`, `locateBetween`, comprimentos) com as regras documentadas de Create Routes (`LENGTH`) e Calibrate Routes (`DISTANCE`, só interpolação). **Não é uma execução do ArcGIS Pro.**
**B-Pro** = `docs/arcgis/lr_compare_pro.py` sobre as mesmas entradas (`docs/arcgis/entradas/`) — **por executar** (ArcGIS Pro não instalado aqui).

Dados: eixo real da A25 (RRN, troço de 5 km); referências **fictícias de teste** a 3 m do eixo (não são PK oficiais). Resultados completos: `docs/arcgis/comparacao-resultados.json` (gerado pelos testes).

| Aspeto | A — RoadMeasure | B — ArcGIS (SDK + regras Pro) | Diferença |
|---|---|---|---|
| Comprimento do eixo | 5000,00 m (geodésico) | 5000,07 m planar PT-TM06 · 5000,00 m geodésico | 0,07 m (14 ppm), absorvido pela calibração |
| Projeção das referências | afastamento 3,00 m | 3,00 m | 0,000 m |
| PK crescente — PK de 6 pontos | — | — | máx. **0,001 m** |
| PK crescente — posição de 6 PK | — | — | máx. **0,001 m** |
| PK decrescente | — | — | PK 0,001 m · posição 0,002 m |
| Fora do intervalo calibrado | sem PK | sem PK | igual (nenhum extrapola) |
| Mudança de alinhamento (52+000 registado como 53+000) | **deteta** `mudanca-alinhamento` e não calcula PK no troço afetado | calibra com escala 2:1 e devolve PK (ex.: 52 788,63) | ArcGIS produz PK sem aviso |
| Referência fora de sequência (51+000 → 57+000) | **deteta** `fora-de-sequencia` e exclui-a | M não monótono: erros até **4 821 m** no PK e **425 m** na posição; um PK aparece em **3 sítios** | ArcGIS não protege contra erros de introdução |
| Estrada descontínua / rotundas | cadeias e eixos principais separados; refs de lados opostos de uma rotunda **não** formam um troço calibrado (limitação conhecida) | Create Routes junta todas as partes numa rota multiparte, mas o perímetro da rotunda entra em M | nenhum dos dois resolve sem regras próprias |
| Faixas gémeas (A1, A25) | 1 eixo principal + 1 gémeo; PK das duas faixas pelo mesmo eixo | uma rota por ID: as duas faixas somam M | motor próprio mais adequado |

**Estrutura real da RRN** (ver JSON):

| Estrada | Partes | Rotundas | Cadeias | Eixos principais | Gémeos | Maior eixo (km) |
|---|---|---|---|---|---|---|
| A1 | 64 | 0 | 2 | 1 | 1 | 302,8 |
| A25 | 33 | 0 | 2 | 1 | 1 | 198,6 |
| IC2 | 198 | 23 | 94 | 66 | 28 | 30,0 |
| EN1 | 373 | 29 | 193 | 119 | 74 | 12,0 |
| EN10 | 258 | 33 | 150 | 86 | 64 | 17,9 |
| EN125 | 245 | 34 | 159 | 80 | 79 | 7,1 |

**Conclusão:** o ArcGIS **não demonstrou vantagem técnica** no cálculo de PK; é numericamente equivalente e menos seguro. O motor próprio mantém-se. A fragmentação das estradas nacionais em rotundas é o problema real a resolver (no motor próprio — ver secção 10).

---

## 6. Base de dados e arquitetura

| Opção | Papel recomendado |
|---|---|
| **PostgreSQL + PostGIS** (Fase 5) | Fonte de verdade central: estradas, eixos, referências PK e histórico, medições, áreas, sinalização horizontal/vertical, projetos, relatórios |
| **IndexedDB** (atual) | Cópia de trabalho no dispositivo (offline), pacotes de sincronização |
| **ArcGIS Feature Services** | **Não** como armazenamento. No máximo, publicação **derivada e descartável** (vista só de leitura) se um cliente o exigir |
| **ArcGIS Pro** | Ferramenta de escritório para preparar/validar eixos; o resultado entra no RoadMeasure por GeoJSON/GeoPackage |

Regras: (1) cada dado tem um único dono — o RoadMeasure; (2) o ArcGIS nunca guarda o original; (3) **desligar o ArcGIS** = remover a página experimental e a chave: medições, PK e mapas DGT continuam a funcionar (a aplicação principal já não depende do SDK — verificado no build).

---

## 7. Custos e licenciamento

Fontes oficiais: [ArcGIS Location Platform — pricing](https://location.arcgis.com/pricing/), [Basemap Styles service](https://developers.arcgis.com/rest/basemap-styles/), [sessões de mapa base](https://developers.arcgis.com/javascript/latest/tutorials/display-a-map-with-a-basemap-session/). Valores em USD, consultados em 2026-12-11.

### 7.1 Confirmados (página oficial de preços da Location Platform)

| Serviço | Gratuito / mês | Depois |
|---|---|---|
| Subscrição Location Platform | gratuita | — |
| Mosaicos de mapa base | 2 000 000 | 0,15 / 1 000 |
| Sessões de mapa base (≤ 12 h) | 1 000 | 4 / 1 000 |
| Mapas estáticos | 1 000 | 0,90 / 1 000 |
| Geocodificação (não guardada) | 20 000 | 0,50 / 1 000 |
| Geocodificação guardada | — | 4 / 1 000 |
| Rotas | 20 000 | 0,50 / 1 000 |
| Elevação | 50 000 | 1 / 1 000 |
| Armazenamento de entidades | 250 MB | 0,0044 / MB |
| Armazenamento de mosaicos/ficheiros | 250 MB | 0,00012 / MB |
| Largura de banda de consultas/edições | 125 MB | 0,0008 / MB |
| Largura de banda de mosaicos | 25 GB | 0,43 / GB |
| Suporte técnico | — | 2 500 / ano |

### 7.2 Gratuito / sem custo de licença

- **ArcGIS Maps SDK for JavaScript**: biblioteca gratuita; o custo está nos serviços que consome.
- **Mapas DGT (WMS)** e **RRN (IP, CC-BY)**: gratuitos, com atribuição.

### 7.3 Sujeito a orçamento comercial (não confirmado)

| Produto | Observação |
|---|---|
| ArcGIS Pro Basic / Standard / Advanced | As lojas da Esri mostram valores diferentes por região; pedir orçamento ao distribuidor em Portugal |
| ArcGIS Online (Creator, Professional, Professional Plus) e créditos | Idem; cada tipo de utilizador inclui créditos; pacotes extra variam |
| Extensão ArcGIS Linear Referencing, ArcGIS Enterprise | Só por orçamento — **não necessários** |
| Uso comercial / revenda a clientes | A página de preços não define termos de uso comercial — confirmar nos termos da Esri antes de produção |

**Estimativa para o cenário recomendado:** com sessões de mapa base (1 sessão ≈ 1 utilizador/dia de trabalho), 1 000 sessões/mês gratuitas cobrem cerca de 45 utilizadores a 22 dias úteis. Acima disso, 4 USD por cada 1 000 sessões.

---

## 8. Três cenários

| | 1 — Substituir o motor de mapa pelo ArcGIS | 2 — ArcGIS só para cartografia (recomendado) | 3 — ArcGIS cartografia + preparação de dados |
|---|---|---|---|
| Vantagens | Ecossistema único; widgets prontos | Imagens e mapas Esri como opção extra; PK, medições e dados ficam no RoadMeasure; desligável | Tudo do 2 + ArcGIS Pro para limpar/validar eixos antes de importar |
| Desvantagens | Reescrever mapa, PK, medições e camadas já testados; +14 MB de JS; dependência de conta Esri e de CDN | Dois motores de mapa a manter (ou só na página extra) | Licença Pro (orçamento) e um passo manual no escritório |
| Custos | Location Platform + possivelmente Online/Enterprise | Location Platform: 0 até à quota gratuita | Location Platform + ≥ 1 licença Pro Basic (orçamento) |
| Riscos | Alto: regressões; ArcGIS calcula PK com erros sem aviso (secção 5) | Baixo: desligável, sem dados no ArcGIS | Médio: processo externo; garantir que nada vai para produção sem passar no motor próprio |
| Recomendação | **Não** | **Sim, agora** | **Opcional**, se houver licença Pro na equipa |

---

## 9. Ações que dependem do utilizador

1. **Chave Location Platform** (para testar os mapas base Esri): criar conta gratuita em location.arcgis.com, criar uma chave com o privilégio de mapas base e guardá-la em `apps/web/.env.local` como `ARCGIS_API_KEY=…` (nunca no repositório).
2. **ArcGIS Pro** (opcional): executar `docs/arcgis/lr_compare_pro.py` com o Python do Pro e devolver `docs/arcgis/resultados-pro/*.csv` para preencher a coluna B-Pro.
3. **Decisão** sobre o cenário (secção 8). Nenhuma migração foi feita.

---

## 10. Ficheiros, testes e estado

**Novos (nenhum ficheiro do mapa principal ou do motor de PK foi alterado):**
`apps/web/arcgis.html`, `apps/web/src/arcgis/{main.tsx, ArcgisPoc.tsx, pocMap.ts, ImportAxes.tsx}`, `apps/web/src/features/arcgis/{lrArcgis.ts, lrCompare.ts, compareCases.ts, gpkg.ts, axisPrep.ts}`, `apps/web/server/arcgisSession.ts`, `apps/web/.env.example`, `docs/arcgis/{lr_compare_pro.py, comparacao-resultados.json, entradas/*}`.
**Alterados:** `apps/web/vite.config.ts` (segunda entrada + rota do servidor), `apps/web/package.json` (`@arcgis/core`, `sql.js`, `@types/sql.js`).

**Testes:** 122/122 (18 novos: 9 comparação de motores, 4 GeoPackage/eixos, 5 sessão/segurança da chave). Verificação de tipos sem erros. Build de produção com as duas entradas: OK.

**Problemas em aberto:**
- Mapas base Esri não testados (falta chave).
- Script ArcGIS Pro não executado (Pro não instalado).
- Motor próprio: referências separadas por rotundas não formam troço calibrado (EN1 tem 119 eixos principais) — próxima melhoria recomendada, independente do ArcGIS.

**Percentagem:**
- Prova de conceito ArcGIS: **≈ 90 %** (falta testar estilos Esri com chave e executar o script no Pro).
- Integração ArcGIS em produção: **0 %** (não iniciada — aguarda aprovação).
- Projeto RoadMeasure global: **≈ 46 %** (inalterado por este estudo; ver `docs/PK_REFERENCIAS_RELATORIO.md`).
