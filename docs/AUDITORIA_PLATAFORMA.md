# RoadMeasure — Auditoria técnica para a plataforma profissional (Fase 1) e plano (Fase 2)

Data: 2026-12-15 · Versão auditada: v0.11.0 (≈ 17 000 linhas, 254 testes automáticos) · **Nenhum código foi alterado nesta fase.**

Classificação: ✅ implementada e adequada · 🟡 implementada, precisa de melhorias · 🟠 parcial · ❌ não implementada · ➖ não aplicável.
"Adequada" significa verificada no código e coberta por testes. Nada aqui está validado em campo: o teste de campo nunca foi feito.

---

## 1. Inventário por área

### 1.1 Aquisição GPS (§3.1 do pedido) — `features/gps/gpsStore.ts`, `GpsControl.tsx`

| Requisito | Estado | Observações |
|---|---|---|
| Melhor precisão disponível | ✅ | `enableHighAccuracy: true`. |
| Evitar posições antigas | 🟡 | `maximumAge: 0` está correto, mas uma posição com `timestamp` antigo (ex.: entregue ao retomar do segundo plano) **é aceite sem verificação de idade**. |
| Posições desatualizadas | 🟡 | Só a etiqueta "desatualizado" (> 15 s) no painel; **não entra no filtro** do percurso. |
| Precisão declarada | ✅ | Guardada em cada ponto e mostrada como "± X m". |
| Hora, velocidade, rumo, altitude | ✅ | Guardados em cada ponto (`RawFix`). Falta a precisão da altitude e da velocidade. |
| Perda de sinal | ✅ | `gapTime` → lacuna, que não é contada por omissão. |
| Saltos GPS | ✅ | Velocidade implícita > `maxSpeed`, com confirmação por 3 posições coerentes. |
| Instabilidade | ❌ | Não há medida de estabilidade (dispersão, variação da precisão). |
| Coordenadas inválidas | 🟠 | Precisão NaN é rejeitada ("impreciso"); **lat/lon NaN, fora de gama ou 0,0 não são verificadas**. |
| Permissões e serviço indisponível | ✅ | Estados `denied`, `unavailable`, `timeout`, `insecure`, `unsupported`. |
| Aquisição independente do mapa | ✅ | A subscrição ao `gpsStore` grava cada posição; o mapa é só mais um ouvinte. A gravação no IndexedDB é feita numa fila ordenada. |

### 1.2 Qualidade do sinal (§3.2)

| Requisito | Estado | Observações |
|---|---|---|
| Indicador de qualidade | 🟡 | `signalQuality()` usa só a precisão declarada e a idade. Chama **"bom" a ≤ 5 m declarados**, o que pode passar a ideia de erro real comprovado. |
| Estabilidade, frequência, coerência | ❌ | Não calculadas. |
| Aviso "não adequado a medições profissionais" | ❌ | Não existe. |

### 1.3 Filtragem (§3.3) — `packages/geo/src/track.ts` (`TrackFilter`, `TRACK_PRESETS`, `filterTrack`)

| Requisito | Estado | Observações |
|---|---|---|
| Saltos, duplicados, imprecisos, perda de sinal | ✅ | 16 testes. |
| Parado / deriva | 🟡 | Só funciona se o aparelho der velocidade (< 0,3 m/s). Sem velocidade, a deriva parada só é travada pela regra "próximo" (metade da precisão). **Parado durante muito tempo com precisão de 3–5 m acumula distância falsa.** |
| Adaptativa (parado, a pé, lento, veículo, curvas, urbano) | ❌ | Dois perfis fixos (a pé / de carro), escolhidos pelo utilizador. |
| Preservar curvas | 🟡 | A regra "próximo" usa max(distância mínima, precisão/2): a pé com precisão de 15 m, aceita no máximo um ponto a cada 7,5 m e **corta curvas apertadas**. Não há teste com curvas. |
| Critérios estatísticos | ❌ | Só limiares fixos. |
| Trajetos de baixa confiabilidade | ❌ | Não há classificação do percurso. |

### 1.4 Preservação dos dados originais (§3.4)

| Camada | Estado | Onde |
|---|---|---|
| Posições originais | ✅ | `trackPoints`: todas as posições, nunca apagadas. |
| Aceites / rejeitadas com motivo | ✅ | `status`, `reason`. |
| Corrigidas manualmente | ✅ | `manual` + `orig` (a posição recebida fica guardada). |
| Geometria processada / final | 🟡 | É recalculada (`buildTrackGeometry`) e a medição guarda a final. Não há versões nem registo de **quem e quando** editou pontos: as edições manuais não entram no histórico. |
| Consulta pelo utilizador | 🟡 | A revisão mostra aceites e rejeitados no mapa. Não há exportação das 3 camadas lado a lado. |

### 1.5 Gravação de trajetos (§4) — `track/trackDb.ts` (`TrackSession`), `trackStore.ts`

| Requisito | Estado | Observações |
|---|---|---|
| Iniciar, pausar, retomar, terminar, descartar | ✅ | Descartar só muda o estado; nada é apagado. |
| Recuperação após fecho | ✅ | Ao reabrir, propõe retomar; reconstrói o filtro a partir dos pontos. |
| Segmentos sem sinal não unidos | ✅ | Lacunas e pausas são quebras na geometria. |
| Gravação adaptativa (densidade em curvas) | ➖/🟡 | Na web todas as posições são guardadas. A densidade depende do aparelho (≈ 1 Hz). O filtro é que pode reduzir pontos em curvas (ver 1.3). |
| Ecrã bloqueado / segundo plano | ❌ | **Na web a gravação para** quando o ecrã bloqueia ou o navegador vai para segundo plano (sobretudo iOS). O Wake Lock só impede o ecrã de apagar, e **não é readquirido ao voltar** ao separador (falta `visibilitychange`). As lacunas resultantes ficam marcadas como "lacuna" (correto). |
| App nativa (Capacitor) | ❌ | Não existe. É a única forma de ter GPS em segundo plano real. |

### 1.6 Modos de medição (§5)

| Modo | Estado | Observações |
|---|---|---|
| Linha reta (2 pontos) | ✅ | `distancia`, geodésica. Pontos editáveis. |
| Seguindo a estrada | 🟡 | Funciona (grafo da RRN, Web Worker, 9 testes). Mas é **guardada como "linha" com origem "desenho"**: a origem "percurso calculado" só aparece no nome e nas notas. **Tem de ter origem própria**, para não se confundir com desenho manual nem com GPS. |
| Percurso GPS | ✅ | Origem `gps`, ligada ao percurso (`trackId`). |

### 1.7 Map matching (§6)

❌ Não implementado. O grafo da RRN (`roadRoute.ts`) e o índice espacial já existem e podem servir de base a uma geometria **derivada** (nunca substitui a original).

### 1.8 PK (§7, §11) — `pkrefs.ts`, `linref.ts`, `pkEngine.ts`, `features/pk/*`

| Requisito | Estado | Observações |
|---|---|---|
| Observado / calculado / não oficial / oficial / manual | ✅ | Classificação em todo o lado; o calculado nunca é extrapolado. |
| Campos (valor, coordenadas, data, precisão, origem, estrada, sentido, notas) | ✅ | `PkReference`. |
| Evidência fotográfica | ❌ | Não existe (depende do módulo de fotografias). |
| Deteção de inconsistências | ✅ | Duplicada, fora de sequência, PK incompatível, longe do eixo, contraditória, etc. |
| Revisão e correção com histórico | ✅ | Com motivo; nada é apagado. |
| PK inicial/final, distância entre PK, localizar por PK | ✅ | `slicePk`, `findPk`, medição entre PK. |
| Sentido crescente/decrescente | ✅ | |
| Elementos entre dois PK, relatório por intervalo | ❌ | Não há elementos (inventário). |
| Avisos de descontinuidade | 🟡 | Troços "interrompidos" e qualidade por troço; aviso no relatório por intervalo ainda não existe. |

### 1.9 Fotografias (§8) — ❌ não implementado

Na base central já existem a tabela `rm.files` (sem uso) e o Storage (usado para os ficheiros GPS brutos). Não há captura, metadados nem associação.

### 1.10 Inventário de elementos (§9) — ❌ não implementado

Na base central existe a tabela `rm.sign_catalog` (vazia, sem interface). O catálogo oficial está pendente do cliente.

### 1.11 Levantamentos / camadas (§10) — 🟠 parcial (→ resolvido na E8 e na E9)

"Projetos" fazem de levantamento: nome, papéis, partilha, eliminar/repor, mudar o nome. **Faltam:** descrição, estrada/zona, datas, responsável, equipa, tipo, estado. Também não há camadas por levantamento no mapa nem associação de um elemento a vários levantamentos.

### 1.12 Histórico (§12)

| Objeto | Estado |
|---|---|
| Medições | ✅ (`history`: ação, revisão, alterações de/para, motivo, utilizador, dispositivo; no servidor por gatilho) |
| Referências PK | ✅ |
| Projetos / membros | ✅ (servidor) |
| Edições manuais de pontos GPS | ❌ (só a marca no ponto) |
| Exportações / relatórios | ❌ (a tabela `rm.reports` existe, sem uso) |
| Fotografias / elementos | ➖ (não existem) |

### 1.13 Trabalho sem rede (§13)

| Requisito | Estado | Observações |
|---|---|---|
| Aplicação sem rede | ✅ | Service worker; verificado no navegador (falta no telemóvel). |
| Mapa/imagem já vistos | ✅ | Cache com limite de 2 500 mosaicos de cada tipo. |
| Dados locais, pendentes, sincronizados | ✅ | Fila com estados e conflitos explícitos. |
| **Pacotes por zona/estrada** | ❌ | Não há preparação prévia. A RRN inteira já fica no dispositivo; o mapa e as ortofotos só ficam se a zona já tiver sido vista. |

### 1.14 Qualidade das medições (§15) — 🟠 parcial

Há a pior precisão GPS por medição, contagens de pontos aceites e rejeitados na revisão e a qualidade da calibração PK por troço. **Não há indicador de qualidade da medição** com motivos verificáveis.

### 1.15 Relatórios e exportação (§16)

| Requisito | Estado |
|---|---|
| PDF com projeto, utilizador, data, unidades, mapa, legenda, escala, método geodésico | ✅ |
| Excel (XLSX) com origem, precisão GPS, autor, revisão | ✅ |
| GeoJSON das medições; CSV/GeoJSON das referências PK | ✅ |
| CSV das medições | 🟡 (há XLSX; CSV é trivial) |
| Qualidade GPS detalhada (pontos usados/rejeitados, interrupções) no relatório | ❌ |
| Relatório por estrada / intervalo de PK / categoria / período / estado | 🟠 (por projeto, com totais por estrada) |
| Fotografias e elementos no relatório | ❌ |
| GeoPackage | 🟡 (existe leitura/escrita para o estudo ArcGIS em `features/arcgis/gpkg.ts`, não ligada às exportações) |

### 1.16 Armazenamento, sincronização e segurança (§17)

✅ Dexie com transações, eliminação lógica, cópia antes de migrar, `rev`, fila idempotente (`opId`), conflitos sem sobreposição, RLS testada com PostgreSQL real, cópia diária com restauro verificado.
🟡 A sincronização não cobre fotografias nem elementos, que ainda não existem. → **Resolvido:** fotografias (E7, §5.30) e elementos (E9, migrações 0009 e 0010).
⚠️ Ficheiros grandes: o plano gratuito do Supabase tem **1 GB de Storage**. Com fotografias de 3–5 MB, dá para ≈ 250 fotografias. **Decisão necessária** (§3, D3).

### 1.17 Desempenho (§19)

- 🟡 **Arranque lento do mapa**: a RRN (12 MB) é lida no arranque. → **Resolvido** (commit 931f3a9: o mapa aparece antes do cálculo do motor PK; validado no telemóvel na V18).
- ✅ O caminho pela estrada corre num Web Worker.
- 🟡 O motor de PK é reconstruído inteiro a cada alteração, no processo principal (≈ 1 s com os marcos OSM). → **Resolvido** na E14 (Web Worker, §5.20).
- 🟡 Revisão de percursos longos (milhares de pontos): o desenho de todos os pontos no mapa e os `toArray()` por cada ação não foram testados com 10 000+ pontos. → **Resolvido** na E14 (testado com 10 000 posições; listas aos bocados; V18).

### 1.18 Testes (§20)

254 testes: geodesia, medição, filtro GPS (16), PK (≈ 60), sincronização e RLS, relatórios, PWA, caminho pela estrada.
**Lacunas:** posições desatualizadas e inválidas; deriva parada sem velocidade; curvas (o filtro corta?); trajetórias de referência com erro conhecido e comparação original/filtrada/final; testes de componentes (UI) praticamente inexistentes; **nenhum teste em dispositivo real**.

### 1.19 Problemas concretos encontrados

1. Wake Lock perdido ao voltar ao separador (não readquirido).
2. Posições com hora antiga ou coordenadas inválidas aceites no percurso.
3. Medição "pela estrada" guardada com origem `desenho`.
4. Deriva parada sem velocidade do aparelho: soma distância falsa.
5. Possível corte de curvas a pé com precisão fraca (regra "próximo").
6. Etiqueta "bom" do sinal baseada só na precisão declarada.
7. Edições manuais de pontos GPS fora do histórico.
8. Arranque lento do mapa. → Resolvido (931f3a9).

---

## 2. Plano priorizado (Fase 2)

Cada etapa é pequena, testada e publicada; nada existente é removido. Estimativas em sessões de trabalho deste tipo.

| # | Etapa | Conteúdo | Depende de | Estimativa |
|---|---|---|---|---|
| **E1** | **Integridade do GPS** | Rejeitar posições antigas ("desatualizada") e inválidas; readquirir o Wake Lock; marcar as lacunas por segundo plano; precisão da velocidade e da altitude; testes. | — | 1 |
| **E2** | **Qualidade do sinal honesta** | Indicador por precisão declarada + idade + estabilidade (dispersão das últimas N posições) + frequência; texto "precisão **declarada**"; aviso "não adequado a medição" com motivo. | E1 | 1 |
| **E3** | **Filtro adaptativo** | Deteção de paragem sem velocidade (janela estatística); limiar "próximo" limitado nas mudanças de rumo (preserva curvas); perfil automático por velocidade (parado / a pé / lento / veículo) mantendo os perfis manuais; **trajetórias de referência sintéticas** (reta, curva, rotunda, paragem com deriva, urbano ruidoso) com métricas (erro médio, mediana, P95, diferença de distância) em testes. Os percursos antigos mantêm o filtro com que foram gravados. | E1 | 2 |
| **E4** | **Rastreabilidade do percurso** | Edições de pontos no histórico; exportação das camadas original / filtrada / final (GeoJSON); indicador de qualidade do percurso com motivos. | E3 | 1 |
| **E5** | **Origem "estrada calculada"** | Nova origem `rede` (percurso calculado) com migração compatível dos dados existentes (por nota/nome); etiqueta clara na lista, no relatório e na base central. | — | 0,5 |
| **E6** | **GPS em segundo plano (app nativa)** — *suspensa: D1 = só web nesta fase (ver §5.1)* | Avaliação e protótipo com **Capacitor** + plugin de localização em segundo plano, reutilizando o mesmo código web. Android primeiro (APK instalável fora da loja, sem custo). **Precisa de decisão D1 e de teste em aparelho real.** | E1–E3 | 2–3 |
| **E7** | **Fotografias georreferenciadas** | Captura (`<input capture>`/câmara) ou importação; o original intacto no IndexedDB; metadados (posição/precisão/hora/PK/estrada/sentido; "localização posterior" quando não há GPS); ligação a medição, referência PK, percurso e elemento; mapa; relatório; envio para o Storage conforme D3. | D3 | 2 |
| **E8** | **Levantamentos** | Acrescentar aos projetos os campos em falta (descrição, estrada/zona, datas, responsável, equipa, tipo, estado). Recomendação: **projeto = levantamento** (evita duplicar a partilha e as permissões já testadas). Camadas por tipo de dado e por levantamento no mapa. | — | 1 |
| **E9** | **Inventário de elementos** | Entidade "elemento" (id, categoria, tipo configurável, posição/linha, estrada, sentido, PK com proveniência, estado, notas, fotos, autor, precisão, origem), simbologia, filtros, arquivo (não apagar), histórico, sincronização; ligação a vários levantamentos sem duplicar. Categorias iniciais genéricas; o catálogo oficial entra quando o cliente o fornecer (D4). | E7, E8 | 3 |
| **E10** | **Progressivas** | Elementos e medições entre dois PK, relatório por intervalo, avisos de descontinuidade. | E9 | 1 |
| **E11** | **Map matching (derivado)** | Correspondência à RRN com o grafo existente (HMM simples ou ajuste por troço com ambiguidade → não ajusta); 3 geometrias distinguíveis; nunca substitui a original. | E3 | 2 |
| **E12** | **Pacotes de trabalho sem rede** | Escolher zona/estrada/levantamento → descarregar mosaicos (só fontes que o permitem, com limite e espaço mostrado), dados de PK, elementos e fotos; atualizar, apagar, estado "desatualizado". | E9, D5 | 2 |
| **E13** | **Relatórios profissionais** | Qualidade GPS, interrupções, fotografias, elementos, histórico relevante; relatórios por estrada, intervalo PK, categoria, período e estado; CSV das medições; GeoPackage se pedido. | E4, E7, E9 | 2 |
| **E14** | **Desempenho e UX de campo** | Percursos longos (10 000+ pontos), inventários grandes, motor PK fora do processo principal, área "detalhes técnicos". | — | 1–2 |
| **E15** | **Validação em campo** | Protocolo escrito (percursos de referência, métricas) e execução pelo utilizador com telemóveis reais; resultados no relatório. | E1–E6 | utilizador |

**Total estimado:** ≈ 22–25 sessões. Ordem proposta: E1 → E2 → E3 → E4 → E5 (o núcleo de GPS e medição), depois E8 → E7 → E9 → E10 → E13, depois E11, E12 e E14. E6 corre em paralelo quando D1 estiver decidida.

---

### 2.1 Registo de execução

**E1 — Integridade do GPS: concluída (2026-12-15).** Problemas 1 e 2 da §1.19 resolvidos.
- Filtro (`packages/geo/src/track.ts`): novos motivos `invalido` (NaN, fora de gama, 0,0 exato, precisão negativa; função `isValidFix`) e `desatualizado` (atraso entre a hora da posição e a receção `rx` acima de `maxAge` = 10 s, medido em relação ao menor atraso visto, para tolerar relógios desacertados). Os percursos antigos não têm `maxAge` nem `rx` e mantêm as decisões.
- Regresso do segundo plano: a 1.ª posição depois de a aplicação voltar a ficar visível leva `resumed` e abre uma **lacuna**, mesmo que a ausência seja mais curta do que `gapTime`. A marca fica gravada com a posição, por isso o recálculo (`filterTrack`) reproduz as mesmas decisões.
- Wake Lock: voltado a pedir quando a página fica visível; o estado acompanha a libertação feita pelo sistema.
- Cada posição guarda também a hora de receção e a precisão da altitude. A API web não fornece a precisão da velocidade.
- A idade do sinal ("desatualizado", "sem sinal há X s") passa a contar desde a receção.
- No painel: contagem de "interrupções por segundo plano" (gravação e revisão) e texto honesto sobre o ecrã bloqueado.
- Testes: +8 (inválidas, atrasadas, relógio +60 s, compatibilidade, regresso, marca numa posição imprecisa, recálculo igual ao vivo).
- Limitação que se mantém: com o ecrã bloqueado **o navegador não grava**. Isso só se resolve com a app nativa (E6).

**E2 — Qualidade do sinal honesta: concluída (2026-12-15).** Problema 6 da §1.19 resolvido.
- Nova função `assessSignal` (`packages/geo/src/signal.ts`), alimentada pelas posições dos últimos 30 s (guardadas em `gpsStore.recent`). Parte da precisão declarada e **só desce** com motivos verificáveis:
  - sem posições há mais de 15 s → "desatualizado";
  - menos de 3 posições → nunca "bom";
  - uma posição a cada mais de 5 s → no máximo "fraco";
  - saltos acima de 70 m/s → no máximo "fraco";
  - precisão declarada instável → desce um nível;
  - parado, a oscilar mais do que a precisão declarada → desce um nível.
- "Adequado para medições" = bom ou razoável. Quando não é, aparece o aviso "Sinal não adequado para medições: …" com os motivos, no painel do GPS e durante a gravação.
- A precisão aparece sempre como **declarada** ("declarada pelo aparelho"). Há uma linha nova "Estabilidade" com o número de posições, o intervalo, a gama da precisão, a oscilação parado e os saltos.
- `signalQuality` mantém-se exportada (compatibilidade), mas a interface usa a nova avaliação.
- Testes: +10 (simulados). Limiares propostos, a confirmar no teste de campo (E15).

## 3. Decisões que dependem do utilizador ou do cliente

| # | Decisão | Opções | Recomendação |
|---|---|---|---|
| **D1** | App nativa para GPS em segundo plano | (a) só web, aceitando que o ecrã tem de ficar ligado; (b) **Capacitor Android** (APK instalado diretamente, **0 €**); (c) Android + iOS nas lojas | (b) agora. As lojas têm custos: Google Play **25 USD** uma vez, Apple **99 USD/ano** e exige Mac com Xcode. |
| **D2** | Teste em aparelho real | Necessário para validar E1–E6 | Usar um Android do utilizador. |
| **D3** | Onde guardar as fotografias | (a) só no dispositivo e exportadas no relatório/ZIP; (b) também no Supabase Storage, **1 GB grátis** (≈ 250 fotos originais); (c) cópia reduzida na nuvem com o original no dispositivo | (a) + (c): o original nunca é alterado e a nuvem não esgota. |
| **D4** | Catálogo de sinalização | Fornecido pelo cliente; até lá, categorias genéricas configuráveis | Avançar com categorias genéricas. |
| **D5** | Mapas para pacotes sem rede | DGT (sem restrições declaradas) sim, com limite de área; OpenFreeMap só o que já foi visto (sem descarga em massa) | Pacotes só com ortofotos DGT + dados próprios. |
| **D6** | Levantamento = projeto? | (a) projeto passa a ser o levantamento, com mais campos; (b) nova entidade dentro do projeto | (a): mais simples e sem duplicar permissões. |

---

## 4. O que **não** muda

Motor geodésico, motor de PK, sincronização e RLS, relatórios atuais, PWA e cópias de segurança. São alterados apenas localmente quando uma etapa o exigir, e sempre com compatibilidade dos dados já guardados (migrações Dexie com cópia prévia; migrações SQL não destrutivas).

---

## 5. Revisão face ao pedido de 2026-12-15 ("Prompt master", Fase A)

Revisão feita sobre o código depois das etapas E1 (`b36ea23`) e E2 (`9010ea4`). **Nenhum código foi alterado nesta revisão.**

### 5.1 Decisões

| # | Estado | Consequência |
|---|---|---|
| **D1** | **Decidido: só web nesta fase.** | A **E6 fica suspensa** (numeração mantida). Fica documentado que a gravação com o ecrã bloqueado precisa de localização nativa (ex.: Capacitor) numa fase futura. A arquitetura não a impede: o filtro e a gravação (`packages/geo`, `TrackSession`) não dependem da API do navegador; basta outra fonte de posições a chamar `TrackSession.add`. |
| **D3** | Decidido: original no telemóvel + cópia reduzida na nuvem. | E7 segue esta regra; o original nunca é apagado automaticamente. |
| **D4** | Decidido: categorias genéricas até haver o catálogo do cliente. | E9 com categorias configuráveis. |
| **D6** | Decidido: projeto = levantamento. | E8 acrescenta metadados ao projeto, sem nova entidade. |
| **D2** | **Já existe** na §3: teste em aparelho real. **Por confirmar.** | Sem ele, E1–E3 e as melhorias de segundo plano ficam "validadas por simulação", nunca "validadas em campo". Não bloqueia a implementação. |
| **D5** | **Decidida (2026-12-16)**, conforme a recomendação da §3: áreas sem rede só com a imagem DGT, com limites; o mapa OpenFreeMap fica só com o que já foi visto. | Desbloqueou a E12 (§5.21). |

**Sobre a "E15":** a etapa existe na §2: **E15 — Validação em campo** (protocolo escrito e execução pelo utilizador com telemóveis reais). O resumo recebido omitiu-a; não foi inventada. Mantém-se, salvo indicação em contrário.

### 5.2 Os 7 problemas do pedido, confirmados no código

| Problema | Estado após E1/E2 | O que falta | Etapa |
|---|---|---|---|
| **1 — Gravação em segundo plano** | *(a) e (b) resolvidos na E1b, ver §5.7.* 🟡 Parcial. Feito: o regresso do segundo plano abre uma lacuna; o Wake Lock é pedido de novo; contagem de interrupções; texto honesto. | (a) O painel mostra **"A gravar" mesmo sem receber posições**: deve passar a "Sem posições há X s" (o aviso existe, mas o estado não muda). (b) Registar o início e o fim de cada interrupção (hoje só a posição de regresso fica marcada). (c) Limitações documentadas e confirmadas em aparelho (D2). | E1b |
| **2 — Posições inválidas e antigas** | *✅ Resolvido na E1b, ver §5.7.* 🟡 Parcial. Feito: latitude/longitude (NaN, gama, 0,0), precisão, hora, posições atrasadas. | Validar a **velocidade** (negativa, NaN, > 100 m/s), o **rumo** (fora de 0–360) e a **altitude** (NaN, absurda): valores inválidos passam a `null`, guardando o original. Posição incoerente com a velocidade declarada. | E1b |
| **3 — Distância falsa parado** | ❌ Confirmado em `track.ts`: sem velocidade do aparelho, só a regra "próximo" trava a deriva. | Deteção de imobilidade por janela (dispersão vs. precisão, deslocamento líquido vs. percorrido), sem eliminar a caminhada lenta. | E3 |
| **4 — Curvas cortadas** | ❌ Confirmado: limiar único max(distância mínima, precisão/2). | Limiar adaptado à velocidade, à precisão e à mudança de rumo. | E3 |
| **5 — Origem da medição pela estrada** | ❌ Confirmado: `roadMeasure.ts` grava `origin: 'desenho'`. **A base central só aceita `desenho`/`gps`/`pk`** (`0001_schema.sql:173`). | Nova origem (`estrada`) + **migração SQL 0006, não destrutiva** (alarga a regra de validação), **aplicada pelo utilizador** no Supabase, como a 0004/0005. Guardar os pontos inicial e final, a fonte (RRN e data), a data do cálculo e as limitações. A "linha reta" já se distingue pelo tipo (`distancia`). | E5 |
| **6 — Sinal otimista** | ✅ Níveis 1 (precisão declarada) e 2 (qualidade estimada da receção) feitos na E2. | Nível 3, **confiança da trajetória registada** (por percurso). | E4 |
| **7 — Edições sem histórico** | ❌ Confirmado: `movePoint`/`togglePoint`/`insertPoint` não escrevem no histórico. A posição original fica em `orig`, mas não há registo de quem, quando, porquê nem do estado anterior. | Registo das edições de pontos (antes/depois, tipo, autor, motivo) e "repor o original". | E4 |

### 5.3 Ecrãs (verificado no navegador interno, 2026-12-15)

| Tamanho | Resultado |
|---|---|
| Telemóvel pequeno 320×568 | ✅ *R1 e R3 corrigidos (§5.8).* 🟠 **R1:** com o painel lateral aberto, a barra flutuante (Medir/GPS/PK/zoom) **tapa o separador "Medições"**. **R3:** a pesquisa fica com ~70 px (só se lê "Estrada"). O menu Medir cabe bem. |
| Telemóvel convencional 390×844 | ✅ Ecrã principal e menu Medir corretos. **R2:** a atribuição do mapa ocupa 3–4 linhas no fundo. |
| Telemóvel grande 430×932 | 🟠 R1 também (a barra tapa a margem direita do painel). R2. |
| Tablet vertical 768×1024 | ✅ Painel ao lado do mapa; controlos acessíveis. |
| Tablet horizontal 1024×768 | ✅ |
| Computador | ✅ (uso habitual) |

Ainda **não verificados** em todos os tamanhos: os formulários (registar PK, relatório, projeto, revisão do percurso) e o painel do GPS em 320 px. Passam a ser critério de aceitação de cada etapa que lhes toque. A emulação de tamanho não substitui um telemóvel real (toque, teclado virtual, barra do navegador).

### 5.4 Gravação web em segundo plano: limitações

O que se sabe, **a confirmar em aparelho (D2)**:
- **Android (Chrome):** com o ecrã bloqueado ou a página escondida, `watchPosition` deixa de entregar posições ou passa a entregá-las muito espaçadas. A aplicação instalada (PWA) comporta-se da mesma forma.
- **iOS (Safari ou PWA):** a página fica suspensa em segundo plano e deixa de receber posições.
- **Wake Lock:** mantém o ecrã ligado **só enquanto a página está visível**. O sistema liberta-o ao mudar de aplicação ou com bateria fraca. **Não é localização em segundo plano.**

Conclusão: na web, a única forma de gravar sem falhas é manter a aplicação visível. O que a versão web garante é **não esconder a falha**: lacuna marcada, interrupções contadas, distância não somada.

### 5.5 Plano ajustado ao código real

| Ordem | Etapa | Conteúdo | Ficheiros principais | Critérios de aceitação |
|---|---|---|---|---|
| 1 | **E1b** | Completar os problemas 1 e 2 (§5.2). | `track.ts`, `trackStore.ts`, `TrackPanel.tsx` | Testes de velocidade/rumo/altitude inválidos; o estado "Sem posições" aparece ao fim de `gapTime`; percursos antigos inalterados. |
| 2 | **R** | Correções de ecrã R1–R3. | `App.tsx`, `MapRail.tsx`, `MapView.tsx` | 6 tamanhos sem sobreposições, com capturas no relatório. |
| 3 | **E3** | Filtro adaptativo (problemas 3 e 4) + trajetórias de referência por cenário (parado, caminhada lenta/normal, corrida, curvas apertadas, automóvel, sinal fraco, perda de sinal), com **erro médio, mediana, P95, diferença de distância, desvio lateral, curvas preservadas, pontos eliminados indevidamente e distância falsa parado**. Os percursos antigos mantêm o filtro original (versão do filtro guardada no percurso). | `track.ts`, novo `test/trajetorias/*` | Tabela por cenário no relatório; nenhum cenário pior do que o filtro atual. |
| 4 | **E4** | Rastreabilidade: histórico das edições de pontos, repor o original, geometrias original / filtrada / editada separadas na exportação, confiança da trajetória. | `trackDb.ts`, `db.ts` (Dexie v3 com cópia prévia), `TrackPanel.tsx`, `rawFile.ts` | Cada edição tem antes/depois; repor devolve exatamente a posição recebida; testes de migração. |
| 5 | **E5** | Origem `estrada` + metadados do cálculo + migração 0006. | `roadMeasure.ts`, `db.ts`, `measureStore.ts`, `db/migrations/0006_*.sql`, relatórios | Teste com PostgreSQL real (PGlite); medições antigas intactas; etiqueta própria na lista, no PDF, no Excel e no GeoJSON. |
| 6 | E8 → E7 → E9 → E10 → E13 | Levantamentos, fotografias, inventário, PK por intervalo, relatórios. | — | Cada um com testes e verificação nos 6 tamanhos. |
| 7 | E11, E12 (depois de D5), E14 | Ajuste à estrada, pacotes sem rede, desempenho. | — | — |
| — | E6 | **Suspensa (D1).** | — | — |
| — | E15 | Validação em campo pelo utilizador (D2). | — | Erro médio, mediana e P95 com telemóveis reais. |

**Dependências:**
- E3 depende de E1b.
- E4 depende de E3 (a versão do filtro é guardada no percurso).
- E5 é independente, mas precisa que o utilizador aplique a migração.
- E7 e E9 dependem de E8.
- E10 depende de E9.
- E13 depende de E4, E7 e E9.

**Riscos:**
- Limiares sem dados de campo (mitigado pelas trajetórias de referência e pela E15).
- Migrações (mitigado com cópia prévia, PGlite e alterações não destrutivas).
- Espaço no telemóvel (fotografias originais) e o limite de 1 GB do Storage (D3).
- Fiabilidade da gravação em segundo plano na web (§5.4).

### 5.6 Progresso (sem arredondar para cima)

| Etapa | % | Validação |
|---|---|---|
| E1 (com E1b) | 100 % | Implementação completa; testes automáticos (8 + 11) e navegador. **Validado no telemóvel pelo utilizador (2026-12-16, V1–V9).** |
| E2 | 100 % | Testes automáticos (10) e navegador com posições simuladas. **Validado no telemóvel pelo utilizador (2026-12-16).** |
| R (ecrãs) | 100 % | Navegador interno em 6 tamanhos (emulação); **Validado no telemóvel pelo utilizador (2026-12-16).** |
| E3 | 95 % | Implementação completa; 16 trajetórias sintéticas × 10 sementes e testes na gravação real (Dexie). Falta comparar com percursos reais de referência (E15): os limiares foram afinados em simulação. Paragem validada no telemóvel (V10, 2026-12-16). Validação em campo feita pelo utilizador (V23, 2026-12-17); sem os CSV, os limiares não foram reajustados. |
| E4 | 100 % | Implementação completa; 7 testes da confiança e 7 na base real (histórico, reposição exata, camadas, cópias, migração v2 → v3). **Validado no telemóvel pelo utilizador (2026-12-16, V11).** |
| E5 | 100 % | Implementação completa e testada com PostgreSQL real (PGlite + migrações reais), da base sem a 0006 à base com ela. Migração 0006 aplicada pelo utilizador no Supabase (2026-12-16, §5.16). **Validado no telemóvel pelo utilizador (2026-12-16, V12).** |
| E8 | 100 % | Dados do levantamento (painel, validação, sincronização, migração 0007), testados com PostgreSQL real antes e depois da 0007; formulário verificado a 320 px. Com a E9: elementos de todos os levantamentos no mapa e camadas por categoria. Medições, percursos (também os ainda sem medição) e fotografias dos outros levantamentos no mapa, só para consulta (§5.25). **Validado no telemóvel pelo utilizador (2026-12-16, V20).** Migração 0007 aplicada no Supabase (2026-12-16). |
| E7 | 100 % | Fotografias: tirar (câmara) ou importar; original intacto no aparelho com SHA-256; posição do GPS (≤ 30 s) ou do EXIF, ou indicada depois no mapa ("localização posterior"); estrada/PK **estimados** e sentido da marcha; ligação a medição, referência PK e percurso; camada no mapa; exportação ZIP (originais + CSV + GeoJSON); cópia reduzida na base central (migração 0008). Separador verificado a 320 px. Imagens das fotografias no relatório PDF (§5.23). Receção das fotografias dos colegas feita (§5.30). **Validado com duas contas reais (V22, 2026-12-17).** Câmara de um telemóvel real validada (V13, 2026-12-16). Ligação a elementos feita na E9. Migração 0008 aplicada; **teste manual do utilizador com uma fotografia real aprovado** (adicionar, data/hora, coordenadas, estrada, mapa, original e integridade, PK, eliminar; `.jpg` e `.json` confirmados no contentor privado — §5.16). |
| E9 | 100 % | Inventário de elementos: entidade com categoria/tipo (catálogo genérico configurável, D4), ponto ou linha, estrada, sentido, PK com proveniência (estimado/indicado), estado, notas, precisão, origem, autor; arquivo em vez de apagar; histórico antes → depois; ligação a vários levantamentos sem duplicar; fotografias ligadas; sincronização com conflitos (migração 0009, testada com PostgreSQL real); separador "Inventário", camada por categoria e por levantamento, filtros. Verificado a 320 px. Edição dos pontos de uma linha sem a redesenhar (§5.24). Símbolos por tipo no mapa (§5.29). Elementos visíveis nos levantamentos ligados para quem não é membro do levantamento de origem, só leitura (migração 0010, §5.32). Migração 0010 aplicada no Supabase (2026-12-17). **Validado no telemóvel (V21 e V24, 2026-12-17).** Validado no telemóvel (V14, 2026-12-16). Migração 0009 aplicada no Supabase (2026-12-16); sincronização de elementos validada (V14). |
| E10 | 100 % | Progressiva entre dois PK (separador Medições): medições e elementos de uma estrada ordenados pelo PK, com a proveniência de cada PK; barra de cobertura; avisos de lacunas sem medições, sobreposições, itens só em parte, troços sem referência calibrada e descontinuidades da referência; itens sem PK contados à parte; CSV; "Ver no mapa". Com a E13, a progressiva entra também no PDF/Excel. **Validado no telemóvel pelo utilizador (2026-12-16, V15).** |
| E13 | 100 % | Relatório (PDF/Excel/CSV) com: intervalo de PK na estrada escolhida (com a progressiva e os avisos de descontinuidade), inventário de elementos (filtros por categoria e estado, totais por estado), lista de fotografias (hora, posição declarada, estrada/PK estimados, ligações, SHA-256), qualidade GPS (precisão **declarada**, pior valor, > 10 m) e interrupções dos percursos; CSV das medições; filtros por estrada, intervalo de PK, categoria, período e estado. Sem extras, o relatório fica igual ao anterior. Folha de fotografias com miniaturas no PDF (§5.23). Histórico detalhado de alterações no PDF e no Excel (§5.26). **Validado no telemóvel pelo utilizador (2026-12-16, V16, depois da correção das fotografias em v0.14.4).** GeoPackage (pedido pelo utilizador, §5.33), **validado no QGIS (2026-12-17, GUIA 7.11)**. |
| E11 | 95 % | Ajuste do percurso à rede (map matching, HMM/Viterbi) como geometria **derivada**: calculada a pedido na revisão do percurso, em segundo plano (Web Worker); azul tracejado no mapa; camada "ajustada" na exportação, ao lado das recebidas/filtrada/final; cada parte entre pausas/lacunas é ajustada à parte; na dúvida não ajusta (sem estrada por perto, sem caminho plausível, outra estrada quase tão provável, troço curto), com o motivo. Nunca altera as posições nem a medição. Verificado com a rede real (A34, EN270, ER225, IP8: 95–100 % ajustado, 3–6 m do eixo). Validado com um percurso real (V17, 2026-12-16). Validação em campo feita (V23, 2026-12-17). **Falta (opcional):** reajustar os limiares com os CSV da V23. |
| E14 | 100 % | Percursos longos: resumo do percurso (10 000 posições) de ≈ 35 ms para ≈ 8 ms por posição (resultado idêntico, testado). Listas grandes do inventário e da progressiva aos bocados ("Mostrar mais"). "Detalhes técnicos" (Camadas). **Motor PK fora do processo principal:** a calibração dos marcos OSM (≈ 1,3 s num computador, mais num telemóvel) corre num Web Worker; o processo principal passou de ≈ 1,1 s para ≈ 0 s, com resultado idêntico (testado com a rede e os marcos reais). **Validado no telemóvel pelo utilizador (2026-12-16, V18).** |
| E12 | 100 % | Áreas sem rede (D5): imagem DGT do corredor de uma estrada entre dois PK (50–300 m para cada lado), da zona visível ou dos **dados de um levantamento** (medições, percursos em curso, elementos e fotografias com posição; §5.22), níveis 12 a 16–19; estimativa de mosaicos, MB e tempo antes de começar; limites (2 500 mosaicos por área, 600 MB no total, 300 MB sempre livres para os dados de campo); aviso de dados móveis; descarga lenta (2 pedidos de cada vez, com pausa), cancelável e retomável; verificar, apagar (mantém mosaicos partilhados) e aviso ao fim de um ano. Os dados próprios (medições, percursos, PK, elementos, fotografias, rede e marcos) já ficavam todos no aparelho. **Validado no telemóvel pelo utilizador (2026-12-16, V19).** |

- **Plano de evolução:** ≈ 99 % (sem a E6, suspensa — D1). Testes V1–V24 validados no telemóvel (2026-12-16/17). Migração 0010 aplicada (2026-12-17). GeoPackage feito e validado no QGIS (§5.33). Falta só, opcionalmente, reajustar os limiares de E3/E4/E11 com os CSV da V23.
- **Plataforma completa** (contando o que já existia na v0.11.0): ≈ 50 %.

### 5.7 Registo — E1b (2026-12-15)

Os problemas 1 (a, b) e 2 da §5.2 ficam resolvidos; falta apenas o 1 (c), a confirmação em aparelho.

- **Estado da gravação:** `recordingState` (`packages/geo/src/track.ts`). O painel só mostra "A gravar" enquanto chegam posições. Sem posições há mais de `NO_FIX_S` = 10 s, ou com o serviço de localização em erro, mostra **"Sem posições há X s"** e um aviso de que nada está a ser acrescentado nem inventado. Indica também se o troço já passou o limite de perda de sinal, caso em que fica como lacuna, não contada. Conta-se a partir do início ou da retoma da parte; uma posição recebida antes não conta.
- **Velocidade, rumo e altitude:** `sanitizeFix`.
  - São inválidos:
    - velocidade negativa, não finita ou acima de 100 m/s;
    - rumo fora de 0–360;
    - altitude não finita ou fora de −500…5000 m;
    - precisão da altitude negativa.
  - Um valor inválido **não rejeita a posição**: o filtro passa a tratá-lo como ausente, o valor recebido fica gravado tal como veio e o ponto guarda o aviso (`flags`).
  - A velocidade declarada incoerente com o deslocamento (intervalos ≤ 5 s, diferença acima de max(5 m/s, incerteza das duas posições)) gera o aviso `velocidade-incoerente` e deixa de ser usada na regra "parado".
  - Com dados válidos, as decisões do filtro são exatamente as mesmas de antes (provado em teste).
- **Avisos guardados e preservados** na gravação, nas decisões revistas (saltos confirmados), no recálculo (`refilter`), na recuperação de sessão e no ficheiro de posições sincronizado (`rawFile`, que exporta o ponto inteiro). Na revisão aparecem por ponto e no resumo.
- **Períodos sem posições:** `noFixPeriods`. São calculados a partir das horas de receção gravadas (por parte; as pausas e os pontos acrescentados não contam) e aparecem na revisão com o horário de cada período. Nenhuma posição é inventada.
- **Duplicados:** uma reentrega **exata** da última posição recebida (mesma hora e coordenadas, por exemplo ao retomar ou recuperar) não é gravada outra vez. Qualquer posição diferente continua a ser sempre gravada.
- **Testes:** +7 no filtro e +4 na gravação real com Dexie:
  - perda e regresso do sinal (sem pontos inventados e com lacuna);
  - valores inválidos (original intacto, aviso mantido no recálculo);
  - reentrega e recuperação (sem duplicados, numeração contínua, avisos preservados);
  - pausa (sem distância artificial).
- **Resultado:** 283/283 testes, `tsc` sem erros, compilação de produção OK.
- **Não verificado:** o painel "Sem posições" não foi visto no navegador com uma gravação real, para não criar dados de teste no navegador do utilizador. A lógica está coberta por testes; a confirmação visual fica no GUIA 6.3c.

### 5.8 Registo — R, correções de ecrã (2026-12-15)

| # | Problema | Correção | Verificação (navegador interno, emulação) |
|---|---|---|---|
| R1 | No telemóvel, o painel lateral (288 px) passava por baixo da barra flutuante da direita, que tapava o separador "Medições". | `App.tsx`: abaixo de 768 px, a largura do painel é `min(18 rem, 100 % − 4,5 rem)`. A barra fica sempre livre. | 320 px: o painel acaba aos 248 px e a barra começa aos 259 px. 430 px: 288 vs 369 px. |
| R2 | A atribuição do mapa ocupava 3–4 linhas no fundo. | `MapView.tsx`: em ecrãs < 640 px fica visível ao abrir e recolhe-se sozinha ao fim de 10 s (o MapLibre já a recolhia ao arrastar). O botão "i" mostra-a outra vez; nenhuma atribuição foi removida. | 390 px: 44 px de altura ao abrir, 24 px (só o "i") depois de 10 s. |
| R3 | A pesquisa ficava com ~70 px em 320 px. | `ProjectMenu.tsx`: abaixo de 400 px o botão do projeto mostra só o ícone (o nome continua no título, para leitores de ecrã, e no menu). | Caixa de texto: 134 px a 320 px, 204 px a 390 px, 172 px a 430 px com o painel aberto. |
| C-4 | A etiqueta continuava em v0.11.0. | `v0.12.0 · integridade GPS` no cabeçalho, no rodapé do painel e nos relatórios. | — |

Tablet (768×1024, 1024×768) e computador: sem alterações visuais. Testes 298/298, tipos e compilação sem erros. **Limitação:** emulação de tamanho no navegador do computador; o toque, o teclado virtual e a barra do navegador só se confirmam num telemóvel real (D2).

### 5.9 Registo — E3, filtro adaptativo (2026-12-15)

Problemas 3 (distância falsa parado) e 4 (curvas cortadas) da §5.2.

**Regras** (`packages/geo/src/track.ts`; só atuam em percursos com `opts.adaptive` = 1):

- **Paragem pela janela de posições** (`windowMotion`, `motionState`): nos últimos ~30 s (mínimo 10 posições e 15 s), compara os centros do 1.º, do 2.º e do último terço. Se o maior afastamento ficar dentro do ruído (1× a precisão mediana, mínimo 3 m) mais 0,15 m/s, o estado é "parado" e a posição é rejeitada (`parado`), exceto se o deslocamento desde o último ponto aceite já passar de 2× a precisão (assim uma caminhada muito lenta não é eliminada) ou se o aparelho declarar uma velocidade ≥ 0,5 m/s. Não depende da velocidade do aparelho, que muitos telemóveis não enviam.
- **Espaçamento pelo rumo declarado** (Doppler, independente do ruído da posição): em reta, a distância mínima entre pontos passa a 1× a precisão (o ruído lateral deixa de somar distância); numa curva (rumo ≥ 30° diferente do último segmento aceite), ¼ da precisão (a curva não é cortada). Sem rumo declarado, mantém-se o limiar original (½ da precisão). Um limiar progressivo com o ângulo também foi testado e era pior com sinal fraco.
- **Fecho da parte:** na pausa, no fim e na recuperação depois de a aplicação fechar, a última posição rejeitada só por "próximo" passa a aceite, para a medição chegar ao sítio onde se parou. A gravação ao vivo e o recálculo dão as mesmas decisões (provado em teste).
- **Estado de movimento no painel** (parado, devagar, a pé, rápido, veículo), com aviso se a velocidade for de veículo num percurso a pé.

**Compatibilidade:** a versão das regras fica guardada no percurso (`opts.adaptive`). Percursos antigos, sem ela, mantêm exatamente as decisões no recálculo (provado em teste). As posições recebidas continuam todas gravadas, com o motivo de cada rejeição. Nada é apagado, movido nem inventado.

**Métricas** (`packages/geo/src/trackMetrics.ts`): erro lateral face ao caminho verdadeiro (média, mediana, P95, máximo), diferença de distância e distância falsa parado. São calculadas sobre trajetórias sintéticas (`packages/geo/test/trajectories.ts`): caminho conhecido com ruído GPS correlacionado no tempo (ρ = 0,95; desvio = precisão/2), com semente fixa, em média de 10 sementes por cenário. O relatório completo gera-se com `E3_REPORT=1 npx vitest run test/e3-report.test.ts` (em `packages/geo`).

| Cenário | Distância real (m) | Diferença de distância: original → adaptativo | Erro P95 (m): original → adaptativo | Distância falsa parado (m): original → adaptativo |
|---|---|---|---|---|
| Parado 2 min, sem velocidade, ±5 m | 0 | +46,3 → **+5,7** | 5,4 → 4,8 | 46,3 → **5,7** |
| Parado 2 min, sem velocidade, ±10 m | 0 | +86,6 → **+14,4** | 11,9 → 11,2 | 86,6 → **14,4** |
| Parado 2 min, com velocidade, ±5 m | 0 | +16,7 → **+1,5** | 5,1 → 4,3 | 16,7 → **1,5** |
| Caminhada lenta 0,5 m/s, ±5 m | 59,9 | +31,3 % → +25,9 % | 4,8 → 4,9 | 0 → 0 |
| Caminhada lenta 0,5 m/s, ±10 m | 59,9 | +79,7 % → **+7,1 %** | 10,2 → 9,8 | 0 → 0 |
| Caminhada normal 1,4 m/s | 200,5 | +5,3 % → +3,2 % | 4,3 → 4,3 | 0 → 0 |
| Caminhada normal, ruído rápido (ρ = 0,8) | 200,5 | +31,9 % → +20,5 % | 4,5 → 4,5 | 0 → 0 |
| Corrida 3 m/s | 300,8 | +0,5 % → +0,1 % | 4,4 → 4,4 | 0 → 0 |
| Quarteirões (cantos de 90° a cada 20 m), ±8 m | 200,1 | +9,1 % → +7,3 % | 7,7 → 8,1 | 0 → 0 |
| Rotunda a pé (raio 12 m) | 75,3 | +2,8 % → +2,5 % | 4,0 → 3,9 | 0 → 0 |
| Caminhada com paragem de 1 min, sem velocidade | 160,4 | +18,3 % → +10,3 % | 4,9 → 4,7 | 20,2 → **6,7** |
| Caminhada com paragem de 1 min, com velocidade | 160,4 | +9,7 % → +4,8 % | 4,2 → 4,3 | 6,2 → **0,5** |
| Sinal fraco urbano, ±13 m | 240,1 | +54,3 % → +51,2 % | 12,2 → 13,6 | 0 → 0 |
| Perda de sinal de 40 s (lacuna não contada) | 143,2 contados | +4,2 % → +2,1 % | 4,0 → 4,0 | 0 → 0 |
| Automóvel 50 km/h com curvas | 1525,3 | −0,8 % → −0,8 % (igual) | 7,3 → 7,3 | 0 → 0 |
| Automóvel em fila (parado 1 min) | 601,5 | +2,8 % → +0,3 % | 7,7 → 7,7 | 16,7 → **4,4** |

**Critério de aceitação (testes automáticos):** em nenhum cenário o filtro adaptativo pode ser pior do que o original na diferença absoluta de distância nem na distância falsa parado (tolerância de 0,5 m); o erro P95 pode subir no máximo 1,5 m (há menos vértices, mais espaçados). A distância falsa parado tem de descer para menos de 20 % sem velocidade do aparelho, e a caminhada lenta tem de continuar a ser medida (≥ 90 % da distância real).

**Limitações (não esconder):**

- Com sinal fraco (±13 m), a distância continua cerca de 50 % acima da real; o filtro não consegue separar um ruído deste tamanho de movimento real a pé. O aviso de sinal fraco e a revisão manual continuam a ser o caminho.
- Uma paragem não é detetada nos primeiros ~15 s (a janela precisa de dados). Por isso fica ainda alguma deriva (5,7 m em 2 min a ±5 m).
- Os números vêm de **simulação**, com um modelo de ruído próprio. Não substituem percursos reais medidos contra uma referência conhecida (E15, GUIA V5–V7): só esses validam os limiares.
- O modelo de ruído não inclui multicaminho em fachadas, saltos súbitos nem perdas parciais de satélites.

**Testes:** +23 no filtro (`trajectories.test.ts`: 16 cenários, compatibilidade, estado de movimento, fecho da parte) e +3 na gravação real (`track-e3.test.ts`: ao vivo = recálculo com pausa e fim, percurso antigo inalterado, recuperação após fecho). No `measure-v2.test.ts`, a caminhada simulada deixou de declarar rumo: esses testes verificam a pausa, a revisão e a reentrega com todos os vértices, e o espaçamento por rumo tem testes próprios. As asserções ficaram iguais. Resultado: 324 testes (+1 relatório opcional), `tsc` sem erros, compilação OK.

### 5.10 Registo — E4, rastreabilidade e confiança do percurso (2026-12-15)

**Auditoria inicial (o que já existia):** posições recebidas todas guardadas, com a decisão do filtro e o motivo; mover guardava a posição original (`orig`); excluir/incluir e "seguir o filtro"; pontos acrescentados marcados; recálculo que mantém as decisões manuais; histórico ao nível da **medição** (cada "Concluir revisão" cria uma revisão). **Faltava:** o histórico ao nível do **ponto** (quem, quando, o antes e o depois), repor a posição recebida de um ponto movido, as camadas separadas na exportação e um indicador de confiança.

**Implementado:**

- **Histórico das edições** (`trackEdits`, Dexie v3): excluir, incluir, seguir o filtro, mover, repor, acrescentar, reaplicar filtros (com a lista das decisões que mudaram) e contabilizar lacunas. Cada registo tem a hora, o utilizador, o dispositivo e o estado do ponto **antes e depois** (posição, decisão do filtro, decisão manual, original). A edição e o registo são gravados na mesma transação. Ações sem efeito não são registadas. O histórico nunca é apagado.
- **Repor a posição recebida:** num ponto movido, "Repor posição recebida" devolve **exatamente** as coordenadas entregues pelo GPS (não aproximadas) e o ponto volta a seguir o filtro. A edição anterior continua no histórico.
- **Camadas separadas** ("Exportar camadas", GeoJSON):
  - `recebidas`: todas as posições na posição original, com a decisão do filtro, o motivo, os avisos e a decisão manual;
  - `filtrada`: só as decisões do filtro, sem edições;
  - `final`: a trajetória da medição;
  - `editados`: pontos movidos, com a posição recebida, e pontos acrescentados.
  
  O ficheiro inclui ainda as opções do filtro (com a versão das regras adaptativas), a confiança e o histórico.
- **Indicador de confiança** (`trackConfidence`, `packages/geo`): alta, média ou baixa, com os motivos, do mais grave para o menos grave.

  | Motivo | Nível máximo |
  |---|---|
  | Menos de 2 pontos usados | baixa |
  | Precisão declarada mediana > 15 m | baixa |
  | Precisão mediana > 8 m, ou 90 % dos pontos acima de 20 m | média |
  | Lacunas > 25 % do percurso | baixa; abaixo disso, média |
  | Lacunas contadas em linha reta | média (baixa se > 25 %) |
  | Períodos sem posições > 20 % da duração | baixa; abaixo disso, média |
  | Interrupções por segundo plano | média |
  | Mais de 20 % dos pontos usados movidos ou acrescentados | baixa; outras decisões manuais, média |
  | Mais de 50 % das posições rejeitadas | média |
  | Avisos de velocidade, rumo ou altitude inválidos | média |

  O painel diz sempre que o indicador se baseia nos dados recebidos e que a precisão é a declarada pelo aparelho: **não é uma garantia**. "Alta" significa apenas que nada nos dados indica um problema.
- **Cópias:** o histórico vai na cópia de segurança (campo opcional; as cópias antigas continuam a ser aceites, e na reposição só se acrescentam os registos em falta) e no ficheiro de posições sincronizado. Para não recusar ficheiros de colegas com uma versão anterior da aplicação, o formato continua na versão 1. Ao descarregar, os registos em falta são acrescentados e os locais nunca são apagados.
- **Migração Dexie v2 → v3:** só cria a tabela nova; as medições, os percursos e os pontos ficam exatamente iguais (provado em teste). Como nada é alterado, não é precisa uma cópia prévia.

**Testes:** +7 (confiança) e +7 (base real). No `measure-v2.test.ts`, a migração v1 → v2 passa a terminar na versão 3 da base; as verificações dos dados ficam iguais. Resultado: 338 testes, `tsc` sem erros, compilação OK.

**Limitações:** os limiares de confiança são uma primeira proposta, a confirmar com percursos reais (E15). O histórico das edições feitas noutro aparelho só chega com o ficheiro de posições, depois de "Concluir revisão" e da sincronização. O painel de revisão não foi visto no navegador com um percurso (para não criar dados de teste no navegador do utilizador); fica no GUIA V11.

### 5.11 Registo — E5, origem das medições (2026-12-15)

**Auditoria:** havia três origens (`desenho`, `gps`, `pk`). A medição por 2 pontos "pela estrada" era guardada como `desenho` (ou `gps`, se o 1.º ponto viesse do GPS) e só se distinguia pelo nome "Pela estrada N" e pela nota automática. Os relatórios, o GeoJSON e a base central não a separavam. Editar a geometria de uma medição entre PK tornava-a `desenho`, mesmo sem alterações.

**Implementado:**

- **Origem `estrada`** com metadados do cálculo (`route`):
  - método (caminho geométrico mais curto na RRN);
  - rede usada;
  - estradas percorridas;
  - pontos indicados;
  - distância de cada ponto ao eixo;
  - hora do cálculo.

  Quando não há caminho, a medição é guardada em linha reta, como antes, **sem** origem `estrada`. Etiqueta própria no painel ("pela estrada (eixo da RRN)", com a linha "Cálculo"), no PDF e no Excel ("Pela estrada (eixo da RRN)") e no GeoJSON (`origem` = `estrada`, `calculo_estrada` com os metadados).
- **Editar a geometria** de uma medição pela estrada (ou entre PK) torna-a `desenho` só se a geometria mudar. O histórico regista a origem e os metadados anteriores. Abrir e guardar sem alterações já não muda nada; antes, uma medição entre PK perdia os PK neste caso.
- **Migração local (Dexie v4):** as medições antigas calculadas pela estrada passam a `estrada`. A regra `isLegacyRoadMeasurement` exige três condições: linha, nota automática e geometria nunca alterada no histórico. Antes da conversão faz-se uma cópia das medições afetadas, e cada uma fica registada no histórico como `migrada`. A geometria, as quantidades e a revisão não mudam, e as medições não são reenviadas, porque o servidor aplica a mesma regra.
- **Migração 0006 (base central, não destrutiva):**
  - a regra `origin` passa a aceitar também `estrada`;
  - nova coluna `route`;
  - `rm.entity_json` e `rm.apply_op` com o campo novo (geradas a partir do texto do 0003, sem outras diferenças);
  - conversão das medições antigas com a mesma regra, com revisão nova e histórico ("Migração 0006…"), para os outros dispositivos as receberem.
  
  Pode ser repetida sem efeito.
- **Compatibilidade antes da 0006:** se a base central ainda não aceitar a origem nova, recusa-a (`23514`). A medição fica na fila deste dispositivo, com o aviso "A base central ainda não aceita medições com origem «pela estrada»: é preciso aplicar a migração 0006…", **não** é dada como sincronizada e é reenviada sozinha em cada sincronização. Uma medição antiga editada neste dispositivo antes da 0006 pode dar um conflito depois de a aplicar, porque a migração cria uma revisão nova no servidor. O conflito resolve-se com as ferramentas de conflito existentes; nada é sobreposto.

**Testes:** +8 (`origem-estrada.test.ts`):
- a regra das medições antigas;
- a migração Dexie v3 → v4 (só as medições certas, cópia, histórico, quantidades iguais, sem reenvio);
- os metadados do cálculo;
- editar e não editar;
- a base central sem a 0006 (recusa clara e medição na fila);
- a 0006 aplicada (conversão com revisão e histórico, geometria e comprimento iguais, migração repetível);
- o reenvio automático com a origem e os metadados;
- a medição convertida a chegar ao dispositivo;
- as outras origens ainda aceites e uma origem desconhecida ainda recusada.

Todos os testes da base central passaram a correr com a 0006 aplicada. No `track-e4` e no `measure-v2`, a versão da base passa a 4. Resultado: 346 testes, `tsc` sem erros, compilação OK.

**Bloqueio (utilizador):** aplicar `db/migrations/0006_origem_estrada.sql` no Supabase (GUIA §0.5). Não foi aplicada pelo agente, porque o agente não usa credenciais da base.

### 5.12 Registo — E8, levantamentos (2026-12-15)

**Decisão D6 mantida:** o projeto é o levantamento. A partilha, os papéis, a eliminação lógica e a sincronização dos projetos já estavam testados, e um levantamento separado duplicá-los-ia.

**Auditoria:** o projeto tinha nome, dono, membros e papéis. No servidor havia também uma descrição, que nenhum cliente enviava, e um defeito latente: mudar o nome, eliminar ou repor um projeto apagava a descrição.

**Implementado:**

- **Dados do levantamento** (`SurveyMeta`), todos opcionais:
  - tipo (sugestões genéricas, D4);
  - estrada e zona;
  - datas de início e fim;
  - responsável e equipa;
  - estado: planeado, em curso, concluído ou arquivado.
  
  A descrição usa a coluna que já existia. `normalizeSurvey` valida os dados:
  - textos aparados e com tamanho limitado;
  - datas reais no formato AAAA-MM-DD, com o fim igual ou posterior ao início;
  - equipa sem nomes repetidos, no máximo 30;
  - estado conhecido.
- **Painel "Dados"** na lista de projetos. O resumo do levantamento aparece por baixo do nome do projeto. Para quem não é dono de um projeto partilhado, ou num projeto eliminado, o painel é só de leitura.
- **Gravação segura:**
  - num projeto só deste dispositivo, a alteração é imediata;
  - num projeto partilhado, só o dono pode alterar e precisa de rede. A alteração só fica no aparelho depois de o servidor **confirmar** que guardou os dados: o cliente relê-os com `my_projects`.
  - uma base sem a migração 0007 dá o erro "A base central ainda não guarda os dados do levantamento: é preciso aplicar a migração 0007…" e nada muda no aparelho.
  
  Os membros recebem os dados na sincronização.
- **Migração 0007 (não destrutiva, repetível):**
  - coluna `rm.projects.levantamento` (jsonb, `{}` por omissão), com a regra do estado;
  - `my_projects`, `entity_json` e `apply_op` com o campo `survey`, geradas a partir do texto atual;
  - correção: a descrição e o levantamento só mudam quando a operação os traz, por isso um cliente antigo que só muda o nome já não os apaga.

**Testes:** +8 (`levantamentos.test.ts`):
- validação e resumo;
- projeto local;
- base central sem a 0007 (erro claro, nada muda);
- a 0007 sobre projetos existentes, repetível;
- o dono grava e um membro recebe;
- mudar o nome já não apaga;
- um editor é recusado e um estado desconhecido é recusado.

Resultado: 354 testes, `tsc` sem erros, compilação OK. Formulário verificado no navegador a 320 px, sem gravar dados.

**Falta (fica para a E9):** as camadas do mapa por levantamento, para mostrar mais do que o projeto ativo, e por tipo de dado. A E9 cria a entidade "elemento" e o painel de camadas tem de a incluir; fazê-las juntas evita refazer o painel.

**Bloqueio (utilizador):** aplicar `db/migrations/0007_levantamentos.sql` no Supabase (GUIA §0.6), depois da 0006.

### 5.13 Registo — E7, fotografias georreferenciadas (2026-12-16)

**Ordem:** a E7 vem depois da E8, porque as fotografias pertencem ao projeto (levantamento). A ligação a elementos fica para a E9, que cria os elementos.

**Auditoria:** não havia nada de fotografias no cliente. No servidor, a tabela `rm.files` (0001) só tem ligação a medições e não guarda posição, por isso não foi usada. Seguiu-se o padrão dos ficheiros de posições GPS (0005): contentor privado no Storage e as mesmas permissões dos projetos.

**Implementado:**

- **Base local v5** (só tabelas novas: `photos` e `photoFiles`). O **original** é guardado exatamente como foi recebido, com o SHA-256. "Verificar original" confirma que não mudou. "Eliminar" só marca a fotografia; o original nunca é apagado automaticamente (D3).
- **Posição, sem nada inventado:**
  - fotografia tirada na aplicação: a posição GPS atual, se recebida há ≤ 30 s, com a precisão declarada;
  - importada: a posição, a precisão (GPSHPositioningError) e a hora do EXIF;
  - caso contrário, "sem localização". O técnico pode indicar o local no mapa depois ("localização posterior", sem precisão, noutra cor). Uma posição de GPS ou de EXIF nunca é substituída.
- **Leitor de EXIF próprio** (`photos/exif.ts`, sem dependências; Intel e Motorola). Um EXIF partido não dá erro, e uma posição 0,0 é ignorada.
- **Estrada e PK estimados** pelo motor próprio (até 60 m do eixo), sempre com a indicação "(estimado)". O sentido da marcha (crescente ou decrescente) só é indicado com rumo GPS e se não for perpendicular à estrada.
- **Ligações** a medição, referência PK (até 1 km) e percurso, e uma nota.
- **Mapa:** camada de pontos (rosa; violeta se a localização foi indicada depois). Tocar num ponto abre a fotografia. Para indicar o local, o painel fecha-se no telemóvel e aparece um aviso no mapa.
- **Exportação ZIP:** originais intactos, `fotografias.csv` (também as que não têm localização), `fotografias.geojson` e um LEIA-ME que diz que estrada e PK são estimados. É também a cópia de segurança das fotografias.
- **Cópia reduzida na base central (D3):** lado maior ≤ 1600 px, JPEG 80 %, feita no navegador. Na sincronização vão a cópia reduzida e um ficheiro com os dados para o contentor privado `fotografias`; o original **nunca** é enviado. Alterar os dados reenvia só o ficheiro dos dados. Sem a 0008, a falha é explicada, a fotografia fica no aparelho e o resto sincroniza. Uma imagem que o navegador não consiga ler (ex.: HEIC no computador) fica só no aparelho.
- **Migração 0008** (não destrutiva, repetível): contentor privado com limite de 3 MB, só JPEG e JSON; membros leem, dono e editor escrevem; não há política de DELETE.

**Testes:** +16 (`fotografias.test.ts`):
- EXIF nos dois formatos, partido ou ausente;
- escolha da posição (GPS antigo nunca é usado);
- sentido da marcha e dimensões da cópia reduzida;
- original intacto (bytes e SHA-256);
- localização posterior e recusa de substituir a posição GPS;
- ligações, eliminar e repor;
- recusa de ficheiros que não são imagens e de projetos só de leitura;
- ZIP com os originais idênticos;
- migração Dexie v4 → v5;
- base central sem e com a 0008, reenvio só dos dados, contentor privado com limites.

Resultado: 370 testes, `tsc` sem erros, compilação OK. Separador verificado a 320 px, sem gravar fotografias.

**Falta:**
- fotografias no relatório PDF;
- receber no aparelho as fotografias dos colegas (por agora só se enviam);
- ligação a elementos (E9);
- testar com a câmara de um telemóvel real (D2): o atributo `capture`, a orientação e o tempo da cópia reduzida em fotografias de 12 MP ou mais.

**Bloqueio (utilizador):** aplicar `db/migrations/0008_fotografias.sql` no Supabase (GUIA §0.7), depois da 0007.

**Correção da documentação:** os passos para aplicar as migrações 0006 (E5) e 0007 (E8) não tinham entrado no GUIA. As substituições de texto desses commits não encontraram o sítio e falharam sem aviso. Foram acrescentados agora como GUIA §0.5 (0006), §0.6 (0007) e §0.7 (0008), e as mensagens da aplicação e este documento passaram a apontar para esses números.

**Correção (teste intermitente da E4):** a publicação do commit da E8 falhou nos testes automáticos do GitHub, e o site ficou na versão anterior até à E7. Na E4, duas edições de pontos feitas no mesmo milissegundo ficavam com a mesma hora, e a ordem do histórico dependia do identificador aleatório. O defeito era real e não só do teste: num telemóvel rápido, o histórico podia aparecer fora de ordem. As edições passaram a ter uma hora estritamente crescente neste aparelho (`editTime`), com um teste novo (371 testes).

### 5.14 Registo — E9, inventário de elementos (2026-12-16)

**Auditoria:** não havia entidade de elementos. O servidor tem gatilhos genéricos de guarda (revisão), histórico, registo de alterações e "não apagar" (0003). Por isso, o elemento entrou como mais uma entidade do `apply_op`, pelo mesmo caminho das medições e dos percursos, sem mecanismos novos.

**Decisões:**

- **Catálogo (D4):** categorias genéricas: sinalização vertical, marcas rodoviárias, equipamento de segurança, iluminação, drenagem e outros, cada uma com tipos sugeridos. O técnico pode acrescentar tipos e categorias **neste aparelho**. O elemento guarda o texto da categoria e do tipo, por isso mudar o catálogo nunca altera dados recolhidos. O catálogo oficial do cliente substitui as sugestões quando for fornecido.
- **"Apagar" = arquivar:** o elemento sai das listas e do mapa, mas fica com o histórico e pode ser reposto. O servidor regista a ação "arquivado" com o motivo, e o DELETE é impossível.
- **PK com proveniência:**
  - "calculado": estimado pelo motor próprio no ponto, ou no início e no fim da linha; é recalculado ao mover o elemento;
  - "indicado": escrito pelo técnico; nunca é recalculado sozinho, e pode voltar ao cálculo com "Estimar".
  - Os textos dizem sempre "(estimado)" ou "(indicado)".
- **Posição:** GPS (só para pontos, com posição de no máximo 30 s e a precisão declarada) ou indicada no mapa (sem precisão). Uma linha desenha-se por toques, com Desfazer e Concluir.
- **Vários levantamentos sem duplicar:** o elemento pertence a um levantamento (permissões e sincronização) e tem a lista `surveys` de outros levantamentos onde também aparece. **Limitação:** no servidor só os membros do levantamento dono o veem.

**Implementado:**

- Base local v6 (só tabelas novas e um índice nas fotografias).
- Repositório com validação, histórico antes → depois, revisão e fila de envio.
- Sincronização:
  - envio com a ação e o motivo;
  - receção sem sobrepor alterações locais;
  - conflitos com "manter a minha" e "aceitar a do servidor", com o elemento identificado na lista de conflitos;
  - sem a 0009, a recusa é explicada e o elemento é reenviado sozinho depois.
- **Migração 0009** (não destrutiva, repetível):
  - tabela `rm.elements` com regras de validação (geometria, estado, sentido, proveniência);
  - RLS pelas regras dos projetos e gatilhos guard, audit e no_delete;
  - `entity_json` e `apply_op` gerados a partir do texto da 0007.
- **Interface:**
  - separador "Inventário" com procura e filtros por categoria, estado e arquivados;
  - formulário de novo elemento;
  - detalhe com edição, PK indicado ou estimado, levantamentos ligados, fotografias ligadas e histórico;
  - arquivar com motivo, e repor.
- **Mapa:** cor pela categoria e contorno pelo estado; tocar num elemento abre-o; aviso durante o desenho; no telemóvel o painel fecha-se enquanto se desenha.
- **Camadas:** "Inventário" no painel de camadas: mostrar ou esconder, por categoria (com contagem), e "Todos os levantamentos deste aparelho". Isto fecha a parte das camadas que ficou da E8, para os elementos.
- **Fotografias:** podem ser ligadas a um elemento. O CSV e o GeoJSON das fotografias têm a coluna `elemento`.

**Testes:** +13 (`elementos.test.ts`):
- validação;
- PK calculado e indicado (ao mover, só o calculado muda), incluindo uma linha com PK no início e no fim;
- histórico, arquivar e repor;
- ligação a outro levantamento sem cópia;
- projeto só de leitura recusado;
- catálogo;
- migração Dexie v5 → v6;
- base central sem e com a 0009 (repetível): recusa explicada e reenvio, ação "arquivado" no histórico, DELETE impossível, um leitor recebe mas não altera, quem está fora não vê, validação no servidor, conflito sem sobreposição e resolução.

Resultado: 384 testes, `tsc` sem erros, compilação OK. Separador e formulário verificados no navegador a 320 px, com os cinco separadores sem cortes. As camadas existem no mapa, e nenhum elemento foi gravado no navegador.

**Falta:**
- relatório e exportação do inventário (E13);
- símbolos próprios por tipo;
- editar os vértices de uma linha (hoje volta-se a desenhá-la);
- teste no telemóvel real (D2).

**Bloqueio (utilizador):** aplicar `db/migrations/0009_elementos.sql` no Supabase (GUIA §0.8), depois da 0008.

### 5.15 Registo — E10, progressivas (2026-12-16)

**Auditoria:** já existiam:
- o PK inicial e final das medições, com a qualidade da fonte;
- o PK dos elementos, com a proveniência (E9);
- no motor PK, as rotas calibradas por estrada, com `pkMin`, `pkMax` e qualidade, e `slicePk`.

Faltava juntar tudo por intervalo. Não foram precisos campos novos, base de dados nova nem migração.

**Implementado:** `features/progressive/progressiveModel.ts` (funções puras) e `ProgressivePanel.tsx`, no separador Medições, ao lado do Relatório.
- Escolhe-se a estrada e o PK de/até. Sem PK escritos, o intervalo é a extensão dos itens da estrada.
- A lista ordenada pelo PK leva a designação, a quantidade e a proveniência do PK:
  - "calculado (fonte oficial / referências observadas / dados não oficiais)";
  - "estimado";
  - "indicado pelo técnico".

  Tocar num item abre a medição ou o elemento.
- A barra mostra a cobertura por medições, as lacunas, os troços sem referência calibrada e a posição dos elementos.
- **Avisos de descontinuidade:**
  - lacunas sem medições ≥ 20 m;
  - medições sobrepostas, com risco de contar duas vezes a mesma marca;
  - itens só em parte no intervalo;
  - troços sem referência calibrada (PK extrapolado ou inexistente);
  - descontinuidade entre troços calibrados separados;
  - ausência total de referências;
  - itens da estrada sem PK, que ficam fora da tabela mas são contados.
- **Honestidade:**
  - uma medição só em parte no intervalo entra com a quantidade inteira e é assinalada; a quantidade não é repartida por PK, porque a geometria não tem PK oficiais;
  - nenhum PK é apresentado como oficial sem a proveniência.
- CSV (";", com BOM, os avisos no cabeçalho) e "Ver no mapa" (enquadra o troço pelo eixo calibrado).

**Testes:** +6 (`progressivas.test.ts`): intervalos (união, complemento, sobreposições), filtro e ordem, itens sem PK, lacunas e sobreposições com a tolerância, troços não calibrados e descontinuidades, proveniência, e CSV.

Resultado: 390 testes, `tsc` sem erros, compilação OK. Painel verificado no navegador a 320 px, só no estado vazio, porque não foram criados dados no navegador do utilizador.

**Falta:**
- a progressiva no relatório PDF/Excel (E13);
- validação com dados reais (D2).

### 5.16 Registo — migrações aplicadas e validação manual das fotografias (2026-12-16)

O utilizador:

- aplicou no Supabase, pela ordem indicada, as migrações **0006, 0007, 0008 e 0009**, todas com sucesso;
- correu as consultas de verificação de `rm.measurements`, `rm.projects` e `rm.elements`, sem erros e com o resultado esperado;
- confirmou que o contentor `fotografias` existe e é **privado**.

**Teste manual com uma fotografia real:** aprovado em todos os pontos:
- adicionar e mostrar a data, a hora e as coordenadas;
- identificar a estrada e ver no mapa;
- abrir o original e verificar a integridade;
- associar o PK e eliminar.

A fotografia foi sincronizada, e os ficheiros `.jpg` (cópia reduzida) e `.json` ficaram no contentor.

**Consequências:**
- deixam de existir os bloqueios das E5, E7, E8 e E9 por falta de migrações;
- a E7 sobe para 85 %;
- continua por confirmar:
  - o aparelho em que o teste foi feito; o GPS e a câmara de um telemóvel real ficam em D2/E15;
  - a sincronização de elementos entre colegas (GUIA V14).

### 5.17 Registo — E13, relatórios profissionais (2026-12-16)

**Auditoria:**

- **Já existia:** PDF e Excel das medições, com totais por tipo e por estrada, mapa, notas de método e filtros por tipo, estrada e data. A precisão GPS e os metros "não contados" estavam por medição.
- **Faltava:**
  - o inventário, as fotografias e o intervalo de PK;
  - o resumo da qualidade GPS e das interrupções;
  - o CSV das medições;
  - os filtros por categoria e por estado.

**Implementado** (`report/reportExtras.ts`, ligado a `reportModel`, `xlsx`, `reportPdf` e `ReportPanel`):

- **Filtros novos:**
  - PK de/até, quando há estrada escolhida; as medições sem PK ficam de fora e ficam contadas numa nota;
  - categorias e estados dos elementos.
- **Qualidade GPS:**
  - número de medições com GPS e as que têm precisão **declarada** pior do que 10 m (com o pior valor);
  - as que não têm precisão declarada;
  - as interrupções (pausas e lacunas) e os metros não contabilizados.

  Vai para as notas, para o Resumo do Excel e para a nova coluna "Interrupções", acrescentada no fim, sem mexer nas fórmulas existentes.
- **Inventário:** folha "Elementos" e secção no PDF, com os totais por categoria e estado, a proveniência do PK (estimado ou indicado), a posição (GPS declarada ou indicada no mapa) e o número de fotografias.
- **Fotografias:** folha e secção com a lista: hora, posição, estrada e PK **estimados**, ligações, se está na base central, e SHA-256 do original. As imagens não vão no PDF, o que fica para depois.
- **Progressiva:** quando há estrada e intervalo de PK, entra a progressiva da E10 (folha "Progressiva" e secção no PDF, com os avisos).
- **CSV das medições:** ";", decimais com vírgula e BOM, com a coluna de interrupções e a precisão declarada.

Sem extras, o relatório fica idêntico ao anterior: os testes antigos passam sem alterações.

**Testes:** +9 (`relatorios-e13.test.ts`):
- intervalo de PK;
- filtros de elementos e fotografias;
- totais;
- resumo GPS e as notas;
- CSV;
- Excel com 6 folhas válidas (XML equilibrado, tipos de conteúdo);
- PDF com secções extra e várias páginas.

Resultado: 399 testes, `tsc` sem erros, compilação OK. Painel verificado a 320 px: o botão CSV saía da largura e passou a quebrar a linha.

**Falta:**
- as imagens das fotografias no PDF;
- o histórico detalhado de alterações no relatório;
- GeoPackage (só se for pedido);
- validar o relatório com dados reais de um levantamento.

### 5.18 Registo — E11, ajuste do percurso à rede (2026-12-16)

**Auditoria:** já existiam:
- o grafo da RRN (`RoadGraph`, E5) com o caminho mais curto entre posições encaixadas, num Web Worker;
- as camadas recebidas, filtrada e final do percurso, com a exportação (E4).

Não havia correspondência de percursos.

**Implementado:**

- **`packages/geo/src/mapMatch.ts`:** `matchTrack`, um modelo de Markov escondido com Viterbi (Newson & Krumm):
  - candidatos até um raio que depende da precisão **declarada**;
  - emissão gaussiana;
  - transição que penaliza a diferença entre o caminho pela rede e a linha reta.
- **Prudência — só ajusta quando é seguro.** Um troço não é ajustado, e o motivo fica registado, quando:
  - não há estrada da rede por perto;
  - não há caminho plausível desde o ponto anterior;
  - outra estrada (com outra designação) é quase tão provável — fica "ambíguo";
  - o troço é curto demais.

  As duas faixas da mesma estrada não contam como ambiguidade.
- **`SegmentIndex.nearestPerLine`:** dá um candidato por **passagem** de cada linha.
  - **Problema encontrado com a rede real:** na A34, as duas faixas estão na mesma linha. Com um só candidato por linha, o algoritmo escolhia a outra faixa e cortava o percurso: só 86 % ficava ajustado, em vários bocados.
  - **Correção:** um candidato por passagem passou o resultado para 95 %, com os pontos por ajustar concentrados num nó.
- **Aplicação:**
  - pedido `match` no worker da rede;
  - `features/track/trackMatch.ts`: partes entre pausas e lacunas, junção, resumo, camada de exportação, e o resultado fica obsoleto quando o percurso muda;
  - bloco "Ajuste à rede (derivado)" na revisão do percurso;
  - camada azul tracejada no mapa;
  - camada "ajustada" na exportação GeoJSON.
- **O que nunca muda:**
  - as posições recebidas, a trajetória filtrada e a final;
  - a medição.

  A geometria ajustada não é gravada: volta a calcular-se a pedido.

**Testes:** +12:
- 8 no pacote geo: candidatos por linha e por passagem, ajuste com ruído, pontos fora da rede, ambiguidade entre estradas paralelas, faixas da mesma estrada, cadeia cortada e troço curto, casos vazios;
- 4 na aplicação: partes e precisão, junção sem ligar a pausa, exportação, obsolescência.

Resultado: 411 testes, `tsc` sem erros (web e geo), compilação OK.

**Verificação com a rede real** no navegador, com percursos sintéticos 6 m ao lado de estradas reais e sem gravar dados:

| Estrada | Ajustado |
|---|---|
| A34 | 95 % (ambíguo num nó) |
| EN270 | 100 % |
| ER225 | 100 % |
| IP8 | 100 % |

A distância média ao eixo ficou entre 3 e 6 m, e o comprimento ajustado ficou igual ao do percurso. A primeira chamada demora cerca de 1,3 s, porque inclui a construção do grafo; as seguintes demoram cerca de 10 ms.

**Falta:**
- ver o bloco da revisão com um percurso gravado num telemóvel (não há percursos neste navegador, e não foram criados);
- afinar os limiares com percursos de referência (E15).

### 5.19 Registo — E14, desempenho e UX de campo (2026-12-16)

**Auditoria com medições**, em dados sintéticos e num computador de 16 núcleos; num telemóvel conta-se com 4 a 6 vezes mais:

| Operação | Tempo |
|---|---|
| Geometria do percurso (10 000 pontos) | 1 ms |
| `measure` do percurso | 18 ms |
| Confiança do percurso | 30 ms (só na revisão) |
| Exportação das camadas | 117 ms |
| Linhas do relatório (5 000 elementos) | 55 ms |
| Relatório de 2 000 medições | 266 ms |
| Construção do motor PK com os marcos OSM | ≈ 1 000 ms |

- **Achado 1 — gravação:** durante a gravação, o resumo do percurso era calculado **duas vezes por posição** (painel e ecrã de gravação), cada uma com todos os segmentos geodésicos. Com 10 000 posições, isso dava cerca de 35 ms por segundo neste computador.
- **Achado 2 — motor PK:** o custo da calibração do OSM está na projeção e na validação dos marcos por estrada, não na construção dos eixos (cerca de 160 ms). Testei também uma correção a um agrupamento com cópias repetidas, mas não teve ganho medido e foi revertida.

**Implementado:**

- **`trackStats` com memória**, com resultado idêntico ao cálculo completo:
  - por estado dos pontos (o mesmo array não é resumido duas vezes);
  - por segmento: o comprimento fica associado ao objeto do ponto e só é reaproveitado se as coordenadas forem exatamente as mesmas.

  Resultado: cerca de 8 ms por posição com 10 000 posições, em vez de cerca de 35 ms. `measure` aceita uma função de distância opcional, por omissão a geodésica de sempre.
- **Listas grandes:** o inventário desenha 200 elementos de cada vez e a progressiva 300, com "Mostrar mais". O CSV e os relatórios têm sempre todos.
- **"Detalhes técnicos"** (fim do separador Camadas), só de leitura, para o apoio no terreno:
  - versão;
  - medições, percursos e posições, fotografias e espaço ocupado, elementos;
  - alterações por enviar e com erro;
  - motor PK: eixos, km de OSM e tempo de construção (novo `buildMs`);
  - GPS: estado e precisão **declarada**;
  - aparelho e navegador;
  - botão "Copiar para o apoio". Nada é enviado automaticamente.

**Testes:** +6 (`desempenho-e14.test.ts`):
- o resumo com memória é igual ao cálculo completo, posição a posição, em 10 000 posições;
- ponto movido, excluído e lacunas;
- a memória por estado;
- `measure` com distância própria;
- contagens locais e linhas dos detalhes técnicos.

O teste que comparava tempos foi retirado para não haver falhas intermitentes no CI; os números ficam aqui. Resultado: 417 testes, `tsc` sem erros (web e geo), compilação OK. "Detalhes técnicos" verificado a 320 px, sem sair da largura.

**Falta:** medir num telemóvel real (D2). O motor PK saiu do processo principal a seguir (§5.20).

### 5.20 Registo — E14, motor PK fora do processo principal (2026-12-16)

**Problema medido:** ao arrancar, e sempre que mudam referências ou conjuntos PK, `PkEngine.build` calibrava os 1 624 marcos OSM no processo principal, durante ≈ 1 s num computador de 16 núcleos (vários segundos num telemóvel). Nesse tempo a interface ficava parada. O custo está na projeção e na validação dos marcos por estrada (`calibrateReferences`); os eixos, por si, custam ≈ 160 ms.

**Solução**, sem mudar o algoritmo do motor PK:
- **Web Worker** `osmCalibWorker.ts`: carrega a rede (o mesmo ficheiro, já em cache) e corre a **mesma** `calibrateReferences` com as mesmas opções (`OSM_CALIB_OPTS`). As linhas de calibração vêm de `roadLinesOf`, partilhado com o carregamento do processo principal (`isCalibLine`).
- **Resultado transferível** (`osmCalibData.ts`): coordenadas e comprimentos acumulados em `Float64Array` transferidos, sem cópia. É reconstruído sem recalcular, porque `Route` aceita agora os comprimentos já calculados.
- **Chave de validação** (`osmCalibKey`): o motor só usa o resultado se tiver sido calculado exatamente com as mesmas referências (marcos OSM mais referências observadas válidas). Caso contrário, recalcula como antes.
- **Recurso:** sem Worker, ou se o Worker falhar, o cálculo é feito no processo principal, como antes. O último resultado fica em memória e é reutilizado enquanto as referências não mudarem; ligar ou desligar conjuntos importados não repete a calibração.
- **Detalhes técnicos:** mostram os dois tempos, por exemplo "construído em 0,0 s (+ 1,3 s em segundo plano)".

**Verificação no navegador:** os mesmos 90 eixos calibrados e 1 436 km de OSM de antes. No processo principal, a construção passou de ≈ 1,1 s para ≈ 0 s.

**Testes:** +5 (`pk-osm-worker.test.ts`, com a rede e os marcos **reais** de 6 estradas, incluindo faixas separadas):
- a calibração reconstruída (depois de `structuredClone`) é igual à direta: eixos, comprimentos, pontos de calibração, troços, cobertura e problemas;
- o motor com o pré-cálculo responde exatamente como o motor calculado no processo principal: `identify` em mais de 100 pontos, `findPk`, marcas de PK e relatório, com e sem referência observada;
- um pré-cálculo feito com outras referências é ignorado;
- a chave muda com qualquer alteração;
- linhas de calibração.

Os testes pesados (aqui e na E14) têm limite explícito de 30 s, porque com a bateria toda em paralelo passavam dos 5 s por omissão. Resultado: 422 testes (duas execuções completas), `tsc` sem erros (web e geo), compilação OK (worker com 177 kB, 63 kB comprimido, carregado só quando é preciso).

### 5.21 Registo — D5 e E12, áreas sem rede (2026-12-16)

**Auditoria da solução de mapas existente (antes de mexer):**

| Peça | Como estava | Avaliação |
|---|---|---|
| Aplicação (HTML, JS, CSS, ícones) | Guardada na instalação do service worker, por versão | Abre sem rede (versão publicada). Mantém-se. |
| Rede Rodoviária Nacional e marcos OSM | Guardados na instalação (`/data/`, ≈ 12 MB, uma só vez por versão dos dados) | O motor PK funciona sem rede. Mantém-se. |
| Mapa OpenFreeMap (vetorial, estilo, letras) | Só o que foi visto, até 2 500 mosaicos (mais antigos saem primeiro), renovado ao fim de 7 dias | Correto para um servidor público: não é descarregado em massa. Mantém-se (D5). |
| Imagem DGT (WMS, 512 px JPEG) | Igual, só o que foi visto (2 500 mosaicos) | **Lacuna:** sem rede só havia imagem onde se tinha passado com rede, e o limite de 2 500 rodava (uma área preparada podia ser substituída sem aviso). |
| Dados de campo (Dexie) | Medições, percursos, PK, elementos, fotografias, fila de envio: sempre no aparelho; pedido de armazenamento persistente | Correto. As áreas não podem pôr isto em risco: daí a reserva de espaço. |
| Consumo de dados | Medido: mosaicos DGT de 30–95 kB (≈ 60 kB), 0,2–1,9 s por pedido | Usado para as estimativas e para o ritmo da descarga. |
| Compatibilidade | Cache API e service worker: Chrome/Edge/Firefox Android e Safari iOS 16.4+. Em iOS, sem instalar no ecrã principal, o Safari pode apagar os dados de um site não usado durante 7 dias; `persist()` só a partir do Safari 17 | Recomendação: instalar a aplicação. Indicado no V19. |

**Decisão D5 (confirmada pelo utilizador em 2026-12-16):** áreas sem rede só com a **imagem DGT**, com limites; o mapa OpenFreeMap fica só com o que já foi visto.

**Implementado:**
- `features/offline/tiles.ts` (puro, testado):
  - mosaicos de um retângulo e do corredor de uma estrada;
  - URL **iguais carácter a carácter** aos que o MapLibre pede (mesma fórmula do `{bbox-epsg-3857}`; confirmado no navegador com 4 de 4 pedidos reais);
  - `checkArea`, com estes limites: 2 500 mosaicos por área, 600 MB no total, **300 MB sempre livres** para GPS, medições e fotografias, retângulo até 15 km, corredor até 300 m e níveis 12–19. Avisa com ligação móvel e em poupança de dados.
- `features/offline/areas.ts`:
  - base própria `roadmeasure-offline`, que não toca nas bases existentes, e cache própria `roadmeasure-areas`;
  - descarga com 2 pedidos de cada vez e uma pausa de 250 ms, que pára sem rede e pode ser cancelada;
  - **retoma** sem pedir de novo o que já está guardado;
  - só aceita respostas que sejam imagem (os erros WMS em XML não são guardados);
  - verificar (conta o que está mesmo guardado), apagar (mantém os mosaicos partilhados com outras áreas) e aviso ao fim de um ano.
- **Service worker:** os pedidos de imagem procuram primeiro a área guardada e são servidos daí sem pedir de novo. Os pedidos da própria descarga levam a marca `#rm-area` e passam direto, para não ocuparem o mapa visto. A cache das áreas nunca é apagada ao mudar de versão nem por "Apagar mapa guardado".
- **Painel "Áreas sem rede"** (Camadas): estrada e PK (usa o motor PK: só onde há PK calculável) ou zona visível, largura, pormenor máximo, estimativa (mosaicos, MB, minutos), confirmação, progresso, cancelar, retomar, verificar e apagar.

**Verificado no navegador:**
- **Versão compilada, numa origem à parte; a área de teste foi apagada no fim:** uma área de 11 mosaicos ficou completa. Um pedido de mapa foi servido pelo service worker a partir da cache das áreas, sem entrar no mapa visto. Ao apagar, ficaram 0 mosaicos.
- **Estimativa:** EN2 entre os PK 54 e 58, com 100 m para cada lado, dá 189 mosaicos (≈ 11 MB) no pormenor 18 e 556 (≈ 33 MB) no máximo.
- **Ecrã pequeno:** o formulário cabe a 320 px, depois de corrigidas as larguras mínimas do `fieldset` e dos campos.

**Testes:** +11 (`areas-offline.test.ts`; total 433, `tsc` sem erros em web e geo, compilação OK), cobrindo:
- BBOX do MapLibre;
- cobertura do corredor;
- os limites e os avisos;
- descarga, retoma, erros, falta de rede e cancelamento;
- remoção com mosaicos partilhados;
- regras do service worker.

**Limitações:**
- O modo "Mapa" e as legendas do modo "Híbrido" sem rede só existem onde já se passou com rede (D5).
- Acima do pormenor guardado, a imagem pode aparecer desfocada ou em branco sem rede.
- O comportamento sem rede num telemóvel real (modo de voo) só se confirma com o teste V19.

### 5.22 Registo — E12, pacote por levantamento (2026-12-16)

Terceira forma de escolher uma área sem rede: **Dados de um levantamento** (Camadas → Áreas sem rede).

- **O que entra:** as posições já guardadas no aparelho para esse levantamento:
  - medições não eliminadas;
  - percursos ainda sem medição (a gravar, pausados ou terminados sem medição), só com as posições aceites pelo filtro ou incluídas à mão, e partidos nas lacunas de sinal (a linha reta de uma lacuna não é coberta);
  - elementos do inventário não arquivados (também os ligados ao levantamento a partir de outro);
  - fotografias com posição.
- **Corredor:** 50–300 m à volta dos dados, com os mesmos níveis, estimativa, limites, avisos, descarga lenta e gestão das outras áreas. As linhas são simplificadas (vértices a menos de ¼ da largura) e os mosaicos comuns contam uma só vez.
- **Só leitura:** a base de medições não é alterada (testado: contagens de medições, fila de envio e histórico iguais antes e depois). Nada é inventado: só posições guardadas.
- **Sem dados:** a aplicação explica que o levantamento ainda não tem posições e sugere "Estrada entre PK" para preparar o trabalho.
- **Dados novos:** a área fica com o que existia quando foi criada; para os dados novos, cria-se outra área (os mosaicos já guardados não são pedidos de novo).

**Verificação no navegador** (versão compilada, numa origem à parte, com uma medição de teste de ≈ 2 km apagada no fim): a estimativa mostrou 1 medição, 111 mosaicos e ≈ 7 MB (100 m, pormenor 18). O painel cabe a 320 px.

**Testes:** +6 (`areas-levantamento.test.ts`; total 439, `tsc` sem erros, compilação OK), cobrindo:
- simplificação dos percursos;
- o que entra e o que não entra (eliminados, arquivados, descartados, excluídos, rejeitados);
- divisão nas lacunas;
- união dos corredores sem mosaicos repetidos;
- limites;
- leitura da base local sem alterações.

### 5.23 Registo — fotografias no relatório PDF (E7/E13, 2026-12-16)

Em **Medições → Relatório**, com **Fotografias** marcado, há agora a opção **Imagens no PDF** (ligada por omissão). O PDF ganha uma **folha de fotografias** depois da lista:
- 2 miniaturas por linha, cada uma com nº, hora, estrada/PK **estimados**, posição declarada e ligações;
- até 120 imagens por relatório, ≈ 30–60 kB cada, para o PDF não ficar enorme;
- as restantes são contadas ("N fotografia(s) sem imagem"), sem imagem inventada.

**Origem das imagens:** a cópia reduzida guardada no aparelho, reduzida outra vez para ≤ 640 px (JPEG 70 %). O original não é lido nem alterado, e a nota do relatório lembra o SHA-256. Fotografias sem cópia reduzida legível (ex.: HEIC importado num computador) ficam sem imagem.

**PDF:** o escritor próprio (sem bibliotecas) passou a aceitar JPEG, inserido tal como está (filtro DCTDecode, RGB ou cinzento; CMYK recusado). Cada página só referencia as imagens que usa. Sem a opção, o PDF fica igual ao anterior. O Excel e o CSV não mudam.

**Verificação:** PDF gerado no navegador com um JPEG verdadeiro e aberto no visualizador de PDF do Chrome: as miniaturas aparecem no sítio certo, com legenda e "2 de 3".

**Testes:** +5 (`relatorio-fotos-pdf.test.ts`; total 444), cobrindo:
- leitura do JPEG: base, progressivo, cinzento, CMYK recusado, não-JPEG;
- bytes inseridos intactos, `/Length` e xref certos com dados binários;
- recursos só nas páginas que usam a imagem;
- contagem das fotografias sem imagem;
- várias páginas.

### 5.24 Registo — edição dos pontos de um elemento linear (E9, 2026-12-16)

Na ficha de um elemento linear há agora **Editar pontos da linha**. O botão antigo passou a chamar-se **Redesenhar** e continua disponível.

**Edição no mapa:**
- arrastar um ponto move-o, e o mapa não se desloca durante o arrasto;
- tocar no ponto do meio de um troço acrescenta um ponto;
- tocar num ponto seleciona-o (laranja) para **Apagar ponto**; a linha nunca fica com menos de 2 pontos;
- **Desfazer** volta atrás passo a passo (um arrasto conta como um passo);
- tocar fora dos pontos não acrescenta nada.

**Ao guardar:**
- fica uma só revisão, com o motivo "Vértices da linha alterados no mapa" no histórico;
- a posição passa a "indicada no mapa" (a precisão GPS deixa de se aplicar) e a estrada e o PK estimados são recalculados, como em qualquer alteração de posição;
- guardar sem alterações não cria revisão; **Cancelar** não altera nada.

**Verificação:** versão compilada, numa origem à parte, com um elemento de teste apagado no fim (com o histórico e a fila de envio):
- arrastar o 1.º ponto, inserir no ponto médio (3 → 4 pontos), apagar e desfazer (4 → 3 → 4), guardar;
- resultado: revisão 2, histórico com o motivo e estrada recalculada (EN1).

**Testes:** +5 (`elementos-vertices.test.ts`; total 449).

### 5.25 Registo — outros levantamentos no mapa (E8, 2026-12-16)

Em **Camadas → Outros levantamentos** há a opção **Medições e fotografias dos outros levantamentos**, desligada por omissão.

**O que mostra:** as medições não eliminadas (incluindo os percursos terminados, partidos nas pausas) e as fotografias com posição de todos os levantamentos deste aparelho que não estão eliminados, exceto o ativo.
- Aparecem a cinzento tracejado, por baixo das camadas do levantamento ativo.
- Tocar num deles abre uma pequena janela com o levantamento, o nome, o tipo, a quantidade, a estrada e a data, e o aviso de que é só para consulta. Para alterar, é preciso tornar esse levantamento o ativo.
- O PK das fotografias aparece como "estimado".

**Funcionamento:**
- Só lê a base local: não escreve nem envia nada (testado: medições e fila de envio iguais antes e depois).
- Recarrega ao mudar de levantamento ativo e no fim de cada sincronização.

**Verificação:**
- No navegador do utilizador: a opção mostra "não têm medições nem fotografias com posição" (só existe o "Projeto local").
- Na versão compilada, numa origem à parte, com um levantamento e uma medição de teste apagados no fim: a linha aparece a cinzento tracejado e a janela mostra o levantamento, o nome, "Linha · 184,02 m · EN1" e a data.

**Testes:** +4 (`outros-levantamentos.test.ts`; total 453).

**Acrescento (2026-12-16):** na E8, a camada passou a incluir os percursos ainda sem medição (a gravar, em pausa ou terminados sem medição) dos outros levantamentos. Entram só as posições aceites pelo filtro ou incluídas à mão, partidas nas lacunas de sinal. Os descartados ficam de fora. +2 testes (total 459).

### 5.26 Registo — histórico de alterações no relatório (E13, 2026-12-16)

Em **Medições → Relatório** há a opção **Histórico de alterações**, desligada por omissão.
- **PDF:** secção "Histórico de alterações (N)".
- **Excel:** folha **Histórico**, com filtro.

**O que entra:** todas as entradas do histórico guardado neste aparelho, só das medições e dos elementos incluídos no relatório (com a numeração do relatório), por ordem de tempo. Cada entrada tem:
- data, item, ação, autor e revisão;
- o que mudou, como "campo: antes → depois" (PK no formato 12+350; geometrias resumidas ao número de pontos; textos longos cortados);
- o motivo.

**O que não faz:** só lê o histórico; nada é reconstruído nem inventado. Uma medição ou um elemento recebido de um colega só tem neste aparelho o histórico registado ao recebê-lo (ação "Recebida").

**Verificação:** PDF gerado no navegador e aberto no visualizador do Chrome, com entradas de medição e de elemento, motivos e alterações legíveis.

**Testes:** +4 (`relatorio-historico.test.ts`; total 457), cobrindo:
- formatação dos valores;
- seleção e ordem das entradas;
- leitura do histórico real criado pelas funções da aplicação, sem tocar na fila de envio;
- secção do PDF e folha do Excel;
- relatório sem a opção igual ao anterior.

### 5.27 Correção — fotografias fora do relatório sem aviso (V16, 2026-12-16)

**Resultado do teste do utilizador (V16):** as fotografias não apareceram no PDF. Os restantes pontos da V16 passaram.

**Causa:** com estrada e intervalo de PK escolhidos, só entram as fotografias cuja estrada e cujo PK *estimados no local* estão dentro do intervalo. As fotografias tinham sido tiradas longe do PK da medição (confirmado pelo utilizador) e ficaram de fora sem qualquer aviso.

**Correção (v0.14.3):**
- **Aviso:** antes de gerar, o painel mostra quantas fotografias entram. As que ficam de fora são avisadas no painel e na secção "Fotografias" do PDF, com o motivo: sem estrada/PK estimado, noutra estrada, fora do intervalo de PK ou fora do período.
- **Fotografias ligadas:** as ligadas a uma medição ou a um elemento incluídos no relatório entram sempre, mesmo fora do intervalo.
- **Nome da estrada:** passou a ser comparado sem espaços ("EN 1" = "EN1").
- **Miniaturas:** sem cópia reduzida legível, passam a ser feitas a partir do original (só lido, nunca alterado). A mensagem final indica quantas ficaram com imagem.

**Testes:** +3 (`relatorio-fotos-selecao.test.ts`; total 462).

**Decisão do utilizador (2026-12-16, v0.14.4):** as fotografias do levantamento entram **sempre** no relatório, mesmo longe da estrada/PK escolhidos. O filtro de estrada/PK deixou de as excluir:
- as que estão fora ficam assinaladas, com o motivo: "Fora da estrada/PK escolhidos (sem estrada/PK estimado no local | noutra estrada | fora do intervalo de PK)". A indicação aparece na lista e na folha de fotografias do PDF, e numa coluna própria no Excel;
- só o filtro de período (datas), quando indicado, exclui fotografias, e isso é avisado;
- o teste antigo que esperava a exclusão por estrada/PK foi ajustado a esta decisão: passa a verificar que a fotografia entra e fica assinalada.

### 5.28 Registo — validação no telemóvel (2026-12-16)

O utilizador validou no telemóvel todos os testes do guia, de V10 a V20. V16 foi validado depois da correção das fotografias (v0.14.4). V1–V9 já estavam validados.

Passam a 100 %: E1, E2, R, E4, E5, E8, E10, E12, E13 e E14. Continuam por fazer:
- E3/E11: afinar os limiares com percursos de referência (E15);
- E7: receber as fotografias dos colegas;
- E9: símbolos por tipo e receber elementos de levantamentos ligados.

### 5.29 Registo — símbolos por tipo no mapa (E9, 2026-12-16, v0.15.0)

- **Pontos:** cada tipo do catálogo tem uma forma **genérica**: triângulo, círculo, quadrado, retângulo, losango, estrela, grelha, gota, hexágono, barra ou seta. As formas não reproduzem os sinais oficiais (D4). O enchimento é a cor da categoria e o contorno a cor do estado. Os tipos acrescentados no aparelho, ou vindos de outro, usam o círculo.
- **Imagens:** são criadas a pedido no mapa (`styleimagemissing`). O nome da imagem é validado antes de desenhar.
- **Linhas:** o traço segue o tipo: contínua, tracejada (linha descontínua, passadeira), mista ou pontilhada (balizas).
- **Legenda:** "Símbolos por tipo" em Camadas → Inventário.
- **Dados:** os elementos não mudam; só muda o desenho.
- **Verificação (versão compilada, 4173):** 5 pontos e 4 linhas de teste mostraram as formas e os traços certos. O toque num símbolo seleciona-o (halo azul) e abre o elemento. Os dados de teste foram apagados.
- **Testes:** +4 (`elementos-simbolos.test.ts`; total 466).

### 5.30 Registo — receber as fotografias dos colegas (E7, 2026-12-16, v0.16.0)

- **O que faz:** em cada sincronização, cada membro de um levantamento partilhado lista a pasta do levantamento no contentor privado `fotografias`. Descarrega as fotografias que ainda não tem: os dados (.json) e a **cópia reduzida** (.jpg). O original continua só no aparelho de quem tirou a fotografia (D3).
- **Fotografias recebidas:** ficam marcadas como recebidas. O painel diz "Recebida de …: aqui está só a cópia reduzida" e não mostra "Original" nem "Verificar original". A exportação ZIP de originais lista-as como em falta. Miniaturas, mapa e relatório PDF usam a cópia reduzida.
- **Alterações:** quem tirou a fotografia pode alterar a nota, as ligações ou eliminá-la. Essas alterações chegam aos outros membros pela data do ficheiro de dados. Uma fotografia recebida e alterada aqui, ainda por enviar, não é sobreposta. As fotografias tiradas neste aparelho nunca são tocadas.
- **Limite:** no máximo 60 fotografias novas por sincronização, para poupar dados móveis. As restantes chegam nas sincronizações seguintes, com aviso.
- **Segurança:** só aparece o que as políticas da migração 0008 deixam ler (membros do levantamento). Os dados recebidos são validados campo a campo: id igual ao nome do ficheiro, SHA-256 em hexadecimal, posição dentro dos limites; uma posição impossível fica sem posição, nunca inventada.
- **Base central:** não há migração nova; usa a listagem do Supabase Storage com a sessão do utilizador.
- **Limitação conhecida:** as alterações feitas por um editor a uma fotografia de outro colega não voltam ao aparelho de quem a tirou (essa fotografia é "deste aparelho" e não é sobreposta).
- **Testes:** +4 (`fotografias-rececao.test.ts`, PostgreSQL real com as permissões do contentor): o leitor recebe só a cópia reduzida; nada é reenviado; as alterações chegam; quem não é membro não vê nada; validação dos dados. Total 470. **Falta:** o teste com duas contas reais (V22). A listagem real do Supabase Storage só é exercitada aí.

### 5.31 Registo — ferramenta de validação em campo (E15, 2026-12-16, v0.17.0)

- **O quê:** a revisão do percurso tem o bloco "Comparar com referência (validação E15)". A referência é uma medição do levantamento (ex.: o bordo da estrada desenhado sobre o ortofotomapa de 25 cm) ou um ficheiro GeoJSON, GPX ou KML em WGS84.
- **Medida:** a distância perpendicular de cada posição **usada** à referência: média, mediana, P95, máximo e percentagem a ≤ 2, 5 e 10 m. Também a diferença de comprimento no troço comum. As posições para lá das pontas da referência não entram e são contadas à parte. Os resultados descarregam-se em CSV.
- **Princípios:** só lê, nada no percurso nem na medição é alterado. A precisão **declarada** pelo aparelho não entra: é a distância medida. O resultado depende da qualidade da referência e não é uma garantia de precisão. Coordenadas inválidas no ficheiro (ex.: PT-TM06 em vez de graus) são recusadas, nunca corrigidas.
- **Verificação:** o bloco foi montado isolado no servidor de desenvolvimento, com dados em memória (nada gravado). Com desvios conhecidos de 0, 1,2 e 2,4 m deu média 1,4 m, mediana 1,2 m e P95 2,4 m, como esperado.
- **Testes:** +5 (`comparacao-referencia.test.ts`; total 475).
- **Falta (utilizador):** executar a V23 com percursos reais e enviar os CSV. Só depois se afinam os limiares de E3, E4 e E11, e a E15 fica concluída.

### 5.32 Registo — elementos nos levantamentos ligados (E9, 2026-12-17, v0.18.0)

- **O quê:** um elemento ligado a outro levantamento ("Também nos levantamentos") passa a chegar aos membros desse levantamento, mesmo que não sejam membros do levantamento de origem. Recebem-no **só para consulta**: alterar continua a exigir ser dono ou editor do levantamento de origem.
- **Migração 0010** (não destrutiva, repetível, a aplicar pelo utilizador — GUIA §0.9):
  - nova coluna `rm.elements.surveys_verified`, sempre recalculada por um gatilho; o valor enviado pelo cliente é ignorado;
  - uma ligação nova só fica confirmada se quem a grava for dono ou editor do levantamento ligado; uma ligação já confirmada mantém-se quando outro editor altera o elemento; retirar a ligação retira a leitura;
  - as ligações não confirmadas continuam guardadas em `surveys`: nada se perde, só não dão acesso;
  - ligações anteriores à 0010: confirmadas se o autor do elemento era dono/editor do levantamento ligado; esses elementos são anunciados de novo no registo de alterações, com a mesma revisão, para chegarem aos aparelhos dos colegas;
  - regras de leitura de `rm.elements` e `rm.change_log` alargadas às ligações confirmadas; `rm.sync_pull` de um levantamento inteiro inclui os elementos ligados a ele.
- **Aplicação:** um elemento de um levantamento que não está no aparelho já não cria um projeto "Projeto partilhado" fantasma; fica com o id do servidor, aparece no levantamento ligado e qualquer alteração é recusada com uma mensagem clara. **Correção encontrada pelo caminho:** ao enviar, as ligações a levantamentos que não estão no aparelho (feitas por um colega) eram descartadas em silêncio; agora mantêm-se.
- **Princípios:** nenhuma regra de escrita foi alargada; quem está fora dos dois levantamentos continua a não ver nada; sem dados apagados nem revisões alteradas.
- **Testes:** +7 (`elementos-ligados.test.ts`, PostgreSQL real em PGlite antes e depois da 0010, aplicada duas vezes, com quatro contas: dono, leitor do levantamento ligado, editor da origem e um estranho; total 482).
- **Migração 0010 aplicada pelo utilizador no Supabase (2026-12-17).**
- **Falta (utilizador):** fazer a V24.

### 5.33 Registo — exportação GeoPackage (E13, 2026-12-17, v0.19.0)

- **Pedido:** o utilizador validou V21–V24 e pediu o GeoPackage (antes "só se for pedido").
- **O quê:** botão **GeoPackage** no painel "Relatório (PDF / Excel)". Usa a mesma seleção do relatório (tipos, estrada, intervalo de PK, período; elementos e fotografias se marcados) e gera um `.gpkg` (OGC GeoPackage 1.3) no aparelho, sem rede.
- **Conteúdo:** tabela `medicoes` (os mesmos atributos do GeoJSON, com comprimentos e áreas geodésicos); `elementos` (sem os arquivados; PK com proveniência "estimado"/"indicado", levantamento de origem e "também em"); `fotografias` (posição declarada, estrada/PK estimados, SHA-256 do original, se foi recebida de um colega, motivo se está fora da seleção; sem a imagem). Há também a tabela de atributos `roadmeasure_info`, com projeto, autor, data, versão, sistema de coordenadas, filtros e os avisos sobre PK estimados e precisão GPS declarada.
- **Técnica:** SQLite via sql.js (já usado para ler GeoPackage; sem dependência nova nem serviço externo); `gpkg_spatial_ref_sys` (−1, 0, 4326), `gpkg_contents` com a extensão de cada camada, `gpkg_geometry_columns`; geometria com cabeçalho "GP" (envelope XY) e WKB; application_id "GPKG", user_version 10300. WGS84 (EPSG:4326) sem reprojeção. Camadas vazias não são criadas. O WASM (≈ 690 kB, 340 kB comprimido) só é carregado ao gerar e fica na lista do service worker, para funcionar sem rede.
- **Princípios:** PK sempre indicados como estimados quando calculados; fotografias sem posição não recebem uma posição inventada (ficam de fora e a mensagem diz quantas).
- **Verificação:** no servidor de desenvolvimento, com dados só em memória: 45 kB gerados e lidos de volta pelo leitor de GeoPackage da aplicação (EPSG:4326, comprimento 851,442 m igual). Na compilação, o WASM e o módulo constam da lista do service worker. Botão visível no painel.
- **Testes:** +4 (`relatorio-gpkg.test.ts`: estrutura OGC, `PRAGMA integrity_check` e `foreign_key_check`, leitura de volta de linhas, polígonos, multilinhas e multipontos, atributos, cabeçalho e envelope, nomes de colunas; total 486).
- **Validação (2026-12-17):** GUIA 7.11 feito pelo utilizador no QGIS 3.x com um relatório real: camadas, EPSG:4326, posição, atributos e metadados corretos; `$length` elipsoidal do QGIS igual ao `comprimento_m` (3243,887 m). Fica por fazer, opcionalmente, a geração sem rede no telemóvel.

### 5.34 Registo — posição no mapa e modo carro (2026-12-17, v0.20.0)

- **Pedido:** em alguns testes o ícone da posição não aparecia até se tocar outra vez no botão; e seguir a localização como um GPS de carro.
- **Causas prováveis (não reproduzidas num telemóvel real):** (1) ao voltar de segundo plano, alguns telemóveis deixam de entregar posições à vigilância já aberta, sem erro; (2) o mapa podia não redesenhar ao regressar à página até haver interação (o toque no botão forçava o desenho); (3) a posição só era redesenhada quando chegava uma posição nova.
- **Correções:** ao voltar à aplicação, se a última posição tiver mais de 10 s, a vigilância é recriada (`RESUME_STALE_MS`); o mapa é redimensionado e redesenhado ao voltar (`visibilitychange`, `pageshow`, `webglcontextrestored`) e a posição reposta; as camadas do GPS ficam sempre por cima das outras; sem posições há mais de 15 s, o ponto fica **cinzento** e sem seta de rumo (nunca parece atual uma posição antiga).
- **Modo carro:** o botão GPS alterna seguir (norte para cima) → **Carro** (rumo para cima, inclinação 50°, posição abaixo do centro, zoom mínimo 17, movimento contínuo entre posições, ecrã mantido ligado com Wake Lock se o navegador deixar) → seguir. Rumo do aparelho com velocidade ≥ 5 km/h; sem ele, calculado entre posições afastadas mais de 8 m e mais do que a precisão declarada; parado, mantém o último rumo. Arrastar o mapa deixa de seguir; inclinar à mão ou "Repor o norte" sai do modo carro. No painel do GPS, as três opções (não seguir, seguir, carro) substituem a caixa "Manter o mapa centrado".
- **Verificação:** no servidor de desenvolvimento com posições simuladas só em memória: seguir centra na posição; modo carro com rumo 90° → mapa a 90°, inclinação 50°, posição a 72 % da altura; 16 s sem posições → ponto cinzento sem seta; regresso ao norte (0°, 0°) e o mapa apanha a última posição recebida durante a animação; arrastar desliga o seguimento. Sem erros do código na consola.
- **Testes:** +12 (`gps-seguir.test.ts`: rumo do aparelho e calculado, ruído e precisão, parado, normalização, posição antiga, duração, modos, retoma da vigilância ao voltar à aplicação).
- **Falta (utilizador):** V25 no telemóvel, no carro (GUIA, Parte 6B).

### 5.35 Registo — medir entre 2 pontos em três passos (2026-12-17, v0.21.0)

- **Pedido:** substituir o "+ GPS" da ferramenta "2 pontos" por três botões claros: **Iniciar**, **Adicionar ponto** e **Finalizar**, só com as ações válidas em cada etapa.
- **Lógica existente reaproveitada:** o "+ GPS" era `addVertex(posição, precisão declarada)` do `measureStore`, que já marca a origem "gps" e guarda a pior precisão; o "Concluir" é `finish()` (linha reta ou pela estrada, histórico e fila de sincronização). Nenhum dos dois foi alterado.
- **O quê:** escolher **Medir → 2 pontos** abre um painel novo (`TwoPointPanel.tsx`) só com **Iniciar** (e a escolha pela estrada / linha reta). **Iniciar** liga o GPS e abre o rascunho sem pontos (`startDraw`). Durante a medição: **Adicionar ponto** (ativo só com posição GPS com menos de 15 s e até 2 pontos) e **Finalizar** (ativo com os 2 pontos). Depois de guardar, o painel mostra o resultado e **Iniciar nova medição**. ✕ cancela (com confirmação se já houver pontos) ou fecha. Tocar no mapa continua a colocar pontos depois de Iniciar, como antes. Estado novo `twoPoint` no `measureStore` (`setup` / `done`); as outras ferramentas (linha, área, contar, percurso) e a edição de uma medição de 2 pontos mantêm o painel anterior, com o "+ GPS".
- **Verificação:** no servidor de desenvolvimento (só até antes de Finalizar, sem guardar) e na versão compilada (Finalizar, com os dados apagados no fim), com posições simuladas, em tamanho de computador e de telemóvel: só Iniciar antes; Iniciar sem pontos; Adicionar ponto desativado sem posição; 2 pontos → 245,00 m e rumo 66°; Finalizar → "Distância 1", origem "gps", GPS ± 6 m, registo no histórico e na fila de sincronização; Iniciar nova medição sem pontos. No telemóvel os botões ficam um por linha.
- **Testes:** +7 (`medir-2-pontos.test.ts`).
- **Falta (utilizador):** V26 no telemóvel, ao ar livre.

### 5.36 Registo — acesso sem o link do GitHub (2026-12-17, v0.22.0)

- **Pedido:** facilitar a entrada na aplicação sem o link do GitHub, com as três opções: instalação, QR e endereço próprio.
- **Instalação:** faixa "Instale o RoadMeasure" sob o cabeçalho, com o botão **Instalar** no Android/Chrome (usa o pedido de instalação do navegador, que já existia) e as instruções no iPhone/iPad (Safari). Não aparece a quem já instalou nem durante a gravação de um percurso. "Agora não" esconde-a 30 dias.
- **QR:** ☰ → **Partilhar a aplicação**: QR e link, Copiar, Partilhar… (partilha do sistema, quando existe) e Descarregar QR (PNG, 1024 px). Gerado no aparelho com `qrcode-generator` (MIT, sem serviços externos). QR para imprimir em `docs/acesso/qr-roadmeasure.svg` (`scripts/qr.mjs`).
- **Endereço próprio:** a compilação já aceitava outra pasta (`RM_BASE_PATH`). Acrescentado: `VITE_APP_URL` (endereço preferido), com o QR a apontar para ele e, no endereço antigo, a faixa "A aplicação tem um endereço novo" (nunca em localhost), a lembrar que é preciso sincronizar antes de mudar, porque os dados ficam por endereço; `public/_headers` (sem cache para o service worker e a página no Cloudflare Pages/Netlify; o GitHub Pages ignora-o); variável `VITE_APP_URL` no `pages.yml`. Passo a passo (Cloudflare Pages grátis, domínio opcional, transição) em `docs/ACESSO.md`. A entrada é por e-mail e palavra-passe, por isso o Supabase não precisa de URLs novos.
- **Verificação:** janela Partilhar com o QR no servidor de desenvolvimento e na versão compilada, em tamanho de computador e de telemóvel; PNG gerado (30 KB); Esc fecha. Faixa de instalação na versão compilada, com o pedido de instalação simulado (o painel do navegador não o emite) e "Agora não" a escondê-la.
- **Testes:** +7 (`acesso.test.ts`: os QR da aplicação e o impresso são lidos de volta com `jsqr` e dão o endereço exato; normalização; aviso de mudança só no endereço antigo e nunca em localhost; deteção do Safari do iPhone/iPad; "Agora não" 30 dias).
- **Falta (utilizador):** V27; criar a conta no Cloudflare Pages e, se quiser, comprar o domínio (`docs/ACESSO.md`).

### 5.37 Registo — botão "Instalar a aplicação" (2026-12-17, v0.23.0)

- **Pedido:** uma opção para instalar a aplicação no telemóvel. A faixa da v0.22.0 só aparecia quando o navegador oferecia a instalação, e não voltava depois de "Agora não".
- **O quê:** botão **⤓ Instalar a aplicação** sempre visível no fundo do menu lateral, ao lado de **Partilhar a aplicação** (`InstallDialog.tsx`). Com o pedido de instalação do navegador disponível: **Instalar agora**, com a mensagem de instalada ("feche o navegador e abra pelo ícone") ou de cancelada. Sem ele: passos para o aparelho detetado (`installPlatform`: iPhone/iPad Safari ou outro navegador, Android Chrome, Samsung Internet ou Firefox, computador), e os dos outros aparelhos em "Outro aparelho ou navegador". Aberta pelo ícone, diz que já está instalada. Antes, `install()` sem pedido do navegador não fazia nada; agora há sempre passos.
- **Verificação:** no servidor de desenvolvimento, em tamanho de telemóvel (Android) e de computador: passos certos; com o pedido de instalação simulado, "Instalar agora" chama-o, e as mensagens de instalada e de cancelada aparecem.
- **Testes:** +1 (`acesso.test.ts`: escolha dos passos por aparelho e navegador).

### 5.38 Registo — passos de instalação no iPhone com iOS 26 (2026-12-17, v0.23.1)

- **Problema relatado:** o botão Partilhar junto à barra do endereço não aparece no telemóvel. No Safari do iOS 26, o Partilhar (□↑) deixou de estar na barra e passou para o menu **⋯** ao lado do endereço.
- **Correção:** os passos do iPhone/iPad (janela Instalar, faixa e documentação) indicam **⋯ → Partilhar → Adicionar ao ecrã principal** (com "Ver mais" e "Abrir como app web"), e mantêm o caminho □↑ das versões anteriores. Para Chrome/Edge no iOS, se o □↑ não estiver visível, o caminho é ⋯ → Partilhar.

### 5.39 Registo — iPhone: instalar pelo Partilhar do Safari (2026-12-17, v0.23.2)

- **Problema (vídeo do utilizador, iPhone com iOS 26):** foi usado o botão "Partilhar…" da janela Partilhar a aplicação (Web Share). A lista do sistema mostrou contactos e ações, mas não "Adicionar ao ecrã principal": o iOS não inclui essa opção na partilha aberta por uma página. Neste iPhone, a barra do Safari mostra ‹ › [≡ endereço ↻] ⧉, sem □↑ à vista.
- **Correção:** os passos (janela Instalar, faixa, janela Partilhar e documentação) dizem que tem de ser o Partilhar do Safari (ícone ≡ ou ⋯ junto ao endereço → Partilhar → Adicionar ao ecrã principal) e que o "Partilhar…" da aplicação só envia o link.

### 5.40 Registo — aplicação instalada no iPhone: barra de cima escondida (2026-12-17, v0.23.3)

- **Problema (captura do utilizador, iPhone, aplicação instalada):** a barra de cima (menu, pesquisa, Entrar) ficava debaixo da barra de estado do iOS. Com `apple-mobile-web-app-status-bar-style: black-translucent` e `viewport-fit=cover`, a página ocupa também a zona da barra de estado, mas o esquema não reservava as zonas seguras.
- **Correção:** `#root` com `padding: env(safe-area-inset-*)` (cima, direita, baixo, esquerda), em `index.css`. O menu do projeto (`fixed`, no telemóvel) desce o mesmo valor. No navegador normal e no computador estes valores são 0: nada muda.
- **Verificação:** no servidor de desenvolvimento, em tamanho de telemóvel com as zonas simuladas (47 px em cima, 34 px em baixo), a barra de cima começa aos 47 px e a barra de estado da aplicação acaba acima da barra inicial. Falta confirmar no iPhone real.

### 5.41 Registo — rotunda e meia rotunda sobre a ortofoto (2026-12-17, v0.24.0)

- **Pedido:** ferramenta de medição por ortofoto (larguras de rua, rotundas, meias rotundas). Durante a implementação o utilizador **retirou as larguras**: ficam só comprimentos, ou seja, o **perímetro da rotunda** e o **comprimento do arco da meia rotunda**, sem mostrar diâmetro nem raio.
- **Auditoria antes de implementar:** reaproveitados o motor geodésico (`@roadmeasure/geo`, Karney), o desenho no mapa (`useDrawing`/`measureLayer`: tocar, arrastar, inserir, desfazer), o rascunho e a gravação (`measureStore`: histórico, fila de sincronização), as quantidades e as exportações. Não foi criado outro mecanismo de mapa nem de cálculo.
- **Fontes de imagem (licenças verificadas):** Ortos2021 da DGT (25 cm, Continente; serviço sem restrições declaradas; licença formal a confirmar com a DGT). A **OrtoSat2023 não pode ser usada comercialmente** (licença Airbus/DGT, art. 1.2 a): fica só como consulta e as ferramentas recusam-na. OpenAerialMap não foi integrada (cobertura pontual; ver INTEGRACOES §12). Não se usa Google, Bing nem serviços pagos.
- **Cálculo (`packages/geo/src/circle.ts`):** os pontos passam para um plano local (azimutal equidistante com distâncias e azimutes geodésicos; erro < 1 mm até 500 m) e ajusta-se um círculo (Kåsa + Gauss-Newton). Rotunda: perímetro 2πR. Meia rotunda: R × ângulo do 1.º ao último ponto, pelo lado dos pontos intermédios. Sempre em metros, nunca em píxeis. Avisos: pontos em menos de meia volta, menos de 5 pontos, pontos fora de um círculo, arco < 30°. Erros: menos de 3 pontos, pontos alinhados, pontos fora de ordem (meia rotunda).
- **Incerteza (~95 %):** cada ponto vale o maior entre a resolução da imagem (0,25 m) e um píxel do ecrã ao zoom atual; combina-se com o afastamento dos pontos ao círculo. Verificada por simulação (400 marcações com ruído gaussiano: o intervalo cobre > 90 %).
- **Gravação:** tipos novos `rotunda` e `meia-rotunda`; coordenadas dos pontos marcados; metadados na coluna `route` (método, "estimativa", imagem, ano, resolução, zoom, metros por píxel, incerteza, ângulo, afastamento, hora), recalculados a cada edição. Servidor: **migração 0011** (não destrutiva: valores novos no tipo e regra da geometria; funções inalteradas). Sem a 0011, a rotunda é recusada e fica na fila, sem perda.
- **Identificação:** "Rotunda (ortofoto)" / "Meia rotunda (ortofoto)" nas listas; detalhe com "Estimativa por imagem aérea… sem precisão topográfica", a imagem e a incerteza; nota própria no relatório; GeoJSON/GeoPackage com o círculo/arco ajustado, os pontos marcados e os metadados.
- **Segurança da medição:** **Concluir** desativado se o mapa não mostrar a ortofoto, se a imagem for só de consulta, se o zoom for < 16, se os pontos estiverem fora da cobertura ou se o serviço da imagem estiver em falha.
- **Incidente encontrado na verificação:** os certificados TLS dos servidores da DGT expiraram a 17/12/2026 (≈ 12:54). A ortofoto não carrega, nem no site publicado. Acrescentado um aviso geral no mapa ("o serviço da DGT não está a responder", com "Mudar para Mapa"), em vez do mapa preto sem explicação.
- **Verificação:**
  - Testes: 20 do cálculo (`circle.test.ts`: ruas em curva, rotundas, meias rotundas, zoom, conversão de coordenadas, cobertura estatística) e 12 da aplicação (`rotundas.test.ts`: fluxo, metadados, licenças, bloqueios, exportação, servidor antes e depois da 0011).
  - Navegador, telemóvel (375×812): menu com as duas ferramentas, 6 pontos → 72,57 m (esperado ≈ 72,4 m pela escala do ecrã); Concluir bloqueado pela falha da DGT.
  - Tablet (768×1024): meia volta com 5 pontos → 71,42 m (esperado 71,45 m).
  - Versão compilada: rotunda guardada desenhada (círculo, pontos, 87,96 m) e detalhe com imagem, zoom e incerteza; registo de teste apagado.
- **Por fazer — não concluída:** **validação com a ortofoto real** (a 18/12/2026 a DGT já renovou o certificado, mas a camada de 2021 vem em branco de Santarém para sul; possível só a norte) e comparação com rotundas de dimensão conhecida (V28); 0011 aplicada pelo utilizador a 2026-12-17; falta confirmar por escrito com a DGT a licença do Ortos2021 para uso comercial.

### 5.42 Registo — cartografia atualizada (2026-12-18, v0.25.0)

- **Auditoria.** As ruas e nomes já vinham do OpenStreetMap (OpenFreeMap); a posição GPS já era a nativa do aparelho, em tempo real (`gpsStore`), e não foi alterada. Três causas para o mapa desatualizado:
  1. o service worker servia durante 7 dias o índice guardado (`/planet`), que diz qual é a versão atual do mapa: só mudava na abertura seguinte a esse prazo;
  2. o OpenFreeMap publica uma versão por semana, à terça, com a cópia do OSM da segunda-feira anterior: 8 a 15 dias de atraso;
  3. o estilo dava prioridade aos nomes em inglês (`name_en`): "Lisbon".
- **Correção.** Índice e estilo pedidos primeiro à rede (5 s de espera, depois o guardado). Com a aplicação aberta, verifica ao abrir, ao voltar a ter rede, ao voltar à aplicação e de 6 em 6 horas; a versão nova é aplicada sem recarregar. Nomes locais (`name:pt`, `name`).
- **Alterações recentes.** Uma vez por dia o GitHub Actions atualiza por diffs o extrato de Portugal do Geofabrik (pyosmium), separa as vias alteradas depois da versão semanal (`scripts/osm-recente.mjs`) e publica `mapa/recentes.json`. A aplicação desenha-as por cima do mapa e guarda-as para uso sem rede.
- **Sem rede.** Os mosaicos de uma versão nunca mudam: não se pedem de novo. Se a versão mudar e faltar rede, serve o mesmo mosaico da versão anterior.
- **Medições e PK.** O mapa é só desenho. As medições pela estrada e os PK usam a Rede Rodoviária Nacional (`data/rrn.geojson`, IP, 15/04/2026: continua a ser a última publicada), que só muda com a aplicação. Um teste impede que esses módulos passem a depender do mapa.
- **Interface.** Camadas → Atualização do mapa: data dos dados, alterações recentes, última verificação, "Verificar agora" e "Comunicar erro ao OpenStreetMap".
- **Limites.** Uma rua que ninguém corrigiu no OSM continua errada. Nas vias com traçado alterado, o traçado antigo pode ver-se por baixo até à versão semanal seguinte; vias apagadas no OSM também só desaparecem nessa altura. As imagens aéreas (2021 e 2023) não mudam com isto.

### 5.43 Registo — notificações de partilha (2026-12-18, v0.26.0)

- **Auditoria.** A partilha existia (0004: só o dono adiciona), sem qualquer aviso: o colega só via o projeto novo na lista depois de sincronizar. Não havia Realtime, push nem central.
- **Servidor (migração 0012, não destrutiva).** Gatilho em `rm.project_members`: cria o aviso seja qual for o caminho da partilha, nunca impede a partilha, e só admite um aviso por ler por pessoa e projeto. Leitura só do próprio e só com acesso atual ao projeto; criação e alteração só por funções do servidor.
- **Aplicação.** Sino com contador e histórico (cópia local por conta, leituras sem rede enviadas depois), aviso por cima do mapa, abertura do projeto com confirmação de acesso no servidor. Cliente Realtime próprio, sem SDK, usado só como sinal para voltar a pedir a lista.
- **Push.** Web Push com VAPID e cifra aes128gcm em `apps/push` (Cloudflare Workers, sem bibliotecas). A permissão só é pedida com um toque. Detalhe, compatibilidade e configuração: [NOTIFICACOES.md](NOTIFICACOES.md).
- **Decisão mantida.** O pedido fala em "proprietário ou editor"; hoje só o dono pode adicionar pessoas. A permissão não foi alargada.
- **Verificação.** 11 testes da base, 6 do serviço de envio (incluindo o exemplo do RFC 8291), 14 da aplicação; ecrãs em 375×812, 768×1024 e computador; envio real pelo serviço da Microsoft até um Edge isolado.
- **Por fazer — não concluída:** aplicar a 0012, configurar o push e validar em aparelhos reais (V30 a V32).
- **Cartografia (seguimento da 5.42).** Primeira execução real: 5465 troços novos ou alterados entre 06/12 e 17/12/2026, 560 KB comprimidos. No modo Híbrido as linhas deixaram de se desenhar, para não taparem a imagem onde se mede.

### 5.44 Registo — aviso de imagem em branco da DGT (2026-12-18, v0.26.1)

- **Problema.** O serviço da DGT responde 200 com um JPEG branco (1819 bytes) de Santarém para sul: o mapa ficava branco, sem explicação.
- **Aviso.** Quando a maior parte da vista está em branco, o mapa diz que não há imagem nessa zona e propõe o Satélite 2023 (só consulta) ou o modo Mapa. Desaparece quando a imagem volta ou se muda de zona. Também aparece no mar, fora da cobertura.
- **Medição.** Rotunda e meia rotunda não se concluem sobre imagem em branco.
- **Cópias no aparelho.** As imagens em branco deixam de ser guardadas, e as já guardadas são pedidas de novo: sem isto, o mapa podia continuar branco durante dias depois de a DGT recuperar. Nas áreas sem rede contam como falhadas, e "tentar de novo" volta a pedi-las.
- **Verificação.** 7 testes; com o serviço real: Lisboa avisa, Porto não, Satélite 2023 em Lisboa mostra a imagem (375×812, 768×1024, computador).

### 5.45 Registo — eixos, PK e recalibração no terreno (2026-12-18, v0.27.0)

- **Auditoria.** Já existiam o motor de referenciação linear, a RRN, os marcos OSM, as referências observadas e a sua sincronização. Faltavam: eixos sem PK, GeoPackage/DXF e sistemas de coordenadas na importação, proveniência e versões, identificação da estrada por GPS com dúvida, recalibração de conjuntos importados e histórico reversível. O motor não foi substituído.
- **Fontes.** Nenhuma fonte oficial aberta tem PK ([INTEGRACOES](INTEGRACOES.md) §14).
- **Estrada por GPS.** Distância, rumo, continuidade e tipo de via dão uma probabilidade a cada estrada; em caso de dúvida a aplicação pergunta. Os ramos contam como um só candidato.
- **Estado do PK.** Original, estimado, recalibrado ou confirmado no terreno, com confiança. Uma fonte não oficial nunca dá confiança alta longe de um PK confirmado.
- **Recalibração.** A correção faz-se ao longo do eixo e diminui até às referências vizinhas. Âmbitos: local, segmento e eixo. Uma confirmação incompatível (deformação acima de 8 %) fica guardada, sem efeito, a aguardar validação. Os dados importados nunca são alterados.
- **Histórico.** Cada alteração cria um registo que não se edita nem apaga. Reverter anula a referência com motivo e os PK voltam ao cálculo anterior.
- **Servidor.** Migração 0013 (só acrescenta). Sem ela, os PK confirmados sincronizam e só o histórico fica por enviar.
- **Corrigido durante os testes no navegador.** Confirmar 5+550 na A25 apagava o marco OSM 6+000 e corrigia 7 km; agora mantém os marcos coerentes e corrige 978 m. Duas fontes na mesma estrada deixaram de mostrar marcas a discordar. A vista da importação deixou de ficar tapada pelo painel no telemóvel.
- **Limites.** Os conjuntos importados não passam entre aparelhos. As estradas sem marcos OSM nem dados cedidos precisam de dois PK confirmados para terem PK entre eles. Equações de PK só se tratam se vierem nos dados (PK por troço ou valores M).
- **Verificação.** 667 testes (1 ignorado); ecrãs em 375×812 (GPS, confirmar, desfazer, importar), 768×1024 (PK e histórico) e 1280×800 (importar e apagar com o servidor desligado). Posição GPS **simulada**: a validação em estrada está por fazer (V33 a V36).

### 5.46 Registo — partilhar conjuntos de eixos e PK com um projeto (2026-12-18, v0.28.0)

- **Decisão do utilizador.** Partilha apenas com os membros de um projeto. Importar continua a não partilhar nada.
- **Servidor (migração 0014, só acrescenta).** Contentor privado `conjuntos-pk` e tabela `rm.shared_datasets`, acessível só por funções. Leem os membros atuais; partilham o dono e os editores; deixa de partilhar quem partilhou ou o dono. Enquanto está partilhado, o ficheiro não se substitui nem se apaga.
- **O que vai.** Eixos, marcos, atributos e origem. O ficheiro original fica no aparelho de quem importou. Máximo de 20 MB comprimidos.
- **Fim do acesso.** O servidor recusa logo. A cópia do colega é retirada na sincronização seguinte, com aviso. As medições mantêm o PK já gravado.
- **Privacidade do histórico.** O registo das calibrações, que toda a equipa lê, deixou de levar o nome dos conjuntos importados. Continua a levar o PK anterior naquele ponto.
- **Limites.** Um aparelho que não volte a sincronizar mantém a cópia. Quem recebe pode copiar o que vê. Quem sai do projeto não retira a sua própria partilha: tem de ser o dono. Se quem partilha apagar os dados do navegador, recebe uma cópia, sem o ficheiro original.
- **Verificação.** 7 testes de permissões e 6 de sincronização com as migrações reais; ecrãs em 375×812, 768×1024 e 1280×800 com sessão simulada. **Por confirmar no Supabase verdadeiro** (V37).

### 5.47 Registo — mais PK com os mesmos marcos, e reverter no telemóvel (2026-12-18, v0.29.0)

- **Migrações 0012, 0013 e 0014.** Aplicadas pelo utilizador. Com a chave pública e sem sessão, as funções novas existem no Supabase verdadeiro e respondem "permission denied"; as tabelas também. O uso com sessão falta (V30 a V32, V36 e V37).
- **Erro corrigido.** A leitura dos marcos tirava o hífen: a EN12-4 passava a EN124, que é outra estrada.
- **Estradas que mudaram de classe.** O marco diz EN240 e a rede da IP diz ER240. O marco passa a usar o nome da IP quando passa no local (até 30 m) uma estrada EN, ER ou EM com o **mesmo número** e nenhuma com o nome original (até 50 m). O nome do OSM fica guardado no marco. São 225 marcos.
- **Resultado.** 985 marcos usados (eram 722), ≈ 1 665 km (eram 1 436) e 76 estradas (eram 49). Continuam **não oficiais**. O motor de PK não mudou.
- **Pesquisa.** "N240 12+300" encontra a ER240 quando não há PK com o nome escrito.
- **Reverter.** O motivo escreve-se no próprio cartão, em vez da janela do navegador.
- **Posto de lado.** Usar eixos do OpenStreetMap onde a IP não tem a estrada: só acrescentava 14 km em 3 estradas (EM543, EM588 e EN304).
- **Verificação.** Pesquisa e motivo da reversão em 375×812, reverter em 768×1024 e repor em ecrã de computador. Em estrada, por fazer.

### 5.48 Registo — imagem aérea de 2025 (2026-12-18, v0.30.0)

- **Pedido.** O utilizador comparou com o Google Earth e achou os mapas desatualizados. A imagem principal era de 2021.
- **Mudança.** Ortofotos DGT 2025 (25 cm, CC BY 4.0) como imagem principal, também para rotundas e áreas sem rede. Quem tinha outra imagem guardada passa uma vez para a de 2025 e pode voltar a escolher. A de 2021 e a de 2023 continuam disponíveis.
- **Erro corrigido.** Entre os zooms 9 e 12 a aplicação pedia imagens que a DGT devolve em branco e tapava o mapa. Agora mostra o mapa até ao zoom 14.
- **Relatórios.** A nota das rotundas indica o ano da imagem usada em cada medição.
- **Google.** Não integrado: ver INTEGRACOES §7.
- **Limite.** A imagem tem a data dos voos (março a julho de 2025). Obras posteriores não aparecem.
- **Verificação.** 375×812 e 768×1024 com o serviço real.

### 5.49 Registo — traçados das estradas (2026-12-18, v0.31.0)

- **Pedido.** O utilizador comparou o nó do IC8 com a EN237 (Ansião) com o Google Earth: as linhas da IP mostravam o cruzamento antigo.
- **Mudança.** 163 zonas com o traçado atual do OpenStreetMap, no mapa, no encaixe, no GPS, na medição pela estrada e no fundo do PDF. A ficha da estrada indica a origem do traçado.
- **PK.** Sem alteração: 1463 pontos comparados antes e depois, diferença máxima inferior a 1 mm.
- **Verificação.** Medição pela estrada contínua em 78 de 81 travessias; nas outras 3 a ligação foi vista no mapa (o ponto de ensaio caía fora). Sete zonas e Ansião vistas sobre a ortofoto de 2025. Sem validação no terreno.
- **Limites.** 285 zonas por confirmar. As medições já guardadas não mudam. O OpenStreetMap é feito por voluntários e pode ter erros.

### 5.50 Registo — produção de sinalização horizontal (2026-12-18, v0.32.0)

- **Auditoria.** Não existia catálogo de pintura, folha de medições, diário nem validação. Reutilizados: projetos, membros, sincronização, fotografias, PDF e Excel.
- **Mudança.** Catálogo de 87 elementos com os fatores da empresa, folhas, diários, validação por passos, revisões, painel e exportações. Detalhe: [PRODUCAO_SINALIZACAO](PRODUCAO_SINALIZACAO.md).
- **Erros corrigidos durante os testes.** O catálogo não aparecia na primeira abertura; associar uma folha gravava uma ligação vazia; num telemóvel deitado, os botões do mapa passavam por cima da barra de baixo.
- **Excel.** Aberto no Microsoft Excel: fórmulas recalculadas, imagens presentes, uma página de largura.
- **Por fazer.** Aplicar a 0015, códigos em falta (os desenhos entraram na v0.33.0), e prova com contas reais (V38 a V41).

### 5.51 Registo — Medir liga-se a Pinturas (2026-12-19, v0.34.0)

- **Auditoria.** Medir e a produção não comunicavam: media-se no mapa e escrevia-se a quantidade à mão numa folha. O botão de pintura abria quatro separadores.
- **Mudança.** Escolhe-se a marcação antes de medir, confirma-se a área e a medição entra em Pinturas. Pinturas tem duas entradas: Medições e Registo Diário. O resto ficou em "Mais opções"; nada foi retirado.
- **Reutilizado.** Ferramentas de medição, catálogo, folhas, diários, sincronização, PDF e Excel. Sem migração nova.
- **Verificação.** Testes automáticos e os três tamanhos de ecrã. Por fazer: V42 a V45 em aparelhos reais. Detalhe: [PRODUCAO_SINALIZACAO](PRODUCAO_SINALIZACAO.md).

### 5.52 Registo — Eixo e guias (2026-12-19, v0.35.0)

- **Mudança.** Nas linhas escolhe-se Eixo ou Guias; as guias contam × 2. Sem migração. Medições anteriores não mudam.
- **Verificação.** Testes automáticos e ecrãs em 375×812, 812×375 e 768×1024. Por fazer: V46 em aparelho real.

### 5.53 Registo — Eixo e guias em Linha e 2 pontos (2026-12-19, v0.36.0)

- **Mudança.** Só medir, Eixo, Guias (× 2) ou Eixo + guias (× 3), distinguidos no mapa. Sem migração (`route.posicao`). Medidas anteriores não mudam.
- **Verificação.** Testes automáticos e ecrãs em 375×812 e 768×1024. Por fazer: V47 em aparelho real.

### 5.54 Registo — Tipo do eixo a mudar durante o percurso (2026-12-19, v0.37.0)

- **Mudança.** Percurso "Eixo + guias": guias constantes, eixo por troços, cálculo no fim. Sem migração.
- **Problema encontrado.** Parar o carro mais de 15 s abria uma lacuna mesmo com GPS a chegar, e o troço seguinte não era contado. Corrigido nas regras adaptativas versão 2, só para percursos novos.
- **Verificação.** Testes automáticos e percurso simulado em 375×812 e 768×1024, com paragem longa, troço sem eixo e correção no resumo. Por fazer: V48 no carro.

### 5.55 Registo — Folha de medições no modelo da empresa (2026-12-19, v0.38.0)

- **Mudança.** Excel no modelo da empresa, com fórmulas e partes diárias.
- **Problema encontrado.** Raias oblíquas (área envolvente) e Yellow Box multiplicavam pelo valor que a folha usa para dividir. Corrigido na migração 0017, aplicada pelo utilizador (2026-12-19).
- **Verificação.** Testes automáticos, migração em base real em memória e ficheiro aberto e recalculado no Microsoft Excel. Por fazer: V49.

### 5.56 Registo — Revisão dos fatores das marcas (2026-12-20, v0.39.2)

- **Verificação.** Os 78 fatores preenchidos no Excel da empresa foram comparados, célula a célula, com o modelo da aplicação: iguais. As bandas contam × 2, como na fórmula da área.
- **Problemas encontrados.** Cinco tipos juntavam várias larguras num só fator; as outras inscrições contavam 1 m² por inscrição; o STOP de 4,00 m tinha o valor do triângulo de 6,00 m. Corrigidos na migração 0019 (aplicada pelo utilizador em 2026-12-20).
- **Por confirmar com a empresa.** Yellow Box ÷ 2,67.
- **Passadeiras contornadas no mapa.** Contavam também os intervalos. Resolvido na v0.40.0: medem-se por quantidade × comprimento × 0,50 m, sem contornar.

### 5.57 Registo — Fotografia aérea sem linhas por cima (2026-12-20, v0.40.1)

- **Pedido.** O utilizador mostrou, no telemóvel, as camadas sobrepostas ao ortofotomapa e pediu só a imagem mais atual.
- **Causa.** No modo Híbrido desenhavam-se sobre a fotografia as ruas do OpenStreetMap (faixa larga) e a rede nacional da IP. São de fontes diferentes, não coincidem com o alcatrão e tapavam a pintura. A mesma estrada levava duas etiquetas.
- **Mudança.** Sobre a fotografia ficam só os nomes, agora brancos com contorno. As linhas da rede nacional servem para orientação até ao zoom 15 e saem até ao 16. A estrada escolhida fica marcada ao de leve. O modo Mapa não mudou. Código em `map/overPhoto.ts`.
- **Imagens.** Ficou só a DGT 2025. Quem tinha 2021 ou 2023 guardada passa para 2025. As áreas sem rede dessas imagens continuam na lista, com aviso, para se poderem apagar. Rotundas medidas em 2021 mantêm essa indicação.
- **Verificação.** Testes automáticos e o serviço real em 375×812 e 768×1024 (IC2 com ER1-7 e Cernache). Por fazer: V54 em aparelho real.

### 5.58 Registo — Faixa vazia no fundo do ecrã do iPhone (2026-12-21, v0.40.2)

- **Pedido.** Na captura do iPhone (aplicação instalada) via-se uma faixa escura vazia por baixo da barra do zoom, com cerca de 90 pt.
- **Causa (duas partes).** 1) Falha do iOS 26 e 27, ainda aberta (WebKit 313800 e 336512): na aplicação instalada com a barra de estado translúcida, a página fica mais curta do que o ecrã pela altura da barra de estado (59 a 62 pt) e nenhum site consegue desenhar por baixo. 2) A aplicação ainda somava a margem da barra inicial (34 pt), embora a página já acabasse acima dela.
- **Mudança.** `pwa/iphoneGap.ts` compara, só no iPhone com a aplicação instalada, a altura da página com a do ecrã. Se falta entre 2 e 100 pt, a margem de baixo desconta o que falta. A margem passou a ser a variável `--rm-safe-bottom` em todos os ecrãs (raiz, Pinturas, escolhas de marcação, estradas, importação e menu do projeto). Fora deste caso a variável é `env(safe-area-inset-bottom)`, como antes.
- **Resultado esperado.** A faixa passa de cerca de 93 pt para a altura da barra de estado (cerca de 59 pt). Essa parte só o iOS a pode corrigir.
- **Verificação.** Testes automáticos com as medidas da captura e dos relatórios WebKit; navegador integrado em 375×812 e 768×1024 sem alterações. Por fazer: V55 no iPhone.
- **Risco conhecido.** Se uma versão do iOS puser a faixa em cima e não em baixo (visto numa versão de teste do iOS 27), a barra de baixo fica junto à barra inicial do iPhone. Nesse caso, registar a captura.

### 5.59 Registo — Guias, LBC e LBT como categorias independentes (2026-12-21, v0.41.0)

- **Pedido.** No Medir, as Guias, a Linha Branca Contínua (LBC) e a Linha Branca Tracejada (LBT) passam a ser categorias independentes. As guias são sempre contínuas (0,10 a 0,25 m) e não são LBC, mesmo com as mesmas espessuras.
- **Antes.** O "Tipo das guias" deixava escolher LBC, LBT e as outras linhas. A folha passava uma LBC nas guias para o bloco Guias. A LBTA aparecia num botão à parte, a repetir parte da LBT, ao lado da LBTa (abrandamento).
- **Mudança.**
  - Ao escolher a linha (Linhas longitudinais, Linha, 2 pontos, percurso Eixo + guias), o "Tipo de linha" mostra **Guias**, **LBC** e **LBT**, por esta ordem. As restantes ficam em "Outras linhas", todas como antes.
  - O passo da largura chama-se "Espessura". As tracejadas da tabela "LBT/LBTA" mostram essa indicação no traço/espaço.
  - A posição vem do tipo: as Guias (e a Guia dentada) só nas guias, contando × 2; as outras linhas nunca são guias e contam uma vez. O "Tipo das guias" só mostra Guias e Guia dentada, e o "Tipo do eixo" mostra o resto.
  - Uma medida do mapa já marcada como guias ou eixo só mostra os tipos dessa posição.
  - O último tipo lembrado para as guias, se era uma LBC, passa para a Guia contínua da mesma espessura. A LBC de 0,30 m não tem guia correspondente e pede nova escolha.
  - Código em `producao/lineTypes.ts` e em `familyOf`, `positionFor` e `lineFor` (`model.ts`).
- **Sem alteração.** Catálogo, fatores, unidades, contas (guias × 2), folha de medições e registos já feitos. Uma medição antiga de LBC nas guias continua como estava, no bloco Guias da folha; ao editá-la mostram-se as duas posições. Não há migração.
- **Verificação.** Testes novos (`categorias-linhas.test.ts`) e bateria completa. Navegador integrado em 375×812 e 768×1024: Linhas longitudinais (Guias 0,10 a 0,25 m na posição Guias × 2; LBC 0,10 a 0,30 m e LBT no Eixo), Tipo das guias e Tipo do eixo na ferramenta Linha. Por fazer: V56 no telemóvel.


### 5.60 Registo — Linha à mão e caixa que dá lugar ao mapa (2026-12-21, v0.42.0)

- **Pedido.** 1) A Linha é sempre desenho livre, à mão, e não começa pela localização. 2) "Pela estrada" passa a "Ajustar à estrada". 3) Na Linha, depois de escolher o que se mede (guias e/ou eixo) e a espessura, a caixa sai da frente para se marcarem os pontos; no 2 pontos, depois de Iniciar, ficam só "Adicionar ponto" e "Ponto final".
- **Antes.** A Linha lembrava a última escolha "Pela estrada". Com o GPS ligado, o mapa voltava sempre à posição e a Linha tinha um botão "+ GPS". A caixa da Linha ocupava metade do ecrã do telemóvel até ao fim. No 2 pontos, a caixa mostrava a lista dos pontos, coordenadas, rumo e dicas enquanto se media.
- **Mudança.**
  - A Linha abre sempre em "À mão". "Ajustar à estrada" continua disponível e vale só para essa linha. Ao abrir a Linha (e a cada ponto tocado), o mapa deixa de seguir a posição GPS e sai do modo carro; o GPS continua ligado. O botão "+ GPS" saiu da Linha (continua na Área e o 2 pontos é a medição com o GPS).
  - "Ajustar à estrada" na Linha e no 2 pontos; no menu, "Do ponto 1 ao ponto 2, ajustado à estrada"; no resultado, "(ajustada à estrada…)". Os nomes guardados e as origens nos relatórios não mudam.
  - Linha: depois de "Usar" (ou de "Só medir"), ou no 1.º ponto, a caixa fica curta: comprimento, uma linha com o que se mede e o tipo ("Mudar"), a conta guias/eixo e uma fila de botões (desfazer, refazer, apagar, cancelar, Concluir). "Opções" abre tudo outra vez e "Esconder" volta a fechar.
  - 2 pontos: depois de Iniciar, só "Ponto n de 2 · GPS ± m" (ou "À espera do GPS…"/"Sem posições recentes do GPS"), ✕, "Adicionar ponto" e "Ponto final". "Ponto final" com 1 ponto junta a posição GPS recente como último ponto e guarda; com 2, guarda. Sem posição recente fica desativado (não se inventam posições).
  - Código em `measureStore.ts` (`startDraw`, `addVertex`, `stopGpsFollow`), `MeasureTool.tsx`, `TwoPointPanel.tsx` (`finalPoint`) e `ToolMarkPicker.tsx` (`LineSummary`, `onReady`).
- **Sem alteração.** Cálculos, folha de medições (guias × 2), encaixe no eixo, cálculo pela estrada, medições já guardadas e o motor GPS.
- **Verificação.** Testes novos (`linha-a-mao.test.ts`), `linha-estrada.test.ts` ajustado (escolhe "Ajustar à estrada" depois de abrir) e bateria completa. Navegador integrado em 375×812 e 768×1024, com uma posição GPS simulada só nesse navegador: a Linha abre em "À mão", o mapa deixa de seguir o GPS, a caixa encolhe depois de "Usar" e os botões cabem numa fila; o 2 pontos mostra só os dois botões e o "Ponto final" guarda. Dados de ensaio apagados. Por fazer: V57 no telemóvel.

### 5.61 Registo — O dono da empreitada valida os registos (2026-12-21, v0.43.0)

- **Pedido.** "O registo diário enviado para aprovação não chegou para mim" e "adicionar a opção de validação quando logar com meu login e senha, pois tenho todas as permissões".
- **Causa.** Cada passo da validação só pode ser decidido por quem tem a função desse passo na empreitada (por omissão: encarregado → responsável de obra → direção de produção). O dono não recebe funções automaticamente e ninguém as tinha atribuído, por isso o registo ficou parado no 1.º passo sem aparecer a ninguém. A aplicação também não envia avisos para registos à espera (só para "projeto partilhado").
- **Mudança.**
  - Na lista de registos, o dono vê "N registo(s) à espera da sua validação" e no registo aparecem "Validar"/"Aprovar", "Devolver" e "Rejeitar", com a nota de que, ao decidir, fica com todas as funções nessa empreitada.
  - Ao decidir sem a função do passo, a aplicação pede primeiro à base central todas as funções para o dono (`rm.prod_set_functions`, que só o dono pode usar e que fica no histórico do projeto como "produção: funções") e depois decide (`rm.prod_transition`). Daí em diante decide os passos seguintes diretamente.
  - Código: `isOwnerIn`, `canDecide` e `decidesAsOwner` (`docRepo.ts`), `decide(…, asOwner)` (`actions.ts`) e `DocEditor.tsx`.
- **Sem alteração.** Regras da base central (as permissões continuam verificadas no servidor), passos da validação, funções dos outros membros e registos já decididos. Sem migração.
- **Verificação.** Testes novos: `dono-valida.test.ts` (quem vê o registo à espera; funções primeiro e depois a decisão; nada muda com alterações por enviar) e, em `db/test/producao.test.ts`, com as migrações reais: o dono sem função não valida; outro membro não se dá funções; o dono dá-se todas as funções e valida os três passos até "Aprovado", com o registo no histórico. Navegador integrado em 375×812 e 768×1024 com uma empreitada fictícia (apagada no fim): aviso na lista, botões no registo e, sem sessão, nada muda. Por fazer: V58 com a conta real.

### 5.62 Registo — Aviso quando um registo fica à espera de validação (2026-12-21, v0.44.0, migração 0021)

- **Pedido.** "Sim, acrescenta": avisar no telemóvel quando um registo fica à espera de quem o valida.
- **Mudança.**
  - Migração **0021** (não destrutiva, repetível; precisa da 0012 e da 0015): tipo de aviso `registo-para-validar`, coluna opcional `doc_id` em `rm.notifications` e gatilho `registo_notificar` em `rm.prod_docs`. Quando um registo chega a um passo, a base central avisa os membros com a função desse passo; se ninguém a tiver, o dono (que decide como dono). Quem acabou de validar não é avisado do passo seguinte; quem submete é, se também for quem decide. Devolver, rejeitar, cancelar ou decidir tiram de "por ler" os avisos desse registo. No máximo um aviso destes por ler, por pessoa e empreitada (regra da 0012): fica o do registo mais recente, e a lista "À minha espera" mostra todos.
  - É o mesmo caminho da 0012: sino (com histórico), tempo real com a aplicação aberta e notificação do sistema com ela fechada ("Registo à espera da sua validação · Registo diário DP-0007 · empreitada"). `rm.my_notifications` passa a devolver `docId` e `docLabel`, só enquanto houver acesso ao projeto.
  - Na aplicação: texto do aviso no sino e por cima do mapa; ao tocar, ativa a empreitada, recebe o registo se ainda não estiver no aparelho e abre-o em Pinturas (`notifyStore.ts`, `NotificationBell.tsx`).
- **Segurança.** Avisos criados só pela base; ninguém os cria pela API; `rm.prod_waiting_for` e o gatilho não se chamam pela API. Um aviso não dá acesso: sem ser membro, o aviso antigo não devolve a empreitada nem o registo. O envio falhado ou por configurar nunca impede submeter ou validar.
- **Sem alteração.** Avisos de partilha, regras de validação, funções e registos existentes.
- **Verificação.** `db/test/avisos-registos.test.ts` (8 testes, migrações reais: quem recebe em cada passo, dono sem funções atribuídas, devolver, quem decide não é avisado de si próprio, um por ler, quem sai da empreitada, API fechada, envio avariado, partilha igual, 0012 e 0021 repetidas). Em `apps/web/test/notificacoes.test.ts`: o aviso chega à aplicação e a notificação do sistema abre o registo em Pinturas e fica lida. Navegador integrado em 375×812 e 768×1024 (servidor de ensaio, aviso fictício só em memória). O teste da reimportação da RRN passou a ter 60 s (com a bateria completa em paralelo chegou a 5,4 s, acima dos 5 s por omissão). A 0021 foi aplicada no Supabase pelo utilizador em 2026-12-21 (verificação do gatilho `registo_notificar` = 1). Por fazer: a V59 no telemóvel.

### 5.63 Medições — Avulsas apagadas num toque; cada projeto só com as suas medições e desenhos (2026-12-21, v0.45.0, sem migração)

- **Pedido.** "01. as medições avulsas, sem projetos, devem ser apagadas com um único aperto de botão" e "02. as medições dos projetos e os desenhos no mapa ficam apenas no projeto em específico, quando o usuário trocar projeto aparece as medições e desenhos do projeto escolhido".
- **Auditoria.** As medições guardadas, as fotografias e o inventário já eram lidos só do projeto ativo. Falhas encontradas: (a) uma medição por acabar passava para o projeto escolhido a seguir e era lá guardada (confirmado no navegador); (b) com trocas rápidas, uma leitura atrasada do projeto anterior podia substituir a lista do atual; (c) o percurso GPS em curso ou em revisão continuava desenhado noutro projeto; (d) o seletor de empreitada de Pinturas não mudava o projeto do mapa.
- **Mudança.**
  - **Apagar todas (N)**, em Medições, só no "Projeto local" (as avulsas): um toque, sem pergunta. A eliminação é lógica, igual à de uma a uma (histórico "apagada", envio à base central se o projeto for partilhado), tudo ou nada; ficam em "Apagadas" e **Desfazer** repõe-nas todas (`deleteProjectMeasurements`, `restoreMeasurements`, `LooseMeasurements`). As medições dos projetos não são tocadas.
  - Trocar de projeto: o menu não deixa trocar a meio de uma medição ou de um percurso GPS (aviso e projetos bloqueados); se a troca vier de outro sítio (ex.: tocar num aviso), a medição por acabar é cancelada, com aviso, e nunca é guardada no outro projeto. As leituras das medições, fotografias e inventário só ficam se ainda forem do projeto ativo. O percurso GPS só se desenha no projeto onde foi gravado; "Recuperar" um percurso interrompido abre esse projeto.
  - Pinturas: escolher uma empreitada no seletor do topo passa a escolher o projeto ativo do mapa (e acompanha a troca feita no mapa). "Todas as empreitadas" continua a servir só para ver os totais.
- **Sem alteração.** "Camadas → Outros levantamentos" e "Inventário → Todos os levantamentos deste aparelho" continuam opcionais e desligadas por omissão (mostram os outros projetos a cinzento, só para consulta). Referências PK e conjuntos importados continuam comuns (decisão D2). Registos e folhas aprovados não mudam.
- **Verificação.** `apps/web/test/projeto-ativo.test.ts` (6 testes: apagar só as avulsas, reversível, histórico e envio; já apagadas não contam; lista por projeto; desenho por acabar cancelado e não guardado; mesmo projeto não cancela; trocas rápidas). Versão compilada no navegador integrado em 375×812 e 768×1024: listas por projeto, botão só no Projeto local, um toque apaga e Desfazer repõe, aviso e bloqueio a meio de uma Área, Pinturas muda o projeto do mapa, a Área por acabar não ficou guardada; dados de ensaio apagados; consola sem erros. Por fazer: V60 no telemóvel.

### 5.64 Correção — Os 11 erros da análise geral e os fatores do catálogo (2026-12-22, v0.46.0, sem migração)

- **Pedido.** "Sim, corrige", em resposta ao relatório da análise geral da aplicação (5 erros graves e 6 menores).
- **Correções.**
  1. **Percurso GPS que deixava de gravar.** Cada posição fica numa fila em memória até a base local a confirmar; se uma gravação falhar repete-se, por ordem e sem repetir posições. Enquanto houver posições por guardar há um aviso vermelho. "Terminar" com a base em falha avisa e deixa o percurso aberto; "Descartar" é sempre possível (`trackDb.ts`, `trackStore.ts`).
  2. **Sincronização bloqueada depois de a rede cair ao criar um projeto.** O id e a operação da criação ficam guardados antes de enviar; se a resposta se perder, a sincronização seguinte reconhece o projeto que já lá está. Deixam de aparecer projetos repetidos (`ensureRemoteProject`).
  3. **Toque duplo** em Concluir, Terminar, Guardar e Criar: a segunda chamada junta-se à primeira (`store/singleFlight.ts`).
  4. **Duas contas no mesmo aparelho.** Cada conta tem a sua base local e as suas chaves (`store/account.ts`). Os dados que já existiam ficam onde estão e são da conta dona; as outras contas usam bases com o seu id no nome. Mudar de conta recarrega a página. O que uma conta tinha por enviar preso nos dados da outra é trazido uma vez (`sync/accounts.ts`).
  5. **Cópia de segurança completa.** Ficheiro .zip com projetos, medições, percursos, inventário, Pinturas, fotografias, referências e conjuntos de PK (`features/backup`). Repor não apaga nada e não duplica. As cópias antigas (.json) continuam a servir; as medições delas ficam num projeto "Reposto da cópia de AAAA-MM-DD".
  6. **Sessão que terminava sozinha** com a aplicação aberta em dois sítios: as janelas partilham a sessão renovada; uma falha do servidor já não termina a sessão.
  7. **Folha que não acompanhava o mapa.** Ao apagar ou alterar no mapa uma medida que está numa folha, pergunta-se logo: "Retirar da folha"/"Atualizar a folha" ou "Manter na folha". Nada muda sem resposta. Folhas submetidas ou aprovadas nunca mudam: só se informa. "Desfazer"/"Repor" volta a pôr na folha o que se tinha retirado (`producao/sheetFollow.ts`). O detalhe da medida mostra quando a folha tem outra quantidade ou outra posição (eixo/guias).
  8. **Uma falha travava o resto.** As partes da sincronização são independentes; o que falhou é indicado a âmbar e o resto fica feito. Pára só sem sessão ou à segunda falha de ligação.
  9. **Rede fraca.** Todos os pedidos têm limite de tempo por inatividade (30 s; no envio, mais o tempo que o tamanho pede a 4 KB/s).
  10. **Nomes repetidos.** O nome novo usa o maior número existente + 1, nas medições e nos percursos.
  11. **Área com lados cruzados.** Já não se guarda ao fechar no 1.º ponto; o painel diz para arrastar os pontos.
- **Encontrado durante o ensaio e também corrigido.** O catálogo de pintura que vem na aplicação (usado antes da primeira sincronização) não tinha as migrações 0016 a 0019: nas Raias oblíquas e na Yellow Box multiplicava a área envolvente por 4,5 ou 2,67 em vez de dividir. Passa a vir igual ao que essas migrações deixam na base central (`catalogo-atual.json`, gerado e comparado por `db/test/catalogo-da-app.test.ts`). Quem já tinha sincronizado tinha os fatores certos. As medições já feitas não mudam sozinhas: em Pinturas, "atualizar para a versão atual do catálogo" continua a ser decisão de quem edita.
- **Sem alteração.** Motor de PK, filtros do GPS, regras de validação, migrações e registos aprovados.
- **Verificação.** 37 testes novos: `toque-duplo-e-folha` (12), `sincronizacao-falhas` (7, com as migrações reais), `contas-e-copia` (14), `catalogo-antes-de-sincronizar` (3) e `catalogo-da-app` (1), mais os existentes: 923 a passar, 1 que só corre a pedido. Versão compilada no navegador integrado, a 375×812: passagem da v0.45.0 com dados, área cruzada, dois toques em Concluir, alterar e apagar com a pergunta da folha, repor, cópia descarregada e reposta, catálogo. A 768×1024: "Apagar todas" com a pergunta da folha. Dados de ensaio apagados. **Não ensaiado em aparelho real:** GPS no carro, duas contas reais no mesmo telemóvel, rede fraca. Por fazer: V61 no telemóvel.

### 5.65 Medições — "Apagar todas" no fim da lista e melhorias da análise geral (2026-12-22, v0.47.0, sem migração)

- **Pedido.** "medições avulsas, ou seja, sem estarem dentro de um projeto criado, deve ter uma opção no fim da lista: 'apagar todas' e ao clicar, apaga todas as medições e suas respectivas linhas e áreas no mapa", e avançar com as melhorias do relatório (ecrã de erro, botões do topo maiores, listas longas por partes).
- **Causa.** O botão da v0.45.0 estava por cima da lista do mapa, e em Pinturas → Medições, que também lista as avulsas, não havia forma de apagar todas: retirar uma medição de lá deixava o desenho no mapa.
- **Apagar todas.** No fim das duas listas (`ClearAll.tsx`), só para as avulsas ("Projeto local"), num toque e sem pergunta. Cada lista apaga o que mostra e o seu par: a do mapa tira também as marcações da folha; a de Pinturas tira também as linhas e áreas do mapa (`looseClear.ts`, tudo ou nada). Em Pinturas valem os filtros: só se apagam as mostradas. **Desfazer** repõe tudo, incluindo a ligação às fotografias. A eliminação no mapa continua lógica (ficam em "Apagadas"; histórico e envio como uma a uma).
- **O que nunca muda aqui.** Folhas submetidas ou aprovadas: a partir do mapa, a aplicação informa que ficam como estão; a partir de Pinturas, a medida que ainda está numa delas continua no mapa. Medições de projetos. Apagar ou alterar **uma** medida continua a perguntar se a folha acompanha (v0.46.0); só "Apagar todas" deixou de perguntar.
- **Ecrã de erro** (`ErrorBoundary.tsx`). Um erro a desenhar mostra uma mensagem com "Recarregar", "Tentar de novo" e os detalhes para copiar, em vez de uma página em branco. À volta dos painéis e de Pinturas só esse ecrã é substituído e o mapa continua. Se faltar uma parte da aplicação (sem rede ou versão nova), diz-se isso. Antes de arrancar, a página mostra "A abrir o RoadMeasure…" e, ao fim de 20 s, sugere recarregar. Nada é enviado para fora do aparelho.
- **Botões do topo.** 44 × 44 pontos em ecrãs táteis (menu, projeto, notificações, base central), os separadores do painel, o ✕ dos menus e os botões da lista de projetos (`components/touch.ts`). Com rato ficam como estavam.
- **Listas por partes** (`components/parts.tsx`). 50 de cada vez, com "Mostrar mais", em Medições, Apagadas, Pinturas (por grupo) e registos; 60 nas fotografias. Os totais contam sempre todas. O formato dos números passou a ser criado uma só vez: pesava mais do que a geometria.
- **Verificação.** 13 testes novos: `apagar-todas` (9: desenho no mapa vazio, folha, Desfazer, folha submetida, projetos intactos, tudo ou nada) e `ecra-de-erro` (4). Versão compilada no navegador integrado com 3000 medições fictícias, 130 delas em Pinturas: a 375×812, 50 linhas desenhadas (abrir a lista ocupa 93 ms; antes, 800 ms), um toque apaga as 3000 e a folha em cerca de 5 s, Desfazer repõe tudo; a 768×1024, o mesmo a partir de Pinturas. Erros provocados de propósito em Pinturas e na aplicação inteira: mensagem, voltar ao mapa e recarregar. Dados de ensaio apagados. Por fazer: V62 no telemóvel.

### 5.66 Mapa — Desenho da marcação em "Outras marcações" (2026-12-22, v0.48.0, sem migração)

- **Pedido.** "na opção: outras marcações, após escolher os pontos no mapa, deverá aparecer o desenho da marcação escolhida, ou seja, se escolher yellowbox, a área deverá ser hachurada com yellowbox".
- **Antes.** A área contornada ficava sempre com o mesmo enchimento liso, qualquer que fosse a marcação.
- **Mudança** (`markPattern.ts`, `measureLayer.ts`). A partir do 3.º ponto, e depois de guardada, a área mostra o desenho da marcação, cortado pelo contorno: **Yellow Box**, diagonais amarelas cruzadas de 0,15 m a 2,00 m; **Raias oblíquas 0,30 e 0,50**, faixas brancas dessa largura com 1,00 m de intervalo; **Raias realmente pintadas**, branco cheio, porque aí se contorna só a tinta. Vale em Medir → Outras marcações, na ferramenta **Área** com uma destas marcações e ao editar a geometria.
- **À escala.** As cotas são as do quadro L do RST, já usadas nas imagens do catálogo. A largura dos traços acompanha o zoom. Abaixo do zoom 17 os traços juntavam-se: a área fica com a cor da marcação, sem traços.
- **É representação.** Não entra em nenhuma conta: a área pintada continua a ser a envolvente × o fator do catálogo. O sentido das raias depende do trânsito, que a aplicação não conhece; desenham-se a 45° do lado maior do contorno.
- **O desenho segue a folha.** Retirar a marcação da folha tira o desenho e a área volta ao aspeto de "só medir". Nada é guardado de novo: as medições já feitas com estas marcações também passam a aparecer desenhadas.
- **Sem alteração.** Linhas (só se distinguem guias e eixo), "só medir", quantidades, fatores, folhas e registos. As outras marcações medidas em m² na ferramenta Área (por exemplo, quadrados para ciclistas) mantêm o enchimento liso.
- **Verificação.** `desenho-marcacao.test.ts` (9 testes: todas as marcações da categoria têm desenho, traços dentro do contorno, proporção de tinta das cotas com qualquer rotação, contorno em L, áreas inválidas ou enormes, largura no terreno, rascunho, guardadas, expressões das camadas). Versão compilada no navegador integrado: Yellow Box a 375×812 (a marcar, guardada, perto e longe); as três raias, a edição, a ferramenta Área com e sem marcação, "Retirar da folha" e "Apagar todas" a 768×1024. Dados de ensaio apagados. Por fazer: V63 no telemóvel.

### 5.67 Medir — Menu simplificado: primeiro a forma de medir, depois o tipo (2026-12-23, v0.49.0, sem migração)

- **Pedido.** "vamos simplificar essa pagina, a medição guias e eixo acima tem que ficar, mas as outras seleções devem estar dentro dos tipos de medições, ou seja, após escolher um tipo de medição, deverá selecionar o tipo de linha e espessura, deixe essa pagina mais intuitiva, aceito sugestões de melhorias".
- **Antes.** O menu tinha as 6 categorias de marcação e, por baixo, as ferramentas de medida: dois caminhos para o mesmo fim e uma lista que não cabia no telemóvel.
- **Menu** (`MapRail.tsx`, `tools.ts`). "Eixo + guias em percurso" no topo. Por baixo, com ícone, **Linhas** (linha, 2 pontos, rotunda, meia rotunda, percurso a pé e de carro) e **Marcações** (área, contar, passadeiras e barras). Cabe sem deslizar a 375×812.
- **Um só ecrã por forma de medir** (`ToolSetup.tsx`). Linhas: 1. eixo, guias, eixo + guias ou só medir; 2. tipo, espessura e traço/espaço; e o traçado (à mão ou ajustado à estrada). Área e contar: a marcação, pelo desenho, ou só medir. Passadeiras e barras: quantidade e comprimento. Depois abre-se logo o mapa, com a caixa pequena.
- **Melhorias acrescentadas.** A última escolha de cada forma vem feita; em "Eixo + guias", a parte já escolhida encolhe para uma linha; "‹" volta ao menu; "Outra marcação" volta ao ecrã por onde se entrou; o percurso Eixo + guias parte dos tipos já usados; "+ Medir no mapa", em Pinturas, abre este menu.
- **Nada se perdeu.** Cada marcação do catálogo aparece num só sítio, conforme a unidade (ml, m² ou un). Escrever uma medida já conhecida passou para "Escrever sem usar o mapa", no fim do menu. Dar uma marcação a uma medida já feita continua igual, no detalhe.
- **Sem alteração.** Cálculo, fatores, entrada na folha, guias × 2, GPS, percursos, sincronização e medições já feitas.
- **Verificação.** `medir-simplificado.test.ts` (13 testes: todas as formas e todas as marcações no menu, começar com a escolha feita em cada forma, só medir, falta de tipo, última escolha). Versão compilada no navegador integrado: a 375×812, menu, linha com eixo + guias até à folha, contar até à folha, passadeiras, rotunda, percurso até ao ecrã de início e medida escrita; a 768×1024, menu, linha e área. Dados de ensaio apagados. **Não ensaiado:** GPS real nos 2 pontos e nos percursos (o navegador de ensaio não tem localização). Por fazer: V64 no telemóvel.

### 5.68 Documentos do projeto — Lista de preços unitários (LPU) e auto de medições (2026-12-23, v0.50.0, migração 0022)

- **Pedido.** "adicione a opção upload de documentos e o primeiro a ser configurado será a lista de preços unitários (LPU), mas para essa opção ser válida, deverá estar dentro de um projeto criado e se não tiver, o sistema deverá solicitar ao usuário criar novo projeto antes de adicionar o arquivo do LPU, em seguida o sistema deverá transformar o LPU em um auto de medições e as futuras medições executadas deverão ser preenchidas nesse auto".
- **Decisões do utilizador.** Formatos: Excel e PDF. Preços e valores: só o dono e a gestão.
- **Projeto primeiro** (`DocumentsScreen.tsx`). Pinturas → **Documentos**. Com "Projeto local" ou "Todas as empreitadas", pede o nome e cria o projeto, ou deixa escolher um que já exista; só depois aceita o ficheiro.
- **Leitura** (`table.ts`, `pdfText.ts`, `pdfTable.ts`, `lpuParse.ts`). Excel (.xlsx), CSV e PDF com texto, até 5 MB, lidos no próprio aparelho, também sem rede. Descobre a folha do livro, as colunas, os capítulos e os textos em várias linhas. Um PDF digitalizado é recusado com explicação. Biblioteca nova: `pdfjs-dist` (Mozilla, Apache-2.0), sem serviços externos; só é carregada ao abrir um PDF.
- **A pessoa confirma sempre** (`LpuImport.tsx`). 1) Conferir e corrigir artigos, com avisos de falta de preço, de unidade ou de números repetidos. 2) Associar as marcações do catálogo a cada artigo. As sugestões (`suggest.ts`) usam o tipo, a largura e o traço/espaço escritos na designação; sem um artigo claramente melhor, não há sugestão.
- **Auto calculado, não copiado** (`auto.ts`). O auto é a lista + as medições das folhas do projeto, contadas no momento: anterior, período, acumulado, previsto e por executar. Corrigir, retirar ou cancelar uma medição muda logo o auto; a mesma medição nunca conta duas vezes. Medições já feitas no projeto também contam.
- **Unidades.** ml: comprimento (guias × 2, como na folha); m²: área pintada da folha; un: quantidade. Outras unidades (vg, dia, hora): quantidade escrita à mão, com data. Uma unidade que não serve não conta e fica assinalada.
- **O que falta associar vê-se.** Uma marcação sem artigo aparece no topo do auto e no aviso logo a seguir a medir, para quem vê o auto.
- **Excel.** Quadro do auto com fórmulas, lista das medições que o preenchem e, se houver, o que ficou por associar.
- **Servidor** (migração **0022**, não destrutiva, repetível). `project_docs`, `project_doc_revisions`, `project_files`, fechadas à API direta. Preços só para o dono e para as funções Administrativo, Responsável de obra e Direção de produção; os outros membros não recebem nada. Quem perde a função deixa de ter os preços no aparelho na sincronização seguinte. Nada vai para o histórico geral, que todos leem.
- **Conflitos.** Uma lista por projeto. Alterada em dois aparelhos, escolhe-se a versão; a outra fica guardada. Substituir a lista mantém as associações dos artigos iguais. Retirar é reversível.
- **Sem a 0022** a lista e o auto funcionam, mas ficam só neste aparelho, com aviso.
- **Sem alteração.** Cálculo, fatores, folhas, diários, validação, menu Medir e sincronização do resto. A base do aparelho passa à versão 8, só com três tabelas novas; a cópia de segurança inclui-as.
- **Verificação.** `lpu-leitura.test.ts` (21), `auto-medicoes.test.ts` (12), `documentos-sync.test.ts` (9, com as migrações reais) e `db/test/documentos.test.ts` (9: permissões, conflito, repetição, ficheiro). Versão compilada no navegador integrado a 375×812 e 768×1024, com listas fictícias em Excel e em PDF: criar projeto, importar, eixo + guias medidos no mapa a entrar nos dois artigos certos, marcação sem artigo, quantidade à mão, Excel, substituir, retirar e repor, e leitura de PDF com o servidor desligado. Dados de ensaio apagados.
- **Por provar.** Uma LPU verdadeira do utilizador (só foram usadas listas fictícias); a 0022 na base real; duas contas reais; V65 no telemóvel.

### 5.69 Cargos da empresa, documentos para todo o projeto e memória de cálculo (2026-12-23, v0.51.0, migração 0023)

- **Pedido.** "a lista e o auto deverão estar contidos no projeto, ou seja, todos com o cargo correto, tem acesso ao projeto, tem acesso a os documentos nele contidos. o proximo passo é criar os gargos, administrador, coordenador e os usuários que deverão apenas ler os projetos no mapa, adicionar medições e ver a memoria de calculo e medições, podendo também edita-los".
- **Decisões do utilizador.** Um cargo por conta, na empresa toda. O utilizador vê só quantidades, sem preços. O coordenador cria projetos, junta e retira pessoas, gere a LPU e o auto, e valida.
- **Cargos** (migração **0023**, não destrutiva, repetível). Administrador: todos os projetos, com preços, e os cargos. Coordenador: os projetos que criou e aqueles a que foi adicionado. Utilizador: mede e corrige nos projetos a que foi adicionado; não cria projetos nem junta pessoas. "Só leitura" num projeto continua a valer.
- **Nada muda até haver um administrador.** Define-se no SQL Editor: `select rm.set_admin('e-mail');`. Nessa altura, quem já tinha projetos fica coordenador. As contas novas são utilizadores. A base recusa ficar sem administrador e guarda cada mudança de cargo.
- **"Projeto local".** Continua a ser só de cada pessoa: nem o administrador o vê.
- **Documentos do projeto.** Todos os membros recebem a lista e o auto. A quem não vê preços, a base central envia a lista já sem eles. Ao mudar de cargo, a lista volta a chegar com ou sem preços, e o ficheiro original e as versões antigas saem do aparelho. Uma cópia sem preços não se pode alterar, para não apagar os preços de todos.
- **Validação.** Administradores e coordenadores validam sem lhes serem dadas funções. Exceção: se alguém tiver a função Fiscalização, esse passo é só dessa pessoa. Os avisos vão para quem tem a função; se ninguém a tiver, para os coordenadores do projeto; se não houver, para os administradores.
- **Memória de cálculo** (Pinturas → **Memória de cálculo**; `memory.ts`, `MemoryScreen.tsx`). Por artigo da lista, com as mesmas quantidades do auto; sem lista, por marcação, em m². Cada linha mostra a conta por extenso, a data, o local, a folha e a pessoa. Tocar numa linha abre o detalhe e permite corrigir. As já submetidas ou aprovadas corrigem-se na folha, com motivo. Excel com subtotais. Nunca mostra preços.
- **Ecrãs.** Menu de projetos → **Pessoas e cargos** (só o administrador). Em Partilhar, escolhe-se a pessoa de uma lista. O nome do projeto deixa de ficar cortado no telemóvel.
- **Duas contas no mesmo aparelho.** O administrador tem papel de dono em tudo, mas os dados do aparelho só contam como dele nos projetos que criou.
- **Sem a 0023** tudo funciona como na v0.50.0, e a memória de cálculo também.
- **Sem alteração.** Cálculo, fatores, GPS, PK, mapa e menu Medir. A base do aparelho mantém a versão 8.
- **Verificação.** `db/test/cargos.test.ts` (16), `cargos.test.ts` (8, sincronização com as migrações reais) e `memoria-calculo.test.ts` (6). Versão compilada no navegador a 375×812 e 768×1024, ligada a uma base de ensaio local com as migrações reais e quatro contas fictícias: utilizador (sem euros, corrigir uma medição), administrador (cargos, recusa do último administrador, juntar pessoas) e coordenador (criar projeto, submeter e validar). Dados de ensaio apagados.
- **Por provar.** A 0022 e a 0023 na base real; contas reais em aparelhos diferentes; V66.

### 5.70 Ficheiros no telemóvel do administrador e fotografias que não apareciam (2026-12-23, v0.51.1, sem migração)

- **Contexto.** 0022 e 0023 aplicadas pelo utilizador em 2026-12-23. Confirmado sem sessão: as funções novas existem na base e recusam quem não entrou.
- **Medição.** Base em memória com 30 projetos e 6000 medições fictícias: a primeira sincronização completa do administrador demora cerca de 2,2 s no servidor (1,1 s antes dos cargos, com o dono) e cresce em proporção. Não foi preciso mexer na base.
- **Problema 1.** O aparelho do administrador passava a descarregar as fotografias e os percursos GPS de todas as obras, sem dar prioridade à que está aberta.
- **Correção 1** (`sync/fileOrder.ts`). O projeto aberto vem sempre primeiro, para todos os cargos. No administrador, os ficheiros de uma obra que não criou só chegam depois de a abrir nesse aparelho; ao abri-la, sincroniza logo. Medições, folhas e documentos chegam sempre. O painel da base central diz quantos projetos estão nesta situação.
- **Problema 2.** As fotografias recebidas de colegas ficavam guardadas, mas o mapa e o separador Fotos só as mostravam depois de trocar de projeto ou reabrir a aplicação. **Correção:** a lista é lida de novo quando chegam.
- **Sem alteração.** Coordenadores e utilizadores continuam a receber tudo dos seus projetos. Limite de 60 fotografias por sincronização.
- **Verificação.** `ficheiros-administrador.test.ts` (5, com as migrações reais). No navegador, a 375×812 e 768×1024, com base de ensaio: nenhuma fotografia antes de abrir, só as da obra aberta depois, e as novas a aparecer com o separador aberto. Dados de ensaio apagados.
- **Por provar.** Com contas e fotografias verdadeiras (V66).

### 5.71 Adicionar pessoas na aplicação e mudar a palavra-passe (2026-12-23, v0.52.0, função "criar-conta")

- **Pedido.** O utilizador aceitou a proposta: um botão para criar contas de pessoas novas dentro da aplicação, só para o administrador.
- **Ecrã.** Menu de projetos → **Pessoas e cargos** → **Adicionar pessoa**: nome, e-mail, cargo e, se se quiser, o projeto a que fica logo ligada. No fim aparece uma palavra-passe provisória, uma única vez, com **Enviar** e **Copiar**.
- **Servidor.** Criar contas exige uma chave secreta, que não pode estar na aplicação. Corre numa função do próprio Supabase (`supabase/functions/criar-conta/index.ts`), que já lá tem essa chave: não se copia nem se escreve em lado nenhum. Um só ficheiro, sem dependências. Plano gratuito: 500 000 chamadas por mês.
- **Segurança.** O cargo é perguntado à base com a sessão de quem pede; só o administrador passa. O registo público continua desligado. A palavra-passe provisória não fica guardada nem registada. A criação fica em `company_role_log`, com quem a fez.
- **Conta que já existe.** Se já foi usada, nunca é alterada. Se nunca foi usada (por exemplo, a resposta perdeu-se por falta de rede), repetir com o mesmo e-mail dá outra palavra-passe provisória, sem duplicar a conta.
- **Palavra-passe.** Quem entra com a provisória vê logo o pedido para escolher a sua. Qualquer pessoa a pode mudar no painel da base central, confirmando a atual.
- **Sem a função instalada** o botão explica o que falta; o resto funciona como antes.
- **Limitação.** Quem se esquecer da palavra-passe continua a precisar do painel do Supabase. O administrador não pode mudar a de uma conta em uso, para ninguém poder validar registos em nome de outra pessoa.
- **Verificação.** `criar-conta.test.ts` (13): função verdadeira e aplicação, contra as migrações reais; só a parte de contas do Supabase é imitada. No navegador, a 375×812 e 768×1024, com base de ensaio: função por instalar, criar, entrar com a provisória, escolher a definitiva. Dados de ensaio apagados.
- **Por provar.** A função instalada no Supabase verdadeiro (§0.23 do guia) e a V67.
