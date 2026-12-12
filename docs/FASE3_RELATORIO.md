# Relatório da Fase 3 — Ferramentas de medição

**Data:** 11/12/2026 · **Versão:** v0.3

## Percentagem do projeto concluída

**≈ 42 %** (3 das 7 fases).

## Funcionalidades implementadas

1. **Cálculo geodésico** (`packages/geo/src/measure.ts`): comprimento, área e perímetro no elipsoide WGS84 (Karney / GeographicLib), comprimento de cada segmento, e valores planos em PT-TM06 apenas para comparação (mostrados em % de diferença).
2. **Validação**: polígonos com lados cruzados são rejeitados (não é possível concluir). Linhas com menos de 2 pontos e áreas com menos de 3 também não.
3. **Ferramenta de desenho** (rato e toque): Linha, Área e Pontos (contagem).
   - Clique/toque acrescenta um vértice; numa área, clicar no 1.º ponto fecha e conclui.
   - Arrastar um vértice move-o; clicar ou arrastar um ponto intermédio insere um vértice.
   - Clicar num vértice seleciona-o para o apagar.
   - Desfazer/refazer (botões e Ctrl+Z / Ctrl+Y), Enter conclui, Esc cancela.
   - Comprimento de cada segmento e linha-guia até ao cursor, com o total em tempo real.
   - **Encaixar no eixo**: os pontos colocados a menos de 20 px de uma estrada da rede nacional ficam sobre o eixo oficial da IP.
4. **Quantidades**: largura da marca (linha → m² pintados = comprimento × largura) e multiplicador (ex.: 2 linhas paralelas), com a fórmula visível.
5. **Medição entre PK**: estrada + PK inicial + PK final, medida **ao longo do eixo calibrado** e só dentro do intervalo com dados (sem extrapolação). Guarda a classificação da fonte (Oficial / Não oficial / Manual). Fora dos dados indica os intervalos disponíveis.
6. **Medição por GPS**: com o GPS ligado, "+ Posição GPS" acrescenta a posição atual como vértice. A pior precisão dos pontos fica registada na medição.
7. **Painel Medições** (separador do painel lateral): lista com totais (m, m², un), detalhe editável (nome, largura, multiplicador, observações), origem, comparação PT-TM06, ver no mapa, editar geometria, apagar (com confirmação), exportar GeoJSON (uma medição ou todas).
8. **No mapa**: medições guardadas com rótulo (nome + quantidade); clicar numa seleciona-a e abre o detalhe.
9. **Persistência** em IndexedDB (`roadmeasure-measure`), com identificadores UUID, já preparados para a sincronização da Fase 5.

## Funcionalidades testadas

| Teste | Como | Resultado |
|---|---|---|
| Arco do equador = a·Δλ | Vitest, fórmula fechada | ✅ erro < 1 µm |
| Arco de meridiano de 1° e de 100 m vs integração numérica | Vitest | ✅ erro < 1 mm |
| Área de células de 100 m e 1 km vs fórmula fechada da zona elipsoidal | Vitest | ✅ erro relativo < 1e-4 |
| Retângulo 4 m × 0,5 m → 2,000 m², perímetro 9,000 m | Vitest | ✅ ± 1 mm² |
| Área independente do sentido e do vértice de fecho; perímetro = soma dos lados | Vitest | ✅ |
| Diferença geodésico vs PT-TM06 < 0,1 % (linhas) e < 0,5 % (áreas) | Vitest | ✅ |
| Polígono cruzado rejeitado; côncavo aceite | Vitest + browser | ✅ |
| Troço entre PK: comprimento ao longo do eixo; fora do intervalo → nulo | Vitest | ✅ |
| Quantidades (largura, multiplicador, contagem) e exportação GeoJSON | Vitest | ✅ |
| Área desenhada com cliques reais: 36,99 m × 36,84 m = 1362,72 m² | Browser | ✅ |
| Arrastar vértice (1901,08 m²) e Ctrl+Z (volta a 1362,72 m²) | Browser | ✅ |
| Fechar área clicando no 1.º ponto | Browser | ✅ |
| Encaixe no eixo da EN1 (vértice a 0,000 m do eixo) | Browser | ✅ |
| Largura 0,15 m × 2 → 210,94 m e 31,64 m², rótulo no mapa | Browser | ✅ |
| Entre PK A25 12+000 → 13+350 = 1350,00 m, "Não oficial"; PK 250+000 recusado | Browser (dados de exemplo) | ✅ |
| Contagem de pontos + vértice GPS (± 3,6 m registado) | Browser, **GPS simulado** | ✅ |
| Persistência após recarregar (4 medições) | Browser | ✅ |
| Ecrã de telemóvel 375×812: desenho por toque simples | Browser (emulação) | ✅ |
| Typecheck e build | `npm run typecheck`, `npm run build` | ✅ |

**Testes automáticos: 70 passaram, 0 falharam** (6 ficheiros; +23 nesta fase).

Os dados de teste foram apagados do browser no fim.

## Problemas encontrados

- **Raio de encaixe**: com 12 px, um clique a 3,2 m do eixo não encaixava (o MapLibre usa mosaicos de 512 px, por isso a zoom 18 cada píxel vale 0,23 m). Corrigido para 20 px (≈ 4,6 m a zoom 18).
- **Painel de desenho no telemóvel** tapava os botões de zoom e GPS. Corrigido: no telemóvel o painel fica em baixo.
- **Arrastar vértices com o dedo** não foi testado num telemóvel real (o browser de desenvolvimento só simula toques simples). O código usa os eventos de toque do MapLibre. Falta o teste de campo, que exige HTTPS, tal como o GPS.
- **Decisão técnica**: desenho próprio em vez de Terra Draw (ver `docs/PLANO_TECNICO.md` §2).
- **Bundle**: 1,68 MB (489 kB gzip). A divisão do código continua pendente.
- As medições ainda não estão organizadas em Projeto → Obra → Estrada → Troço (é da Fase 4).

## Ficheiros criados ou modificados

**Criados**
- `packages/geo/src/measure.ts`, `packages/geo/test/measure.test.ts`
- `apps/web/src/features/measure/`: `db.ts`, `measureStore.ts`, `useDrawing.ts`, `MeasureTool.tsx`, `MeasurePanel.tsx`, `exportGeoJSON.ts`
- `apps/web/src/map/measureLayer.ts`, `apps/web/test/measure.test.ts`
- `docs/FASE3_RELATORIO.md`

**Modificados**
- `packages/geo/src/linref.ts` (`Route.slice`, `CalibratedRoute.sliceByPk`), `packages/geo/src/index.ts`
- `apps/web/src/features/pk/pkEngine.ts` (`slicePk`, `rangesFor`)
- `apps/web/src/map/MapView.tsx` (camadas de medição, clique durante o desenho, inspeção só em desenvolvimento)
- `apps/web/src/App.tsx` (separadores Camadas / Medições)
- `docs/PLANO_TECNICO.md`, `README.md`

Nenhuma funcionalidade anterior foi removida.

## Próximas tarefas (Fase 4 — Catálogo de sinalização e organização em projetos)

1. Hierarquia **Projeto → Obra → Estrada → Troço → Medições**, com criação, edição, mudança de projeto ativo e filtros.
2. **Catálogo de sinalização horizontal** (marcas longitudinais, transversais, setas, símbolos, passadeiras, zebrados) com código, designação, cor, largura e espessura por defeito, e unidade de medição (m, m², un).
3. **Catálogo de sinalização vertical** (perigo, regulamentação, indicação, informação…), com código, dimensões, suporte e unidade (un).
4. Associar cada medição a um elemento do catálogo: a largura e a unidade vêm do catálogo, e a quantidade é calculada automaticamente.
5. Fotografias por medição (câmara do telemóvel), guardadas localmente.
6. Resumo de quantidades por projeto/troço e por elemento do catálogo.

## Critérios de aceitação da Fase 4

- Todas as medições pertencem a um troço de uma estrada de uma obra de um projeto; as medições já existentes são migradas para um projeto "Sem projeto", sem perda de dados.
- O catálogo é editável e a origem de cada código está indicada. Os códigos do Regulamento de Sinalização do Trânsito são confirmados antes de serem apresentados como oficiais; os não confirmados ficam marcados como tal.
- Ao escolher um elemento do catálogo, a unidade e a largura por defeito aplicam-se automaticamente, e a quantidade calculada coincide com testes automáticos.
- O resumo por projeto/troço soma corretamente (teste automático) e as fotografias persistem após recarregar.
- Todos os testes anteriores continuam a passar e o build é válido.
