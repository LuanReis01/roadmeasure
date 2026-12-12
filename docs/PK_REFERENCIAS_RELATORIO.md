# Sistema próprio de registo e calibração de PK — Relatório (v0.3.1)

**Data:** 11/12/2026 · **Estado:** implementado e testado, **a aguardar validação**. A Fase 4 não foi iniciada.

**Conclusão global do projeto: ≈ 46 %** (Fase 3 ≈ 42 % + sistema de referências PK; as Fases 4–7 — sinalização, relatórios, servidor/sincronização/offline completo e autenticação — estão por fazer).

---

## 1. Fluxo de trabalho

1. No local, o utilizador consulta o PK na app **IPKm** (ou num marco quilométrico).
2. No RoadMeasure carrega em **◆ Registar referência PK** (botão permanente no mapa; também disponível na ficha de identificação e no painel GPS).
3. A janela preenche a posição pelo GPS (com precisão e rumo). A posição pode ser **ajustada no mapa** (arrastar o marcador ◆ ou "Escolher no mapa") ou **introduzida à mão** (WGS84, GMS ou PT-TM06). A estrada é sugerida pela RRN. Data/hora são automáticas.
4. **Resumo antes de confirmar** — todos os dados + verificações automáticas (distância ao eixo, PK já calculado no local, problemas detetados).
5. A referência fica guardada como **"por validar"** na base própria e disponível em **todos os projetos**.

**Não existe integração com a IPKm**: nenhuma API privada, extração automática ou leitura de dados da app. A IPKm é apenas consultada pelo utilizador.

## 2. Funcionalidades implementadas

| Requisito | Implementação |
|---|---|
| Janela de registo (estrada, PK, GPS + sentido, precisão, data/hora, utilizador, observações, "PK lido em") | `RegisterRefDialog.tsx`, `refUiStore.ts`, `RegisterRefButton.tsx` |
| Base central de referências (id, estrada, PK, lat/lon, precisão, sentido, data, utilizador, notas, estado) | IndexedDB `roadmeasure-pk` **v2** (`refs`, `refHistory`) — `refsDb.ts`, `refsModel.ts` |
| Consulta, pesquisa por estrada e intervalo de PK | Separador **PK** (`PkRefsPanel.tsx`) + "Consultar PK calculado" |
| Edição/correção com histórico | `updateReference` — motivo obrigatório, revisão +1, registo "de → para" |
| Validação / rejeição / reposição | `setReferenceStatus` — **sem função de apagar**; rejeição exige motivo |
| Exportação / importação | CSV, GeoJSON (referências filtradas), GeoJSON dos PK **calculados**; importação CSV/GeoJSON/KML/Shapefile como referências |
| Sincronização entre utilizadores | Pacote JSON (`exportPackage`/`importPackage`), fusão pelo histórico, conflitos para decisão (`resolveConflict`) |
| PK intermédios a cada 100 m | `calibrateReferences` (`packages/geo/src/pkrefs.ts`) sobre `linref.ts` (projeção, distância acumulada, interpolação), troço a troço |
| Sem extrapolação | Fora do intervalo entre referências: sem valor; a ficha indica os intervalos disponíveis |
| Controlo de qualidade | duplicadas, contraditórias, fora do eixo/longe do eixo, fora de sequência, PK incompatível com a distância, mudança de alinhamento (troço não interpolado), sentido incoerente com o rumo GPS, estrada inexistente, PK inválido, fora de Portugal. **Nunca substitui automaticamente**: avisa e pede validação |
| Distinção observado / calculado | Mapa: ◆ círculo grande (cor = estado) vs. ponto pequeno com rótulo "(calc.)"; linha de calibração colorida pela qualidade (tracejado vermelho = não interpolado). Ficha: emblema "PK CALCULADO" |
| Ficha de um PK | estrada, valor, coordenadas, tipo, qualidade da calibração, referências usadas (com datas), distância à referência observada mais próxima |
| Painel de gestão | utilizador, contagens, **cobertura por estrada** (n.º refs, usadas, calibrado, sem calibração, %, com problemas), espaçamentos, troços calculados, troços sem calibração (com "ver"), filtros, lista com detalhe + histórico, exportar/importar/sincronizar |
| Faixas separadas | eixo "gémeo" da faixa oposta detetado; referências em qualquer faixa calibram a mesma quilometragem; PK disponível nas duas faixas (até 60 m) |
| Migração v0.2 | as antigas "referências manuais" foram convertidas em referências observadas **por validar**, com entrada no histórico (nada perdido) |

Módulos reutilizados da Fase 2 (sem reconstrução): `linref.ts`, importação (`fileImport.ts`, `ImportDialog.tsx`), camada PK (`pkLayer.ts`), GPS (`gpsStore.ts`), IndexedDB (`db.ts`), motor (`pkEngine.ts`, alargado). Removidas apenas as funções de "referência manual" (`addManualReference`, `deleteMarker`), substituídas pela base de referências — justificação: permitiam apagar referências sem histórico, contrário ao requisito.

## 3. Ficheiros

**Criados**
- `packages/geo/src/pkrefs.ts` — validação + calibração + cobertura + eixos gémeos
- `packages/geo/test/pkrefs.test.ts` (18 testes)
- `apps/web/src/features/pk/refsModel.ts`, `refsDb.ts`, `identity.ts`, `refUiStore.ts`, `refsExport.ts`
- `apps/web/src/features/pk/RegisterRefDialog.tsx`, `RegisterRefButton.tsx`, `RefDetail.tsx`, `PkRefsPanel.tsx`
- `apps/web/test/pkrefs.test.ts` (16 testes), `apps/web/test/browser-env.ts`
- `docs/PK_REFERENCIAS_RELATORIO.md`

**Modificados**
- `packages/geo/src/linref.ts` (qualidade `observado`), `packages/geo/src/index.ts`
- `apps/web/src/features/pk/db.ts` (v2 + migração), `pkEngine.ts`, `pkStore.ts`, `PkInfo.tsx`, `IdentifyCard.tsx`, `ImportDialog.tsx`, `PkPanel.tsx`
- `apps/web/src/map/pkLayer.ts`, `MapView.tsx`, `apps/web/src/store/mapStore.ts`, `apps/web/src/components/StatusBar.tsx`, `apps/web/src/features/gps/GpsControl.tsx`, `apps/web/src/App.tsx`
- `apps/web/package.json` (devDependency `fake-indexeddb`, só para testes)
- `README.md`, `docs/INTEGRACOES.md` (§6 IPKm, §8, nova §10 pacote de sincronização), `docs/PLANO_TECNICO.md` (§5)

## 4. Testes

`npx tsc` (geo + web): **sem erros**. `npx vitest run`: **104 / 104 passam** (70 anteriores + 34 novos). Nenhum teste falhado. Todos os dados de teste são **fictícios** (estrada inventada "A99"; utilizadores "Utilizador A/B (teste)").

Testes novos (resumo — lista completa em `vitest --reporter=verbose`):

| Pedido | Teste |
|---|---|
| Registo por GPS | grava PK, posição, precisão, utilizador, data, estado "por validar" + histórico "criada" |
| Coordenadas manuais | origem "manual", sem precisão |
| Correção | motivo obrigatório, revisão +1, histórico "de → para" |
| Persistência após reabrir | fechar e reabrir a base: dados e histórico intactos; migração v1 → v2 |
| Cálculo intermédio | A99 12+000 e 13+000 → 11 PK; 12+500 a meio (erro < 0,5 m) |
| PK crescente e decrescente | ambos os sentidos de digitalização |
| Referências incompatíveis | escala 0,7 → não interpolado; escala 0,9 → aviso; mudança de alinhamento → 2 troços |
| Duplicadas | assinalada e não usada |
| Sincronização entre utilizadores | avanço sem conflito; pacote antigo não desfaz correção; alterações simultâneas → conflito e resolução; reimportação não duplica; ficheiro inválido recusado |
| Funcionamento offline | os testes da base correm sem rede (IndexedDB em memória) |
| Outros | sem extrapolação, faixas separadas, contraditórias, validada prevalece, fora de sequência, fora do eixo, estrada inexistente, fora de Portugal, sentido vs. rumo, rejeitadas ignoradas mas guardadas |

## 5. Demonstração no browser (dados fictícios marcados "TESTE", depois apagados)

1. **Registo por GPS** (posição simulada na A25): a janela preencheu posição (± 4 m) e estrada A25. Resumo: 2,0 m do eixo, "sem problemas". Guardada como "A25 PK 12+000 (por validar)".
2. **Registo com coordenadas manuais**: 13+000 em `40.6232039, -7.9124524` → 0,0 m do eixo.
3. **Cálculo**: surgiram **11 PK calculados (12+000 … 13+000)**, qualidade "boa", 0 problemas — o exemplo do pedido.
4. **Ficha de um PK calculado** (clique em 12+500): "PK CALCULADO", interpolado entre referências observadas, calibração Boa, entre ◆ 12+000 e ◆ 13+000 (com datas), **referência mais próxima a 504 m** (◆ 12+000, utilizador, data).
5. **Persistência**: após recarregar a página, as referências e o cálculo mantiveram-se.
6. **Controlo de qualidade**: duplicada 12+002 assinalada e excluída; 15+000 a 1 km de 13+000 → "escala 2,00, troço não interpolado até validar" (tracejado vermelho no mapa).
7. **Correção na interface**: 15+000 → 14+000 com motivo → troço calibrado passou a 12+000 → 14+000 (21 PK); histórico mostra "pk: 15000 → 14000".
8. **Validação** (12+000) e **rejeição** da duplicada com motivo: as 4 referências continuam guardadas; problemas desaparecem.
9. **Sincronização**: pacote do "Utilizador B" (nova 13+500 + alteração da 13+000) importado enquanto A alterava a 13+000 → 1 nova, **1 conflito** (versão local mantida, recebida pendente); reimportação sem duplicados; conflito resolvido na ficha com "Usar a recebida" (histórico "conflito-resolvido" com os campos alterados).
10. **Rede**: durante registo, cálculo, correção e sincronização todos os pedidos foram ao próprio servidor (`localhost`); nenhuma chamada a serviços externos. Os mosaicos do mapa continuam a precisar de rede.

## 6. Problemas encontrados e corrigidos

| Problema | Correção |
|---|---|
| Marcador ◆ de ajuste aparecia deslocado: a propriedade CSS `rotate` (Tailwind 4) é aplicada antes do `transform` com que o MapLibre posiciona o marcador e rodava a translação | rotação num elemento interior |
| `validateInput` aceitava coordenadas fora de Portugal (detetado por teste) | limites de Portugal (Continente, Açores, Madeira) |
| Autoestradas com faixas separadas: a RRN tem um eixo por faixa → extensão contada a dobrar (cobertura A25 0,25 % em vez de 0,51 %) e a faixa oposta sem PK com raio de clique pequeno | eixos "gémeos" (≥ 80 % dos pontos a ≤ 60 m) e tolerância de 60 m para rotas da mesma estrada |
| Precisão GPS anterior mantinha-se ao introduzir coordenadas manuais | campo limpo quando a posição não tem precisão conhecida |
| Corrigir só o PK alterava lat/lon/origem (arredondamento a 7 casas decimais) | só conta como deslocada para além de ~2 cm |
| Rótulos de km calculados não diziam "calculado" | sufixo "(calc.)" |
| Mensagem "PK indisponível" fora da rede e textos antigos ("Definir PK de referência aqui") | mensagens por estrada e textos atualizados |

## 7. Limitações (assumidas)

- **Sincronização por ficheiro**, sem servidor: a troca automática entre utilizadores autorizados exige o servidor/PostGIS e a autenticação (Fase 5).
- **Utilizador declarado** neste dispositivo (sem autenticação até à Fase 5); o registo identifica também o dispositivo.
- **Rejeição** pede o motivo numa caixa de diálogo do browser (`prompt`); na demonstração foi acionada pela mesma função da camada de dados.
- **Faixas gémeas**: heurística (80 % / 60 m); eixos com separador mais largo ou parcialmente duplicados continuam a ser tratados como eixos distintos.
- **Offline completo** (abrir a app sem rede, mosaicos em cache) depende da PWA/service worker — Fase 5. Registo, cálculo e base já funcionam localmente.
- Ajuste de 504 m (e não 500 m) no exemplo: a distância é medida ao longo do eixo principal, cujo comprimento entre as duas referências é 1008 m — a calibração absorve a diferença (escala 0,992, "boa").
- Teste de campo em telemóvel com GPS real ainda por fazer.

## 8. Critérios de aceitação

| # | Critério | Estado |
|---|---|---|
| 1 | Registar um PK observado através do GPS | ✅ (posição simulada no browser + teste automático; falta teste de campo) |
| 2 | Guardado permanentemente | ✅ IndexedDB, persistência após recarregar/reabrir |
| 3 | Reutilizável em diferentes projetos | ✅ base única, independente de projeto |
| 4 | Calcular PK intermédios | ✅ 11 valores no exemplo 12+000/13+000; sem extrapolação |
| 5 | Diferenciar observados e calculados | ✅ símbolos, rótulos "(calc.)", emblemas, exportações com `tipo` |
| 6 | Corrigir e exportar | ✅ correção com histórico; CSV/GeoJSON/pacote |
| 7 | Todos os testes aprovados | ✅ 104/104 |

**Próximo passo:** validação por parte do cliente. Só depois avançar para a Fase 4.
