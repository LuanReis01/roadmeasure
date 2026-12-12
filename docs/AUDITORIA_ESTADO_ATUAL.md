# RoadMeasure — Auditoria do estado atual (Etapa 1)

Data: 2026-12-12 · Método: leitura do código-fonte e dos testes (não só da documentação), execução da bateria de testes.
**Nenhum código foi alterado durante esta auditoria.**

---

## 1. Ambiente e repositório

| Item | Estado verificado |
|---|---|
| Estrutura | Monorepo npm workspaces: `apps/web` (React), `packages/geo` (núcleo geográfico partilhado), `scripts/` (preparação de dados), `docs/` |
| Stack | React 19.3, TypeScript 5.9, Vite 7.3, Tailwind 4, Zustand 5, Dexie 4.4 (IndexedDB), MapLibre GL 5.24, proj4, geographiclib-geodesic, shpjs, @tmcw/togeojson, sql.js |
| Testes | Vitest 5.1 — **122 testes, 11 ficheiros, 122 aprovados, 0 falhados** (executado em 2026-12-12) |
| Verificação de tipos e build | Sem erros; build de produção OK (última execução 2026-12-11) |
| Controlo de versões | **Não existe repositório Git** (Git não instalado). Risco alto: não há histórico nem cópia remota do código |
| Node.js | v22.24 portátil em `%USERPROFILE%\.roadmeasure-tools` |
| Backend / base de dados central / Docker | **Inexistentes** |
| `.gitignore` | Exclui `node_modules`, `dist`, `.cache` (shapefile RRN original, 40 MB), `.env*` |

---

## 2. Funcionalidades — estado real

Legenda: ✅ concluída e testada · 🟡 parcial · ❌ inexistente.

### 2.1 Cartografia (`apps/web/src/map/`)

| Funcionalidade | Estado | Evidência |
|---|---|---|
| Mapa MapLibre GL JS, navegação, zoom, URL com posição | ✅ | `MapView.tsx` |
| Ortofotomapas DGT 2021 e Satélite 2023 (WMS), mapa vetorial OpenFreeMap (OSM), híbrido | ✅ | `basemaps.ts` |
| Rede Rodoviária Nacional (IP, CC-BY) com cor por classe e identificação por clique | ✅ | `rrnLayer.ts`, `IdentifyCard.tsx`, `public/data/rrn.geojson` (11,5 MB) |
| Painel de camadas | ✅ | `features/layers/LayersPanel.tsx` |
| Pesquisa (estrada, PK, coordenadas, localidades via Nominatim) | ✅ | `features/search/` |
| Posição GPS no mapa | ✅ | `gpsLayer.ts` |
| Adaptador cartográfico independente do fornecedor | 🟡 | As **fontes** de mapa são configuração (`basemaps.ts`), mas as camadas (`pkLayer`, `measureLayer`, `gpsLayer`, `rrnLayer`) e o desenho usam a API MapLibre diretamente. A lógica geográfica (`packages/geo`) é independente |
| Mapas offline (cache de mosaicos) | ❌ | Sem service worker |

### 2.2 Motor de referenciação quilométrica — PK (`packages/geo/src/linref.ts`, `pkrefs.ts`, `features/pk/`)

| Funcionalidade | Estado | Evidência |
|---|---|---|
| Projeção de um ponto (GPS) sobre o eixo e distância acumulada | ✅ | `Route.locate`, testes `linref.test.ts` |
| Calibração por referências, interpolação, **sem extrapolação** | ✅ | `calibrateReferences`, testes `pkrefs.test.ts` |
| Marcas PK a cada 100 m | ✅ | `ticks(100)`, `pkLayer.ts` |
| PK **observado**: estrada, PK, coordenadas, sentido, rumo, precisão, data/hora, utilizador (declarado), observações, origem das coordenadas, fonte da leitura (IPKm/marco/outro) | ✅ | `refsModel.ts`, `RegisterRefDialog.tsx` |
| GPS automático + ajuste manual no mapa + coordenadas manuais (WGS84, GMS, PT-TM06) | ✅ | `RegisterRefDialog.tsx`, `coords.ts` |
| Validação: duplicados, contraditórias, fora de sequência, escala incompatível, mudança de alinhamento, sentido, fora do eixo, fora de Portugal | ✅ | `pkrefs.ts` (18 testes) + `apps/web/test/pkrefs.test.ts` (16) |
| Correção com motivo e histórico (revisão +1), validação/rejeição sem apagar | ✅ | `refsDb.ts` |
| PK **calculado** sempre identificado “(calc.)” | ✅ | mapa, ficha, exportações com `tipo` |
| PK **oficial**: só com origem declarada (entidade + referência obrigatórias) para dados importados | ✅ | `PkDataset.classification`, `ImportDialog.tsx` |
| Estradas com faixas separadas (eixo “gémeo”) | ✅ | heurística 80 % / 60 m |
| Referências de lados opostos de uma rotunda | 🟡 | Limitação conhecida: as estradas nacionais estão fragmentadas em rotundas (EN1: 119 eixos principais, 29 rotundas) e uma calibração não atravessa a rotunda |
| Integração com IPKm | ❌ por decisão | Não existe API pública; apenas consulta manual pelo utilizador. Não implementar scraping |

### 2.3 Medições (`packages/geo/src/measure.ts`, `features/measure/`)

| Funcionalidade | Estado | Evidência |
|---|---|---|
| Medição linear: vértices, comprimento geodésico, comprimento por segmento, edição/arrasto/inserção/eliminação de vértices, desfazer/refazer | ✅ | `useDrawing.ts`, `MeasureTool.tsx`, testes `measure.test.ts` |
| Medição de área: fecho, área e perímetro geodésicos, rejeição de polígonos cruzados | ✅ | idem |
| Quantidades: largura da marca, multiplicador, m² pintados | ✅ | `quantities()` em `features/measure/db.ts` |
| Medição entre PK (ao longo do eixo calibrado) | ✅ | `pkEngine.slicePk` |
| Encaixe no eixo da RRN | ✅ | `useDrawing.ts` |
| Vértice a partir da posição GPS atual (“+ Posição GPS”) | ✅ | `MeasureTool.tsx` |
| “Pontos” | 🟡 | Existe como **contagem de pontos** (unidades), **não** como distância entre dois pontos |
| **Medição por dois pontos manuais** (distância direta, pontos arrastáveis) | ❌ | Não existe. O cálculo geodésico necessário (`geodesicDistance`) já existe |
| **Percurso GPS** (gravação contínua a pé/de carro, pausa/retoma, filtros, revisão) | ❌ | `gpsStore.ts` só mantém a **última** posição; nada é gravado de forma contínua |
| Associação a estrada e PK | 🟡 | Campos `road`, `pkStart`, `pkEnd` na medição; sem associação automática para medições desenhadas |
| Associação a projeto | ❌ | Não existem projetos |
| Exportação | 🟡 | GeoJSON (uma ou todas) — falta CSV/KML/PDF/Excel |

### 2.4 Armazenamento local

| Base IndexedDB | Tabelas | Observações |
|---|---|---|
| `roadmeasure-pk` v2 | `datasets`, `markers`, `axes`, `refs`, `refHistory` | UUID, `rev`, `deviceId`, histórico e conflitos — **já preparada para sincronização** |
| `roadmeasure-measure` v1 | `measurements` | UUID, `createdAt/updatedAt`, mas **sem utilizador, sem projeto, sem revisão e sem histórico** |

Migração v1 → v2 da base PK feita sem perda (teste automático).

### 2.5 Importação e exportação

| Formato | Importação | Exportação |
|---|---|---|
| CSV | ✅ PK (referências/marcos) | ✅ referências PK |
| GeoJSON (WGS84 e PT-TM06) | ✅ | ✅ medições, referências, PK calculados |
| KML | ✅ | ❌ |
| Shapefile (ZIP com .prj) | ✅ | ❌ |
| GeoPackage | ✅ (só na página experimental, `features/arcgis/gpkg.ts`) | ❌ |
| Pacote de sincronização PK (JSON) | ✅ | ✅ |
| PDF / Excel | ❌ | ❌ |

### 2.6 Outros

| Área | Estado |
|---|---|
| Projetos, obras, troços | ❌ |
| Contas, autenticação, permissões | ❌ — utilizador **declarado** no dispositivo (`identity.ts`) |
| Sincronização com servidor | ❌ — existe sincronização **por ficheiro** para referências PK |
| PWA instalável / service worker | ❌ |
| Catálogo de sinalização horizontal/vertical | ❌ |
| Fotografias | ❌ |
| Relatórios PDF/Excel | ❌ |
| Backups | ❌ — os dados só existem no IndexedDB de cada navegador |

---

## 3. Módulos reutilizáveis sem alteração

- `packages/geo` inteiro (geodesia, PT-TM06, referenciação linear, calibração, validação, importação PK, índice espacial). Não depende do navegador: **pode correr no servidor** (Node) tal como está.
- `features/pk/refsModel.ts` (modelo + `diff` + regras de fusão) — base da sincronização futura.
- `features/measure/db.ts → quantities()`, `measure()`.
- `fileImport.ts`, `gpkg.ts`, `axisPrep.ts` (importação).
- `gpsStore.ts` (fonte de posições — o percurso GPS será um consumidor novo).

## 4. Módulos que precisam de adaptação (com migração não destrutiva)

| Módulo | Adaptação |
|---|---|
| `features/measure/db.ts` | Acrescentar `projectId`, `userId`, `rev`, `deviceId`, histórico e novo tipo `distancia` / `percurso` (Dexie v2 com `upgrade` que preserva as medições — “Sem projeto”) |
| `features/pk/identity.ts` | Passar de utilizador declarado para utilizador autenticado, mantendo o `deviceId` |
| `features/pk/refsExport.ts` (pacotes) | Reutilizar a lógica de fusão no protocolo de sincronização com o servidor |
| Camadas de mapa | Isolar atrás de uma interface simples **só quando** houver necessidade real de trocar de biblioteca (não justificado agora) |

---

## 5. Dependências que exigem pagamento ou têm licença não livre

| Dependência | Situação | Risco |
|---|---|---|
| `@arcgis/core` 5.2.13 | Licença proprietária Esri (“SEE LICENSE IN LICENSE.md”); declarada em `apps/web/package.json`, usada **só** pela página experimental `/arcgis.html`. A aplicação principal não a carrega (verificado no build) | É uma dependência **de instalação** do projeto, embora não de execução. Recomenda-se isolá-la num pacote separado ou removê-la após a decisão sobre o estudo ArcGIS |
| Mapas base Esri | Só com chave na página experimental; desligados por omissão | Nenhum custo enquanto não houver chave |
| Nominatim público | Gratuito, máx. 1 pedido/s | Adequado para equipa pequena; não serve para uso comercial intensivo |
| OpenFreeMap, DGT WMS | Gratuitos, sem SLA | Disponibilidade |

Todas as restantes dependências são open source (MIT, BSD, Apache-2.0).

## 6. Riscos de compatibilidade

1. **Dados só locais**: limpar o navegador apaga medições e referências; não há backup.
2. **Base de medições sem revisão**: sincronizar sem `rev`/histórico arrisca perder alterações simultâneas — tem de ser migrada antes da sincronização.
3. **Utilizador declarado**: registos existentes têm `user` em texto livre; ao introduzir contas, é preciso mapear para utilizadores reais sem reescrever o histórico.
4. **RRN como ficheiro estático de 11,5 MB** carregado inteiro no arranque; numa base central passa a ser consultada por área.
5. **iOS Safari**: limites de armazenamento e GPS em segundo plano (gravação de percursos com ecrã bloqueado não é garantida).

## 7. Problemas de arquitetura

| Problema | Gravidade | Proposta |
|---|---|---|
| Sem Git | Alta | Criar repositório Git + GitHub privado antes de qualquer etapa estrutural |
| Sem servidor nem fonte central de verdade | Alta (para equipa) | Etapas 3–6 |
| Duas bases IndexedDB com modelos de versão diferentes | Média | Uniformizar `rev` + histórico em todas as entidades sincronizáveis |
| `@arcgis/core` no mesmo pacote da aplicação | Baixa | Isolar/remover após decisão |
| Bundle principal 1,16 MB | Baixa | Divisão de código (já parcial) |
| Camadas acopladas ao MapLibre | Baixa | Manter; abstrair apenas se houver troca |

## 8. Percentagem de conclusão (âmbito novo)

O pedido atual alarga o âmbito (cloud, contas, sincronização central, percurso GPS, medição por pontos, relatórios). A percentagem anterior (≈ 46 %) referia-se ao plano de 7 fases. Recalculada sobre o âmbito novo, só com funcionalidades **implementadas e verificadas**:

| Área | Peso | Concluído | Contributo |
|---|---|---|---|
| Cartografia (MapLibre, DGT, OSM, RRN, pesquisa, camadas) | 10 | 85 % | 8,5 |
| Motor PK e referências | 15 | 90 % | 13,5 |
| Medições linear e área | 10 | 90 % | 9,0 |
| Medição por dois pontos | 4 | 0 % | 0 |
| Percurso GPS | 10 | 5 % | 0,5 |
| Importação/exportação | 5 | 70 % | 3,5 |
| Projetos, utilizadores, permissões | 10 | 0 % | 0 |
| Backend + PostgreSQL/PostGIS | 10 | 0 % | 0 |
| Sincronização com servidor | 8 | 15 % | 1,2 |
| PWA/offline | 5 | 30 % | 1,5 |
| Relatórios PDF/Excel | 6 | 0 % | 0 |
| Catálogo de sinalização | 5 | 0 % | 0 |
| Segurança e backups | 2 | 5 % | 0,1 |
| **Total** | **100** | | **≈ 38 %** |
