# Produção de sinalização horizontal (v0.32.0)

Catálogo de marcações, folhas de medições, diários de produção, validação e painel. Abre-se no botão **Pintura**, à direita do mapa.

> Estado (2026-12-18): funciona no aparelho, com e sem rede. Enviar, submeter e validar precisam da **migração 0015** na base central (GUIA_TESTES §0.14). As linhas não levam imagem (decisão do utilizador). As outras 29 marcações têm desenho à escala, que vem com a aplicação (§7).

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

## 3. Cálculo

**Área efetiva = fator do catálogo × quantidade.** Nada é calculado a partir da largura, do traço/espaço ou da geometria: esses campos são só informativos.

- Cada medição guarda uma cópia do elemento (código, fator, unidade, versão e imagem). Mudar o catálogo não muda medições feitas.
- Um elemento sem fator confirmado pode ser registado, mas não entra nas somas e impede a submissão. O servidor também o recusa.
- O servidor confirma que o fator da medição é o da versão indicada do catálogo.

## 4. Folhas, diários e duplicações

- Uma medição pertence a **um só** registo e tem um identificador único na base de dados.
- **Modo A:** medir diretamente no diário. **Modo B:** fazer uma folha e associá-la a um ou mais diários. Associar é uma ligação; não copia medições.
- No painel, cada medição conta uma vez, na data do registo onde foi escrita.
- Se a produção direta tiver medições iguais às da folha associada, o diário avisa. Não apaga nada.
- Os números oficiais (FM-0001, DP-0001) são dados pela base central. Pode indicar-se um número próprio.

## 5. Permissões (verificadas no servidor)

Os papéis do projeto (dono, editor, leitor) continuam iguais. A cada pessoa o dono atribui **funções** por empreitada:

| Ação | Quem pode |
|---|---|
| Ver | Membros da empreitada |
| Criar e alterar rascunhos | Dono e editores |
| Submeter | Autor, chefe de equipa, encarregado, administrativo ou responsável de obra |
| Validar, devolver, rejeitar | Só quem tem a função do passo pendente |
| Corrigir um registo submetido (com motivo) | Administrativo, responsável de obra, direção de produção, ou quem decide o passo |
| Cancelar depois de submetido, abrir revisão | Responsável de obra ou direção de produção |
| Definições, passos e funções | Dono |
| Catálogo e imagens | Gestores do catálogo (permissão à parte) |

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
- **Códigos do RST:** a migração [`0016_codigos_rst.sql`](../db/migrations/0016_codigos_rst.sql) corrige 24 elementos. Não muda fatores, e as medições feitas mantêm o código que tinham. A carga inicial da aplicação continua igual à 0015; os códigos novos chegam com a sincronização.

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

- **PDF:** identificação, medições com imagem, subtotais e totais, equipa, meios, materiais, qualidade, segurança, fotografias e validações. Diz em cima se não está aprovado.
- **Excel:** folhas Identificação ou Diário, Medições, Resumo e Validações. Área e somas são fórmulas; as imagens estão incorporadas.
- **Painel:** Excel com todas as medições filtradas.

## 10. Base de dados

Migração [`0015_producao.sql`](../db/migrations/0015_producao.sql), não destrutiva: só cria tabelas e funções novas. Tabelas: `paint_catalog`, `paint_catalog_versions`, `paint_images`, `catalog_managers`, `prod_settings`, `prod_functions`, `prod_docs`, `prod_lines`, `prod_links`, `prod_revisions`, `prod_events`, `prod_approvals`. Nenhuma tem acesso direto; tudo passa pelas funções.

## 11. Testes

- 16 testes com a base de dados real em memória (catálogo, cálculo, permissões, passos, revisões, duplicações).
- 9 testes de sincronização (sem rede, resposta perdida, conflito, sem a 0015).
- 11 do catálogo e cálculo, 7 das exportações, 5 do painel.
- Ecrãs vistos em 375×812, 812×375, 768×1024 e computador. Um Excel gerado foi aberto no Microsoft Excel: fórmulas recalculadas e imagens presentes.

## 12. Limitações

- **Por provar na base verdadeira:** envio, submissão e validação com contas reais (V38 a V41).
- Faltam os códigos RST das linhas tracejadas, que não foram inventados, e confirmar os quatro pictogramas indicados no §7.
- As validações exigem rede.
- Os avisos (sino e push) não incluem ainda a produção: quem valida vê "à espera da sua validação" ao abrir o ecrã.
- Uma fotografia de um colega só entra no PDF depois de chegar a este aparelho; caso contrário, o PDF diz que não está disponível.
- Se uma folha aprovada for revista, o total visível do diário passa a seguir a folha nova. A cópia aprovada do diário mantém os valores antigos.
