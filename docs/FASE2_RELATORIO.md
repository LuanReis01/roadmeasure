# Relatório da Fase 2 — Pontos quilométricos (PK) e GPS

**Data:** 11/12/2026 · **Versão:** v0.2

## Percentagem do projeto concluída

**≈ 28 %** (Fase 1 ≈ 14 % + Fase 2 ≈ 14 %, das 7 fases).

## Funcionalidades implementadas

1. **Referenciação linear** (`packages/geo/src/linref.ts`): projeção de um ponto sobre o eixo real da estrada (geodésica WGS84, Karney), com distância ao longo do eixo, afastamento e lado. O PK é calculado ao longo da geometria, nunca pela distância em linha reta ao marco mais próximo.
2. **Calibração por marcos**: liga os troços da RRN em eixos contínuos, projeta os marcos, descarta marcos fora de ordem (subsequência monótona mais longa) e avisa quando a escala entre marcos se afasta de 1 (±10 %). Funciona em sentido crescente ou decrescente.
3. **Marcas de PK a cada 100 m** ao longo dos eixos calibrados, com o km inteiro destacado e etiquetado ("A25 — PK 12+000"). Zoom mínimo configurável (12–16). Só são geradas dentro do intervalo entre marcos; **sem dados não aparece nenhuma marca**.
4. **Importação de dados de PK**: CSV, GeoJSON, KML, Shapefile (ZIP); WGS84 ou PT-TM06; marcos ou eixos; correspondência de campos, unidade de PK, pré-visualização com erros por linha. Cada conjunto é classificado como Oficial (exige entidade e referência da autorização), Não oficial ou Manual. Os dados ficam em IndexedDB e podem ser ativados, desativados ou apagados.
5. **Referências manuais**: clicar numa estrada → "Definir PK de referência aqui" (ex.: valor lido num marco no terreno). Ficam classificadas como Manual; com 2 ou mais na mesma estrada a app calcula PK.
6. **Identificação ao clicar**: estrada oficial (IP), PK com classificação da fonte, sentido crescente, afastamento ao eixo, distância ao marco de referência, aviso de estimativa (quando fora do intervalo entre marcos) e coordenadas WGS84/DMS/PT-TM06. Sem dados: "PK indisponível".
7. **Pesquisa por PK**: "A25 PK 12+350", "A1 100+250", "EN1 km 201,5". Sem dados, a mensagem diz que não há PK para essa estrada ou indica os intervalos disponíveis.
8. **Barra de estado**: estrada e PK sob o cursor (cor da classificação) e precisão do GPS.
9. **GPS em tempo real**: botão no mapa; painel com coordenadas (3 formatos), precisão, velocidade (km/h), rumo, altitude, data/hora, idade da posição, nº de atualizações, qualidade do sinal (bom ≤ 5 m, razoável ≤ 15 m, fraco ≤ 50 m, mau, desatualizado > 15 s), estrada e PK atuais. Inclui círculo de precisão e seta de rumo no mapa, e modo seguir/navegação livre (arrastar o mapa desliga o seguimento). Mensagens próprias para permissão negada, ausência de HTTPS e browser sem suporte.

## Funcionalidades testadas

| Teste | Como | Resultado |
|---|---|---|
| Cálculos geodésicos, projeção, calibração, marcas a 100 m, índice espacial, formatos de PK, CSV, deteção de campos | Vitest (`packages/geo/test`, `apps/web/test`) | ✅ |
| Importação CSV (199 marcos) | Browser | ✅ 199/199 usados, 1 eixo calibrado |
| Importação GeoJSON (199 marcos) | Browser | ✅ |
| Importação KML, GeoJSON PT-TM06, rejeição de ficheiros inválidos | Vitest | ✅ |
| "Oficial" sem entidade/autorização bloqueia a importação | Browser | ✅ botão desativado |
| Marcas a cada 100 m visíveis (12+100 … 12+600) e km a zoom 14 | Browser | ✅ |
| Pesquisa "A25 PK 12+350" → posição, ficha "Não oficial" | Browser | ✅ |
| Barra de estado sobre a marca 12+000 → "A25 11+996" (marca a 4 m do cursor) | Browser | ✅ |
| Referências manuais na EN1 (2 pontos) → marcas 200+900 e 201+000 | Browser | ✅ |
| Sem dados → "PK indisponível — sem dados de PK para a EN1" | Browser | ✅ |
| Persistência após recarregar (1 conjunto, 199 marcos) | Browser | ✅ |
| Apagar conjunto | Browser | ✅ |
| GPS: painel, estrada A25, PK 12+410, seguir | Browser com **posição simulada** | ✅ |
| Typecheck, build de produção | `npm run typecheck`, `npm run build` | ✅ |

**Testes automáticos: 47 passaram, 0 falharam** (4 ficheiros).

Os dados de teste foram apagados do browser no fim da verificação.

## Problemas encontrados

- **Não existem dados oficiais de PK acessíveis.** A RRN da IP não tem PK nem valores M, e o IPKm não tem API pública. Os PK só aparecem depois de importar dados autorizados ou de criar referências manuais. **É necessário o pedido formal à IP** (ver `docs/INTEGRACOES.md` §6).
- **GPS não testado no terreno.** O browser de desenvolvimento não tem GPS. Foi testado com posições simuladas. Falta um teste num telemóvel, que exige HTTPS (Fase 5/deploy, ou um túnel HTTPS).
- **Importação de Shapefile (ZIP)**: implementada com `shpjs`, mas ainda sem teste com um ficheiro real. Tem de ser testada antes de ser dada como concluída.
- **Ramos de ligação** sobrepostos à estrada principal: num nó, o clique pode identificar o ramo ("Acessos") em vez da estrada. A identificação escolhe o eixo mais próximo.
- **Tamanho do bundle**: 1,5 MB (aviso do Vite). Será dividido (`import()` dinâmico do importador e do motor de PK) na fase de otimização.
- Os ficheiros de exemplo são **fictícios** (o 0+000 está numa extremidade arbitrária da A25) e estão marcados "EXEMPLO-NAO-OFICIAL" no nome e em cada registo.

## Ficheiros criados ou modificados

**Criados**
- `packages/geo/src/linref.ts`, `spatialIndex.ts`, `pk.ts`, `pkio.ts`
- `packages/geo/test/linref.test.ts`, `pkio.test.ts`; `apps/web/test/fileImport.test.ts`
- `apps/web/src/features/pk/`: `db.ts`, `pkEngine.ts`, `pkStore.ts`, `rrnData.ts`, `fileImport.ts`, `ImportDialog.tsx`, `IdentifyCard.tsx`, `PkInfo.tsx`, `PkPanel.tsx`
- `apps/web/src/features/gps/`: `gpsStore.ts`, `GpsControl.tsx`
- `apps/web/src/map/pkLayer.ts`, `gpsLayer.ts`; `apps/web/src/types/shpjs.d.ts`
- `scripts/build-pk-sample.mjs`; `docs/exemplos/pk-EXEMPLO-NAO-OFICIAL-A25.{csv,geojson,kml}`
- `docs/FASE2_RELATORIO.md`

**Modificados**
- `packages/geo/src/index.ts`, `apps/web/package.json`, `package.json`
- `apps/web/src/App.tsx`, `map/MapView.tsx`, `store/mapStore.ts`, `components/StatusBar.tsx`
- `features/search/searchService.ts`, `SearchBox.tsx`, `features/layers/LayersPanel.tsx`
- `docs/INTEGRACOES.md`, `README.md`

**Removido**
- `features/layers/RoadInfoCard.tsx` (substituído por `IdentifyCard.tsx`, que mantém toda a informação anterior e acrescenta PK)

## Próximas tarefas (Fase 3 — Ferramentas de medição)

1. Desenho de linhas e polígonos no mapa (adicionar, mover e apagar vértices; desfazer/refazer; encaixe opcional ao eixo da estrada).
2. Comprimento e área geodésicos (Karney), com perímetro, e cálculo em PT-TM06 para comparação.
3. Medição "entre PK" ao longo do eixo (ex.: A25 12+000 → 13+350), quando existam dados de PK.
4. Largura de faixa/marca, contagem de elementos, e quantidades (m, m², un.).
5. Painel de medições com lista, edição, rótulos no mapa e exportação provisória GeoJSON.
6. Medição a partir da posição GPS (registar pontos ao caminhar).

## Critérios de aceitação da Fase 3

- Testes automáticos de comprimento e área com valores de referência (GeographicLib / polígonos conhecidos): erro < 0,1 % ou < 1 cm em linhas, < 0,5 % em áreas pequenas; polígonos auto-intersectados rejeitados.
- Desenho funciona com rato e toque (telemóvel), com desfazer/refazer.
- Os valores mostrados no mapa coincidem com os do painel e com os testes.
- Medição entre PK só disponível com dados de PK, e indica a classificação da fonte.
- Medições persistem após recarregar (IndexedDB).
- Todos os testes anteriores continuam a passar e o build é válido.
