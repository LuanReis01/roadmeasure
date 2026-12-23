# Pinturas: sinalização horizontal (v0.51.0)

Mede-se a sinalização em **Medir** e os resultados aparecem em **Pinturas**, à direita do mapa, com as entradas **Medições**, **Registo Diário**, **Documentos** e, quando o projeto tem lista de preços, **Auto de medições**. Folhas e validação, painel, catálogo e dados da empreitada estão em **Mais opções**.

> Estado (2026-12-19): funciona no aparelho, com e sem rede. O utilizador confirmou as migrações **0015 e 0016** aplicadas; falta a prova com contas reais (V39, V45). As linhas não levam imagem (decisão do utilizador). As outras 29 marcações têm desenho à escala, que vem com a aplicação (§7).

## 1. O que se reutilizou

Não havia nada de produção antes desta fase. Foram aproveitados: projetos e membros (empreitada = projeto), contas e papéis, sincronização, fotografias, gerador de PDF, gerador de Excel e base local. A tabela antiga `rm.sign_catalog` está vazia, só aceita unidades e campos diferentes destes, e não foi usada nem alterada.

## 2. Arquitetura

Código em `apps/web/src/features/producao/`, carregado só quando se abre o ecrã (fica disponível sem rede depois da primeira visita).

| Ficheiro | Papel |
|---|---|
| `model.ts` | Tipos e regras puras: área, totais, estados, duplicações, horas |
| `catalogSeed.ts` | Catálogo inicial com os fatores da empresa |
| `catalogRepo.ts`, `docRepo.ts` | Dados no aparelho, histórico local, conflitos |
| `prodSync.ts`, `actions.ts` | Envio e receção; decisões que só o servidor toma |
| `prodExport.ts`, `exportFiles.ts` | PDF e Excel |
| `prodStats.ts`, `Dashboard.tsx` | Painel |
| `ProductionScreen.tsx`, `DocEditor.tsx`, `DocParts.tsx`, `DiarySections.tsx`, `MeasurePicker.tsx`, `LinesTable.tsx`, `CatalogTab.tsx`, `SettingsTab.tsx`, `ui.tsx` | Ecrãs |

| `paintFlow.ts`, `paintTools.ts`, `PaintScreens.tsx`, `PaintStrip.tsx` | Dar uma marcação a uma medida, confirmar e adicionar |
| `tools.ts`, `ToolSetup.tsx`, `MarkCards.tsx` | Formas de medir do menu Medir e o ecrã de cada uma. A unidade do catálogo decide onde aparece cada marcação (ml, m², un) |
| `Measures.tsx`, `sheetExport.ts` | Pinturas → Medições e a Folha de Medição exportada |

### Do mapa às Pinturas (v0.34.0; menu refeito na v0.49.0)

1. **Medir** → a forma de medir: **Eixo + guias em percurso** no topo; **Linhas** (linha, 2 pontos, rotunda, meia rotunda, percurso a pé ou de carro); **Marcações** (área, contar, passadeiras e barras).
2. Um só ecrã pede o que essa forma mede (`ToolSetup.tsx`). Linhas: eixo, guias, os dois ou só medir, e depois tipo, espessura e traço/espaço. Área e contar: a marcação, pelo desenho, ou só medir. Passadeiras e barras: quantidade × comprimento. A última escolha fica lembrada no aparelho. Para uma medida já conhecida: **Escrever sem usar o mapa**.
3. A medição entra sozinha na folha do dia (desde a v0.39.0). Só se confirma à mão quando há algo a decidir: quantidade escrita, medida com multiplicador ou projeto só de leitura.

Uma medição de pintura é uma linha de uma folha (`ProdLine`), com `measurementId` (a medida no mapa) e `config` (largura e traço/espaço). Vai para a folha do dia, criada sozinha **por aparelho e empreitada**, para duas pessoas não escreverem na mesma. Não há tabelas, catálogo nem cálculo novos, e **não foi precisa migração**: o servidor guarda estes campos no mesmo registo.

- A mesma medida com a mesma marcação não entra duas vezes. Com outra marcação, é outro trabalho e entra.
- Se a medida for alterada no mapa, a medição de pintura **mantém** a quantidade; o detalhe avisa e deixa usar o valor novo. Se for apagada, a medição fica, com aviso.
- Se a folha do dia já foi submetida, a medição seguinte abre outra.

### Eixo e guias (v0.35.0)

Decisão do utilizador (2026-12-19): nas linhas escolhe-se **Eixo** ou **Guias**, e nas guias a medição conta sempre **× 2**.

- Vale para tudo o que se mede em metros lineares, no mapa e ao escrever à mão. É obrigatório escolher.
- Os tipos **Guia contínua** e **Guia dentada** são sempre guias. A M18 (linhas de guia em cruzamentos) não é desse tipo: escolhe-se.
- `ProdLine.position` guarda a escolha. `qty` guarda **já o dobro**, para o servidor, os totais e as versões anteriores da aplicação darem o mesmo resultado sem migração.
- Medições anteriores não mudam (contam uma vez); pode indicar-se a posição enquanto a folha estiver em rascunho.
- Trocar entre Eixo e Guias mantém o comprimento medido. O PDF mostra "Guias: 2 × 500 ml"; o Excel tem as colunas Posição e Medido.
- A mesma medida do mapa pode dar o eixo e as guias; não entra duas vezes com a mesma posição.

### Só medir, eixo ou guias em Linha e 2 pontos (v0.36.0)

- Linha e 2 pontos têm quatro opções: **Só medir** (a que aparece ao abrir), **Eixo** (× 1), **Guias** (× 2, lado direito e esquerdo) e **Eixo + guias** (× 3). Nos percursos, e em medidas já feitas, escolhe-se no detalhe da medição.
- O total a contar assim vale na lista, nos relatórios, na progressiva e na base central. O comprimento medido não muda.
- Guarda-se em `route.posicao` (jsonb que o servidor já aceita): **sem migração**. Ver `features/measure/lineRole.ts`.
- Mapa: guias = uma linha branca de cada lado; eixo = linha amarela tracejada ao meio; só medir = linha amarela simples. É uma representação, não um desenho à escala nem do tipo de linha (decisão do utilizador, 2026-12-19).
- Ao dar uma marcação de pintura, a posição passa para a marcação e a quantidade parte do comprimento medido: nunca dobra duas vezes.

### Entrada automática na folha (v0.39.0)

Decisão do utilizador (2026-12-19): o que se mede com Linha, 2 pontos e Área vai para a folha sem passos a mais.

- **Linha e 2 pontos:** ao escolher Eixo, Guias ou Eixo + guias, escolhe-se o tipo de linha. Ao concluir, entra uma medição por posição (guias × 2).
- **Área:** escolhe-se a marcação. Se ficar por escolher, a aplicação pergunta no fim.
- O último tipo usado fica lembrado no aparelho e aparece sempre no painel.
- **Só medir** fica só no mapa. O detalhe da medida avisa quando ela não está na folha.
- O resultado tem **Retirar da folha**; a medida continua no mapa.
- Se a entrada na folha falhar, a medida fica no mapa e há aviso.
- Continuam a pedir confirmação: o percurso Eixo + guias (os troços podem ser corrigidos antes) e as quantidades escritas à mão.
- Código: `toolMark.ts` (tipos lembrados), `autoSheet.ts` (entrada na folha), `ToolMarkPicker.tsx`. Sem migração.

### Desenho da marcação no mapa (v0.48.0)

- Na **Área** com Yellow Box ou raias, a área contornada mostra o desenho da marcação, ao marcar (a partir do 3.º ponto) e depois de guardada: Yellow Box quadriculada a amarelo, raias oblíquas de 0,30 e 0,50 m a branco e, nas realmente pintadas, branco cheio.
- É à escala (cotas do quadro L do RST), mas é só representação: não entra nas contas. O sentido das raias não é o real; desenham-se a 45° do lado maior.
- Abaixo do zoom 17 vê-se só a cor. Retirar da folha tira o desenho.

### Linha pela estrada (v0.39.1)

A ferramenta Linha tem **À mão** (retas entre os pontos; é sempre a que vem escolhida) e **Ajustar à estrada**.

- Entre cada dois pontos usa-se o mesmo cálculo dos 2 pontos: caminho mais curto no eixo da Rede Rodoviária Nacional, com pontos a menos de 40 m. O traçado vê-se antes de concluir.
- Troço sem caminho (rua municipal, por exemplo): fica em linha reta, com aviso. A medida só se chama "Pela estrada" se todos os troços o forem.
- A medida e a folha usam o comprimento do traçado. Sem migração. Código: `features/measure/lineRoad.ts`.

### Eixo + guias em percurso, com o tipo do eixo a mudar (v0.37.0)

**Medir → Eixo + guias em percurso.** Escolhem-se as guias (iguais em todo o percurso) e o eixo do início. Durante a gravação, **Mudar o tipo do eixo** abre um troço novo nesse sítio, sem parar a medição.

- Cada mudança guarda a hora e a posição GPS (`TrackRow.road`, só no aparelho) e sobrevive ao fecho da aplicação. Regras puras em `roadPlan.ts`.
- No fim: guias = comprimento total × 2 × fator; eixo = soma dos troços de cada tipo × fator desse tipo. A soma dos troços é sempre o comprimento do percurso. Pausas e lacunas não contam.
- No resumo pode corrigir-se o início ou o tipo de cada troço, dividir ou juntar. Também há "Sem eixo".
- Entram em Pinturas uma medição de guias e uma por tipo de eixo, todas ou nenhuma. `partOf` guarda o comprimento total do percurso; `route.eixoM` guarda o eixo pintado quando não é o comprimento todo. Sem migração.
- Motor GPS, regras adaptativas versão 2: um carro parado com posições a chegar deixa de abrir uma lacuna. Antes, parar mais de 15 s perdia o troço até ao ponto seguinte. Percursos já gravados mantêm as decisões.

### Lista de preços e auto de medições (v0.50.0, migração 0022)

Código em `apps/web/src/features/documentos/`. Só dentro de um projeto criado.

1. **Pinturas → Documentos → Escolher o ficheiro da LPU** (Excel, CSV ou PDF com texto).
2. Conferir os artigos; tocar numa linha corrige-a.
3. Conferir as marcações de cada artigo (vêm sugeridas) e guardar.
4. A partir daí, cada medição entra no artigo da sua marcação. O auto está em **Pinturas → Auto de medições**, por mês ou desde o início, e exporta-se em Excel.

| Unidade do artigo | O que conta |
|---|---|
| ml | Comprimento da folha (guias × 2); passadeiras e barras: quantas × comprimento |
| m² | Área pintada da folha |
| un | Quantidade; cada passadeira medida ou cada barra de paragem conta 1 |
| vg, dia, hora… | Quantidade escrita à mão, com data |

O auto não se guarda: calcula-se sempre das folhas em vigor, aprovadas ou não (diz quantas estão aprovadas). Canceladas, rejeitadas e eliminadas não contam. Valor = quantidade acumulada × preço, ao cêntimo; o do período é a diferença entre acumulados.

A lista e o auto são do projeto: todos os membros os veem. Os preços só chegam a quem os pode ver (§5); os outros veem quantidades.

### Memória de cálculo (v0.51.0)

**Pinturas → Memória de cálculo**: como se chega a cada quantidade, medição a medição, por artigo da lista (ou por marcação, em m², se não houver lista). As quantidades são as do auto. Tocar numa medição mostra o detalhe e permite corrigi-la, se a folha ainda não foi submetida. Exporta-se em Excel. Nunca tem preços.

## 3. Cálculo

**Área efetiva = fator do catálogo × quantidade.** A aplicação não calcula fatores a partir da largura, do traço/espaço ou da geometria: usa o valor do catálogo.

- Cada medição guarda uma cópia do elemento (código, fator, unidade, versão e imagem). Mudar o catálogo não muda medições feitas.
- Um elemento sem fator confirmado pode ser registado, mas não entra nas somas e impede a submissão. O servidor também o recusa.
- O servidor confirma que o fator da medição é o da versão indicada do catálogo.

### Igual à folha de medições da empresa (v0.38.0)

O utilizador entregou o Excel "FOLHA DE MEDIÇÕES" (2026-12-19). Os fatores vêm das fórmulas desse ficheiro:

- **Raias oblíquas (área envolvente) e Yellow Box:** a folha **divide** por 4,5 ou 2,67. O catálogo multiplicava, o que dava áreas 20 ou 7 vezes maiores.
- **Tracejadas:** valor sem arredondar (0,0714286 em vez de 0,071).
- **Triângulo de 3,22 m²:** é o de H = 6,00 m.

A correção é a migração [`0017_fatores_folha.sql`](../db/migrations/0017_fatores_folha.sql) (31 elementos). Aplicada pelo utilizador em 2026-12-19; cada aparelho recebe os valores novos ao sincronizar. As medições já feitas não mudam; em rascunho, cada uma pode passar para a versão nova.

**Bandas cromáticas:** contam a dobrar (decisão do utilizador, 2026-12-19), como na fórmula da folha. Fator 2, pela migração [`0018_bandas_a_dobrar.sql`](../db/migrations/0018_bandas_a_dobrar.sql).

### Tipos que a folha não tem (v0.39.2, migração 0019)

Pedido do utilizador (2026-12-20): usar a lógica da folha para calcular os tipos que lá não estão. A aplicação continua a não calcular fatores: os valores ficam no catálogo. Regras tiradas das fórmulas da folha:

- **Linha:** largura × traço ÷ (traço + espaço). Linhas paralelas somam-se.
- **Inscrição:** área de cada letra. STOP 1,32 = 4 × 0,33; BUS = STOP × 0,75 = 3 × 0,33.
- **Área envolvente:** divide-se. **Área realmente pintada:** × 1.

O traço/espaço vem do quadro 2.1 do InIR (*Marcas Rodoviárias — Características Dimensionais*). A LBTd de 0,15 m não está nesse quadro: vem da tabela da empresa, com a relação 5/2 da de 0,12 m.

| Marcação | Antes (um só fator) | Agora |
|---|---|---|
| LBM (contínua + tracejada) | 0,15 | 0,129 a 0,257, por largura e traço/espaço |
| LBTd (dupla tracejada) | 0,12 | 0,143 / 0,171 / 0,214 |
| LBTa (abrandamento, aceleração) | 0,15 | 0,086 / 0,107 / 0,129 |
| BUS contínua | 0,20 | 0,20 / 0,25 / 0,30 |
| BUS tracejada | 0,20 | 0,086 / 0,107 / 0,129 |
| Linhas de guia (M19) | 0,15 | contínua 0,10 / 0,12 / 0,15; tracejada 1,5/2 0,043 / 0,051 / 0,064 |
| Tracejada 0,50 m, 50/50 cm (cedência) | não havia | 0,25 |
| Outras inscrições 1,60 m | 1 por inscrição | 0,33 por letra |
| STOP de 4,00 m | 3,22 (o valor do triângulo de 6,00 m) | 3,67 (área das letras do RST, quadro L) |

Os cinco elementos antigos ficam inativos; as medições feitas com eles não mudam. Na folha Excel, estes tipos só aparecem quando têm medições.

**Por confirmar com a empresa (não alterado):**

- **Yellow Box ÷ 2,67:** a malha oficial (0,15 m, quadrícula de 2,00 m) dá cerca de ÷ 6,9. O 2,67 é igual ao das raias de 0,50 m.
- **Quadrados e cedência × 1:** certo para a área realmente pintada. Contornar a marca inteira no mapa conta também os intervalos.

### Passadeiras e barras de paragem (v0.40.0, sem migração)

Decisão do utilizador (2026-12-20): **quantidade × comprimento × largura**, com a largura já preenchida a 0,50 m. Exemplo: 6 marcas de 4 m = 6 × 4,00 × 0,50 = 12 m².

- São duas marcações separadas, as da folha da empresa ("Passadeiras" e "Barras Paragem"), com grupo, subtotal e linha próprios.
- Não se contornam no mapa. A ferramenta Área deixou de as propor; uma medida que já esteja no mapa ainda pode receber essa marcação, com aviso.
- A medição guarda `bars` (quantidade, comprimento e largura) e `qty` em m². O fator é 1, por isso o servidor aceita-a sem alterações. Corrigir um dos três valores refaz a área.
- A conta aparece na lista, no detalhe, no histórico, no PDF e no Excel detalhado (coluna Configuração). Na folha da empresa vão os m².
- O elemento "Passadeira por barras de 0,50 × 3,00 m" (migração 0020, v0.39.4) deixou de ser preciso. Se a 0020 tiver sido aplicada, a aplicação não o mostra para medir.

## 4. Folhas, diários e duplicações

- Uma medição pertence a **um só** registo e tem um identificador único na base de dados.
- Um registo diário novo fica logo ligado às medições desse dia que ainda não estejam noutro diário. Se aparecerem depois, o diário mostra **Associar as medições deste dia**.
- **Modo A:** escrever quantidades no diário (produção não medida no mapa). **Modo B:** associar folhas a um ou mais diários. Associar é uma ligação; não copia medições.
- No painel, cada medição conta uma vez, na data do registo onde foi escrita.
- Se a produção direta tiver medições iguais às da folha associada, o diário avisa. Não apaga nada.
- Os números oficiais (FM-0001, DP-0001) são dados pela base central. Pode indicar-se um número próprio.

## 5. Permissões (verificadas no servidor)

### Cargos (v0.51.0, migração 0023)

Cada conta tem um cargo na empresa. Só contam depois de se definir o primeiro administrador: `select rm.set_admin('e-mail');`.

| | Administrador | Coordenador | Utilizador |
|---|---|---|---|
| Projetos que vê | Todos | Os que criou ou a que foi adicionado | Aqueles a que foi adicionado |
| Criar projetos | Sim | Sim | Não |
| Juntar e retirar pessoas | Sim | Nos seus projetos | Não |
| Medir e corrigir medições | Sim | Sim | Sim |
| Lista, auto e memória de cálculo | Com preços | Com preços | Só quantidades |
| Alterar a lista e o auto | Sim | Sim | Não |
| Validar registos | Sim | Sim | Só com uma função atribuída |
| Mudar o nome ou eliminar o projeto | Sim | Só os que criou | Não |
| Definir cargos | Sim | Não | Não |

"Só leitura" num projeto vale para coordenadores e utilizadores. O "Projeto local" é só de cada pessoa. Se alguém tiver a função Fiscalização, esse passo é só dessa pessoa.

### Funções por empreitada

Sem cargos definidos, os papéis do projeto (dono, editor, leitor) mandam. A cada pessoa o dono (ou, com cargos, quem gere o projeto) pode atribuir **funções**:

| Ação | Quem pode |
|---|---|
| Ver | Membros da empreitada |
| Criar e alterar rascunhos | Dono e editores |
| Submeter | Autor, chefe de equipa, encarregado, administrativo ou responsável de obra |
| Validar, devolver, rejeitar | Só quem tem a função do passo pendente |
| Corrigir um registo submetido (com motivo) | Administrativo, responsável de obra, direção de produção, ou quem decide o passo |
| Cancelar depois de submetido, abrir revisão | Responsável de obra ou direção de produção |
| Definições, passos e funções | Dono; com cargos, administrador e coordenador |
| Catálogo e imagens | Gestores do catálogo (permissão à parte) |
| Ver a lista e o auto, sem preços | Membros da empreitada |
| Ver os preços | Dono, Administrativo, Responsável de obra, Direção de produção; com cargos, só administrador e coordenador |
| Carregar ou alterar a lista e o auto | Quem vê os preços, se não for só leitor do projeto |

O primeiro gestor do catálogo é definido no SQL Editor: `select rm.set_catalog_manager('e-mail');`.

## 6. Validação

Passos por omissão: encarregado → responsável de obra → direção de produção. A fiscalização é opcional. Cada empreitada escolhe os seus; um registo já submetido mantém os que tinha.

Estados: Rascunho, Submetido, Em validação, Devolvido para correção, Validado, Aprovado, Rejeitado, Cancelado.

- Cada passagem regista pessoa, função, data, estados, observações e motivo. Este histórico só aceita acrescentos.
- Corrigir um registo já submetido volta ao primeiro passo.
- Aprovar bloqueia e guarda uma cópia completa, incluindo as folhas associadas. Alterar depois exige abrir uma **revisão**, com motivo; a cópia aprovada fica.
- Um diário só é aprovado depois de as folhas associadas estarem aprovadas.
- Sem rede, submeter é um pedido por enviar. Nunca aparece como submetido nem aprovado antes de o servidor confirmar.

## 7. Imagens

- Ficam guardadas na base e no aparelho, com o original (SVG ou PNG) e uma versão PNG. Não há ligações externas.
- **Linhas sem imagem:** tudo o que se mede em metros lineares ou cujo nome começa por "Linha" não mostra nem pede imagem (`needsImage`, em `model.ts`).
- **Desenhos que vêm com a aplicação** (`markArt.ts`, `markGlyphs.ts`): 32 desenhos para as 29 marcações que não são linhas. Não precisam de rede nem de migração, e a medição continua a ser enviada com `imageHash` vazio. Uma imagem carregada no catálogo tem prioridade. Elementos novos ficam com "imagem pendente".
- **De onde vêm:**

  | Desenhos | Fonte |
  |---|---|
  | Setas, triângulos, raias, yellow box, bandas, letras e algarismos | RST, quadro L ([Declaração de Retificação n.º 60-A/2019](https://diariodarepublica.pt/dr/detalhe/declaracao-retificacao/60-a-2019-127498156)) |
  | Passadeiras, ciclistas, lomba e símbolo de acessibilidade | RST, quadros XXXVIII e XLIII (mesmo diploma) |
  | Setas triplas | InIR, *Marcas Rodoviárias — Características Dimensionais*, fig. 5.2 (não constam do RST em vigor) |
  | Grávidas, crianças de colo, idosos e elétricos | Pictogramas do RST (painéis 11q e 11l, sinal A15), com o contorno do [Catálogo S.N.S.V. 2026](https://snsv.pt/wp-content/uploads/2026/02/CatalogoSNSV_2026.pdf). **O RST não define versão para o pavimento**: confirmar com o desenho que a empresa pinta |

- São redesenhos à escala, não digitalizações, e cada um diz a sua fonte no catálogo.
- **Controlo:** as áreas pelas cotas oficiais ficam a menos de 4% dos fatores da empresa nas setas e nos triângulos, exceto a seta tripla de 7,50 m (3,84 contra 3,63) e a M16b (cerca de 2,02 contra 1,87). O triângulo "3,22 m²" é o oficial de 6,00 m. Os fatores não foram alterados.
- **Códigos do RST:** a migração [`0016_codigos_rst.sql`](../db/migrations/0016_codigos_rst.sql) corrige 24 elementos. Não muda fatores, e as medições feitas mantêm o código que tinham. Desde a v0.46.0 a aplicação já traz o catálogo como fica depois das migrações 0016 a 0019 (`catalogo-atual.json`, comparado com a base central por `db/test/catalogo-da-app.test.ts`); `catalogSeed.ts` continua igual à 0015.

  | Marcação | Antes | RST |
  |---|---|---|
  | Guias contínuas / dentadas (Spray) | M6 / M6a | M19 |
  | Linhas de guia (Manual) | M18 | M19 |
  | Sentido reversível | M4 | M5 |
  | Abrandamento / aceleração | M5 | M6 / M6a |
  | Bandas cromáticas | M19 | M20 |
  | Yellow box | — | M17b |
  | Inscrição STOP | M20 | M8a |
  | Triângulos | M9a / M20 | M9a |
  | BUS, outras inscrições e símbolos | M20, M21 | sem código próprio |
- Uma imagem nunca é substituída por cima: entra uma nova e as medições antigas mantêm a sua.
- Quem carrega indica se é desenho oficial ou da empresa, e de onde vem.
- SVG com programas ou ligações externas são recusados.
- A mesma imagem aparece na escolha, na memória de cálculo, no PDF e no Excel, com as proporções originais.

## 8. Sem rede e conflitos

Tudo grava primeiro no aparelho. O registo mostra sempre se está por enviar. Repetir um envio não duplica. Se duas pessoas alterarem o mesmo registo, aparecem as duas versões para escolher; a outra fica no histórico.

## 9. Exportações

- **Folha de Medição** (Pinturas → Medições): PDF e Excel com as medições mostradas, depois dos filtros, mesmo de várias folhas. Não cria registos. Diz quantas estão aprovadas.
- **Folha da empresa (Excel):** o modelo da empresa, com os mesmos blocos, cores e fórmulas, mais as 7 marcações do catálogo que não tinha. As quantidades vão para PARTES DIÁRIAS, uma coluna por dia. Uma medição com outro fator fica numa linha própria, para o total ser o da aplicação. Código em `folhaModelo/`.
- **Registo Diário de Produção:** PDF e Excel do diário, com o tipo de pintura e as observações de trabalhadores e meios.
- **PDF:** identificação, medições com imagem, subtotais e totais, equipa, meios, materiais, qualidade, segurança, fotografias e validações. Diz em cima se não está aprovado.
- **Excel:** folhas Identificação ou Diário, Medições, Resumo e Validações. Área e somas são fórmulas; as imagens estão incorporadas.
- **Painel:** Excel com todas as medições filtradas.

## 10. Base de dados

Migração [`0015_producao.sql`](../db/migrations/0015_producao.sql), não destrutiva: só cria tabelas e funções novas. Tabelas: `paint_catalog`, `paint_catalog_versions`, `paint_images`, `catalog_managers`, `prod_settings`, `prod_functions`, `prod_docs`, `prod_lines`, `prod_links`, `prod_revisions`, `prod_events`, `prod_approvals`. Nenhuma tem acesso direto; tudo passa pelas funções.

Migração [`0022_documentos.sql`](../db/migrations/0022_documentos.sql): `project_docs`, `project_doc_revisions` e `project_files`, com as mesmas regras.

Migração [`0023_cargos.sql`](../db/migrations/0023_cargos.sql): `company_roles`, `company_role_log` e `personal_projects`, com as mesmas regras.

## 11. Testes

- 16 testes com a base de dados real em memória (catálogo, cálculo, permissões, passos, revisões, duplicações).
- 9 testes de sincronização (sem rede, resposta perdida, conflito, sem a 0015).
- 11 do catálogo e cálculo, 7 das exportações, 5 do painel.
- Ecrãs vistos em 375×812, 812×375, 768×1024 e computador. Um Excel gerado foi aberto no Microsoft Excel: fórmulas recalculadas e imagens presentes.
- 14 do percurso Medir → Pinturas (categorias, exemplos de cálculo, folha do dia, percurso GPS, diário, exportações) e 1 de sincronização dos campos novos com as migrações reais.
- v0.34.0 vista em 375×812, 768×1024 e computador, com medidas de ensaio em localhost (já apagadas).

## 12. Limitações

- As contas novas criam-se em **Pessoas e cargos → Adicionar pessoa** (v0.52.0; precisa da função `criar-conta`, guia §0.23). Quem se esquecer da palavra-passe continua a precisar do painel do Supabase.
- Quem deixa de ver preços só fica sem eles no aparelho quando este sincronizar.

- A leitura da LPU foi afinada só com listas fictícias. Um formato muito diferente pode obrigar a escolher as colunas à mão. PDF digitalizado e Excel antigo (.xls) não se leem.

- A mudança do tipo do eixo a meio do percurso foi testada só com GPS simulado; falta no carro (V48). Um aparelho que deixe de enviar posições quando está parado continua a abrir uma lacuna; o resumo avisa quantos metros ficaram por contar.
- **Por provar na base verdadeira:** envio, submissão e validação com contas reais (V38 a V41, V45).
- O percurso GPS com marcação foi testado só em simulação; falta no terreno (V43).
- As horas de cada trabalhador são calculadas (entrada, saída e pausa); não se escrevem à mão.
- Faltam os códigos RST das linhas tracejadas, que não foram inventados, e confirmar os quatro pictogramas indicados no §7.
- As validações exigem rede.
- Os avisos dizem a quem valida que há um registo à espera (desde a v0.44.0). A notificação com a aplicação fechada depende da configuração em [NOTIFICACOES](NOTIFICACOES.md).
- Uma fotografia de um colega só entra no PDF depois de chegar a este aparelho; caso contrário, o PDF diz que não está disponível. No aparelho do administrador, as de uma obra que não criou chegam depois de a abrir.
- Se uma folha aprovada for revista, o total visível do diário passa a seguir a folha nova. A cópia aprovada do diário mantém os valores antigos.
