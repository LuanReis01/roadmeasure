# RoadMeasure — Guia de testes passo a passo

Data: 2026-12-12 (Parte 6B: 2026-12-15) · Versão da aplicação: **v0.12.0** (E1/E1b/E2, C-1, correções de ecrã R)

Este guia cobre tudo o que ficou "para testar no fim": contas reais, sincronização, partilha de projetos, percursos GPS na base central, uso sem rede e relatórios. Para cada passo: **o que fazer** → **o que deve acontecer**. Se algo não corresponder, anote o número do passo, o que viu (captura de ecrã) e a hora.

Regras de segurança durante os testes:
- As contas e palavras-passe são criadas por si. Não envie palavras-passe por chat nem as escreva em ficheiros.
- Não abra nem copie a chave **service_role / secret** do Supabase. A aplicação só usa a chave pública.
- Use um projeto de teste (ex.: "Teste guia 2026-12") — não misture com trabalho real.

---

## Parte 0 — Preparação (≈ 15 min)

### 0.1 Abrir a aplicação no computador
Numa janela PowerShell, na pasta do projeto:

```powershell
$env:Path = "$env:USERPROFILE\.roadmeasure-tools\node-v22.24.0-win-x64;" + $env:Path
```

```powershell
npm run dev
```

Abrir `http://localhost:5173`. → O cabeçalho mostra **"v0.19.0 · inventário e relatórios"** (versões anteriores: "v0.18.0 · inventário e relatórios", "v0.17.0 · inventário e relatórios", "v0.16.0 · inventário e relatórios", "v0.15.0 · inventário e relatórios", "v0.14.4 · inventário e relatórios", "v0.14.3 · inventário e relatórios", "v0.14.2 · inventário e relatórios", "v0.14.1 · inventário e relatórios", "v0.14.0 · inventário e relatórios", "v0.13.0 · campo e sem rede", "v0.12.0 · integridade GPS"), "Projeto local" e "Entrar".

### 0.2 Testes automáticos (opcional, confirma que nada está partido)

```powershell
npm test
```

→ **475 testes aprovados, 0 falhados** (mais 1 ignorado: o relatório opcional da E3) (≈ 30 s). *(Atualizado em 2026-12-15, depois da E1, E1b, E2, da correção C-1, da E3, da E4, da E5, da E7, da E8, da E9, da E10, da E11, da E13 e da E14.)*

### 0.3 Aplicar as migrações 0004 e 0005 no Supabase — **já feito (2026-12-12)**, não repetir
No painel do Supabase (projeto `roadmeasure`) → **SQL Editor** → novo separador:
1. Colar o conteúdo de [`db/migrations/0004_partilha.sql`](../db/migrations/0004_partilha.sql) → **Run**. → "Success. No rows returned".
2. Novo separador, colar [`db/migrations/0005_ficheiros_gps.sql`](../db/migrations/0005_ficheiros_gps.sql) → **Run**. → "Success".
3. Verificar:
   ```sql
   select id, public, file_size_limit from storage.buckets where id = 'gps-percursos';
   ```
   → 1 linha: `gps-percursos | false | 10485760`.

Correr cada ficheiro **uma só vez**. Se preferir, posso fazê-lo consigo no navegador (como na 0001–0003), com verificação do conteúdo antes de correr.

### 0.4 Criar as contas de teste (só o utilizador)
*Authentication → Users → Add user → Create new user*, com **Auto Confirm User** ligado:
- **Conta A** (ex.: o seu e-mail) — será a dona do projeto.
- **Conta B** (ex.: um segundo e-mail seu ou de um colega) — será editor e depois leitor.


### 0.5 Aplicar a migração 0006 no Supabase (E5, origem «pela estrada») — **aplicada (2026-12-16)**
A migração **não é destrutiva**:
- aceita a origem `estrada` nas medições e acrescenta a coluna `route` (metadados do cálculo);
- converte as medições antigas que foram calculadas pela estrada (nota começada por "Medição por 2 pontos ao longo do eixo da Rede Rodoviária Nacional"), com uma revisão nova e o motivo no histórico.

Pode ser aplicada mais de uma vez. Até ser aplicada, as medições novas "pela estrada" ficam na fila do aparelho, com um aviso, e são reenviadas sozinhas depois.

1. **SQL Editor** → novo separador → colar [`db/migrations/0006_origem_estrada.sql`](../db/migrations/0006_origem_estrada.sql) → **Run**. → "Success".
2. Verificar: `select origin, count(*) from rm.measurements group by origin;` → aparece `estrada` se havia medições calculadas pela estrada.
3. Na aplicação: **Sincronizar**. → sem recusas.

### 0.6 Aplicar a migração 0007 no Supabase (E8, levantamentos) — **aplicada (2026-12-16)**
A migração **não é destrutiva**:
- acrescenta a coluna `levantamento` aos projetos (vazia nos existentes);
- atualiza `rm.my_projects`, `rm.entity_json` e `rm.apply_op` com o campo dos dados do levantamento;
- corrige um defeito: mudar o nome de um projeto já não apaga a descrição.

Pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0007_levantamentos.sql`](../db/migrations/0007_levantamentos.sql) → **Run**. → "Success".
2. Verificar: `select nome, levantamento from rm.projects order by nome;` → todos os projetos, com `{}` na coluna nova.
3. Na aplicação (como dono de um projeto partilhado): **Projetos → Dados** → preencher o estado e a estrada → **Guardar**. → "Guardado na base central…". Sem a 0007, o aviso diz que falta a migração e nada é alterado.

### 0.7 Aplicar a migração 0008 no Supabase (E7, fotografias) — **aplicada (2026-12-16)**
A migração **não é destrutiva**:
- cria o contentor **privado** `fotografias` (máx. 3 MB por ficheiro, só JPEG e JSON);
- as permissões são as dos projetos: os membros leem, o dono e os editores escrevem, e ninguém apaga.

Só vai para a nuvem a **cópia reduzida** (≤ 1600 px); o original fica no telemóvel. Pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0008_fotografias.sql`](../db/migrations/0008_fotografias.sql) → **Run**. → "Success".
2. **Storage** → aparece o contentor `fotografias`, marcado como privado.
3. Na aplicação: tirar uma fotografia num projeto partilhado → **Sincronizar**. → sem aviso de fotografias. Sem a 0008, o aviso diz que falta a migração e a fotografia fica no aparelho.

### 0.8 Aplicar a migração 0009 no Supabase (E9, inventário de elementos) — **aplicada (2026-12-16)**
A migração **não é destrutiva**:
- cria a tabela `rm.elements`, com as permissões dos projetos e o histórico automático, sem apagar;
- acrescenta a entidade "elemento" a `rm.entity_json` e `rm.apply_op`.

Pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0009_elementos.sql`](../db/migrations/0009_elementos.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from rm.elements;` → `0`, sem erro.
3. Na aplicação: criar um elemento num projeto partilhado → **Sincronizar**. → sem recusas. Sem a 0009, a recusa diz que falta a migração; o elemento fica no aparelho e é enviado sozinho depois.

### 0.9 Aplicar a migração 0010 no Supabase (E9, elementos nos levantamentos ligados) — **aplicada (2026-12-17)**, não repetir
O que muda: os membros de um levantamento ligado passam a **ver** (nunca a alterar) os elementos de outro levantamento ligados ao seu, mesmo sem serem membros desse outro levantamento.

Regra de segurança: a ligação só conta se quem a fez for **dono ou editor** do levantamento ligado. Assim ninguém consegue pôr elementos num levantamento alheio. As ligações que não contam ficam guardadas, apenas não dão acesso.

A migração **não é destrutiva** e pode ser aplicada mais de uma vez:
- acrescenta a coluna `surveys_verified` a `rm.elements`, calculada pelo servidor;
- atualiza as regras de leitura dos elementos e do registo de alterações;
- atualiza `rm.sync_pull`, para que um levantamento recebido por inteiro traga também os elementos ligados;
- nada é apagado e as revisões e o histórico não mudam.

1. **SQL Editor** → novo separador → colar [`db/migrations/0010_elementos_ligados.sql`](../db/migrations/0010_elementos_ligados.sql) → **Run**. → "Success".
2. Verificar: `select count(*) filter (where surveys_verified <> '{}') as ligados, count(*) as total from rm.elements;` → dois números, sem erro.
3. Na aplicação, fazer a **V24** (Parte 6B).

Sem a 0010, tudo funciona como até aqui: só quem é membro dos dois levantamentos vê o elemento em ambos.

### 0.10 Aplicar a migração 0011 no Supabase (rotundas na ortofoto, v0.24.0) — **aplicada (2026-12-17)**, não repetir
O que muda: o servidor passa a aceitar as medições **Rotunda** e **Meia rotunda**.

A migração **não é destrutiva** e pode ser aplicada mais de uma vez:
- acrescenta os valores `rotunda` e `meia-rotunda` ao tipo de medição;
- alarga a regra da geometria a estes dois tipos (linha com 3 ou mais pontos);
- as regras dos tipos existentes ficam iguais, nenhuma linha é alterada e as funções de sincronização não mudam.

1. **SQL Editor** → novo separador → colar [`db/migrations/0011_rotundas.sql`](../db/migrations/0011_rotundas.sql) → **Run**. → "Success".
2. Verificar: `select unnest(enum_range(null::rm.measure_kind));` → a lista inclui `rotunda` e `meia-rotunda`.

Sem a 0011, as rotundas ficam guardadas no aparelho e na fila de envio, com o motivo da recusa. Nada se perde: são enviadas na sincronização seguinte à aplicação da migração.

### 0.11 Aplicar a migração 0012 no Supabase (notificações, v0.26.0) — **aplicada (2026-12-18)**, não repetir
Não é destrutiva e pode ser aplicada mais de uma vez: só acrescenta tabelas, funções e um gatilho.

1. **SQL Editor** → novo separador → colar [`db/migrations/0012_notificacoes.sql`](../db/migrations/0012_notificacoes.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from pg_publication_tables where schemaname = 'rm' and tablename = 'notifications';` → **1**.
3. Opcional, avisos com a aplicação fechada: [NOTIFICACOES.md](NOTIFICACOES.md) §2, passo 2.

Sem a 0012, tudo o resto funciona; o sino diz que as notificações ainda não estão ativas.

### 0.12 Aplicar a migração 0013 no Supabase (histórico das calibrações de PK, v0.27.0) — **aplicada (2026-12-18)**, não repetir
Não é destrutiva, pode ser aplicada mais de uma vez e não depende da 0012.

1. **SQL Editor** → novo separador → colar [`db/migrations/0013_calibracoes_pk.sql`](../db/migrations/0013_calibracoes_pk.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from rm.pk_calibrations;` → **0**.

Sem a 0013, os PK confirmados sincronizam na mesma. Só o histórico das calibrações espera no aparelho.

### 0.13 Aplicar a migração 0014 no Supabase (partilhar conjuntos de PK, v0.28.0) — **aplicada (2026-12-18)**, não repetir
Não é destrutiva, pode ser aplicada mais de uma vez e não depende da 0012 nem da 0013.

1. **SQL Editor** → novo separador → colar [`db/migrations/0014_partilha_conjuntos.sql`](../db/migrations/0014_partilha_conjuntos.sql) → **Run**. → "Success".
2. Verificar: `select public from storage.buckets where id = 'conjuntos-pk';` → **false**.

Sem a 0014, os conjuntos continuam só no aparelho e a aplicação explica porquê ao tentar partilhar.

### 0.14 Aplicar a migração 0015 no Supabase (produção, v0.32.0) — **aplicada** (confirmado pelo utilizador em 2026-12-19)
Não é destrutiva e pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0015_producao.sql`](../db/migrations/0015_producao.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from rm.paint_catalog;` → **87**.
3. Dar a permissão de gestor do catálogo: `select rm.set_catalog_manager('e-mail da conta');`.

Sem a 0015, folhas e diários ficam guardados no aparelho e seguem quando ela existir.

### 0.15 Aplicar a migração 0016 no Supabase (códigos do RST) — **aplicada** (confirmado pelo utilizador em 2026-12-19)
Só depois da 0015. Não é destrutiva e pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0016_codigos_rst.sql`](../db/migrations/0016_codigos_rst.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from rm.paint_catalog_versions where reason like '%0016%';` → **24** (menos, se algum código já tiver sido mudado à mão).
3. Na aplicação, sincronizar e abrir **Pinturas** → **Mais opções** → **Catálogo**: "Bandas cromáticas" mostra **M20**.

### 0.16 Aplicar a migração 0017 no Supabase (fatores da folha de medições) — **aplicada** (confirmado pelo utilizador em 2026-12-19)
Só depois da 0015. Não é destrutiva e pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0017_fatores_folha.sql`](../db/migrations/0017_fatores_folha.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from rm.paint_catalog_versions where reason like '%0017%';` → **31** (menos, se algum fator já tiver sido mudado à mão).
3. Na aplicação, sincronizar.

### 0.17 Aplicar a migração 0018 no Supabase (bandas cromáticas a dobrar) — **aplicada** (confirmado pelo utilizador em 2026-12-19)
Só depois da 0015. Não é destrutiva e pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0018_bandas_a_dobrar.sql`](../db/migrations/0018_bandas_a_dobrar.sql) → **Run**. → "Success".
2. Na aplicação, sincronizar. Em **Catálogo**, "Bandas cromáticas (contam a dobrar)" mostra o fator **2,000**.

### 0.18 Aplicar a migração 0019 no Supabase (fatores por tipo de linha) — **aplicada** (confirmado pelo utilizador em 2026-12-20)
Só depois da 0015. Não é destrutiva e pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0019_fatores_por_tipo.sql`](../db/migrations/0019_fatores_por_tipo.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from rm.paint_catalog_versions where reason like '%0019%';` → **35** (menos, se algum fator já tiver sido mudado à mão).
3. Na aplicação, sincronizar.

### 0.19 Migração 0020 (passadeira por barras de 3 m) — **já não é precisa**
Desde a v0.40.0 as passadeiras medem-se por quantidade × comprimento, sem migração. Se já a aplicou, não há problema: não é preciso desfazer nada.

### 0.20 Aplicar a migração 0021 no Supabase (aviso de registo à espera de validação) — **aplicada** (confirmado pelo utilizador em 2026-12-21: a verificação deu 1)
Só depois da 0012 e da 0015. Não é destrutiva e pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0021_avisos_registos.sql`](../db/migrations/0021_avisos_registos.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from pg_trigger where tgname = 'registo_notificar';` → **1**.
3. Sem a 0021 tudo funciona como antes; só não há aviso de registo à espera.

### 0.21 Aplicar a migração 0022 no Supabase (documentos do projeto: LPU e auto de medições) — **aplicada em 2026-12-23**
Só depois da 0015. Não é destrutiva e pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0022_documentos.sql`](../db/migrations/0022_documentos.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from pg_tables where schemaname = 'rm' and tablename in ('project_docs', 'project_doc_revisions', 'project_files');` → **3**.
3. Sem a 0022 a lista de preços e o auto funcionam, mas ficam só no aparelho onde foram criados.

### 0.22 Aplicar a migração 0023 no Supabase (cargos) — **aplicada em 2026-12-23**
Só depois da 0022. Não é destrutiva e pode ser aplicada mais de uma vez.

1. **SQL Editor** → novo separador → colar [`db/migrations/0023_cargos.sql`](../db/migrations/0023_cargos.sql) → **Run**. → "Success".
2. Verificar: `select count(*) from pg_tables where schemaname = 'rm' and tablename in ('company_roles', 'company_role_log', 'personal_projects');` → **3**.
3. Definir o administrador: `select rm.set_admin('e-mail da conta');` → "Administrador definido…". Até este passo nada muda.
4. Na aplicação, com essa conta: sincronizar → menu de projetos → **Pessoas e cargos** → escolher o cargo de cada pessoa.

### 0.23 Instalar a função "criar-conta" no Supabase (adicionar pessoas) — **por instalar**
Só depois da 0023 e de definir o administrador. Faz-se uma vez. É gratuita e não pede nenhuma chave.

1. Abrir o [ficheiro da função](../supabase/functions/criar-conta/index.ts) e copiar tudo.
2. Supabase → menu da esquerda → **Edge Functions** → **Deploy a new function** → **Via Editor**.
3. Apagar todo o texto de exemplo e colar o que copiou.
4. Na caixa do nome da função, substituir o nome sugerido por `criar-conta`.
5. **Deploy function**. → A função aparece na lista com o nome `criar-conta`.
6. Deixar as outras opções como estão.
7. Se o nome ficar diferente, a aplicação continua a dizer que falta instalar: repetir com o nome certo.

---

## Parte 1 — Entrar e primeiro envio (conta A)

| # | O que fazer | O que deve acontecer |
|---|---|---|
| 1.1 | Clicar **Entrar** → e-mail e palavra-passe da conta A | O botão passa a mostrar o estado da sincronização; sem erros |
| 1.2 | Botão do projeto no cabeçalho ("Projeto local") → **Novo projeto** → nome "Teste guia" → **Criar** | Fica como projeto ativo; aparece como **Dono** |
| 1.3 | No mapa, desenhar uma **Linha** (3–4 pontos numa estrada) → terminar; no detalhe pôr largura `0,15` | A medição aparece em *Medições* com comprimento e área pintada |
| 1.4 | Desenhar uma **Área** e uns **Pontos** | Aparecem na lista; totais atualizados |
| 1.5 | Esperar ~5 s (ou abrir o painel de sincronização → sincronizar) | "Por enviar" volta a 0; sem conflitos nem recusas |
| 1.6 | No Supabase → *Table Editor* → esquema `rm` → `measurements` | As 3 medições estão lá com o projeto "Teste guia" |
| 1.7 | Criar outro projeto "Para eliminar", sincronizar; no menu de projetos → **Eliminar** → confirmar | Sai da lista; aparece em **Projetos eliminados (1)**; o projeto ativo passa para outro. No Supabase o projeto continua lá (com `deleted_at` preenchido) — nada é apagado |
| 1.8 | **Projetos eliminados** → **Repor** | Volta à lista com as medições que tinha |

## Parte 2 — Partilha de projetos e permissões (contas A e B)

| # | O que fazer | O que deve acontecer |
|---|---|---|
| 2.1 | Conta A: botão do projeto → **Partilhar** em "Teste guia" → "Adicionar colega": e-mail da conta B, **Editor — mede e altera** | B aparece na lista como Editor |
| 2.2 | Adicionar um e-mail que **não** tem conta | "Não existe nenhuma conta com o email …"; nada é criado |
| 2.3 | Noutro navegador (ou janela privada) abrir `http://localhost:5173` e **Entrar** com a conta B | Depois de sincronizar, B vê o projeto "Teste guia" e as 3 medições |
| 2.4 | Conta B: escolher "Teste guia" e criar uma **Linha** | Sincroniza; na conta A, após sincronizar, a linha de B aparece com autor B |
| 2.5 | **Conflito**: com as duas contas abertas, alterar o nome da MESMA medição em A e em B, cada uma antes de sincronizar a outra | A segunda a sincronizar vê **Conflito** no painel de sincronização, com **Manter a deste dispositivo** ou **Usar a do servidor**. Nada é sobreposto sem decisão |
| 2.6 | Conta A: em Partilhar, mudar B para **Só leitura** | Em B (após sincronizar): o projeto mostra "só leitura"; ao tentar guardar uma medição aparece "… é só de leitura para si" |
| 2.6b | Conta A: botão do projeto → **Nome** em "Teste guia" → "Teste guia 2" | Muda logo em A; em B aparece o novo nome depois de sincronizar. Em B (editor) o botão **Nome** não aparece |
| 2.7 | Conta A: **remover** B do projeto | Em B: o projeto fica marcado como sem acesso; os dados locais ficam, mas nada é enviado nem recebido |

## Parte 3 — Referências PK

| # | O que fazer | O que deve acontecer |
|---|---|---|
| 3.1 | Conta A: separador **PK** → **Registar referência PK** num marco que conheça (estrada + PK + posição) | Aparece no mapa como **observada** (nunca como oficial) |
| 3.2 | Sincronizar; abrir a referência | Estado "sincronizada" |
| 3.3 | Registar 2 referências na mesma estrada e passar o rato entre elas | Barra inferior mostra "PK … (calc.)" — calculado; fora do intervalo entre referências não aparece valor (sem extrapolação) |
| 3.5 | Separador **Camadas** → "Marcos quilométricos do OpenStreetMap" ligado; pesquisar `A22 16+300` | Marcas laranja com "(não oficial)"; o cartão diz "Interpolado entre marcos do OpenStreetMap (não oficial, aproximado)", qualidade do troço e marcos que o delimitam. Rodapé do mapa: "Marcos PK © contribuidores OpenStreetMap (ODbL)" |
| 3.5b | Numa autoestrada com marcas OSM, registar **1** referência PK num marco real que esteja além do último marco OSM (ou que corrija um) | Sem mais nada a fazer, as marcas passam a chegar até à referência; o cartão mostra "◆ … (referência registada)" como limite do troço |
| 3.6 | Desligar "Marcos quilométricos do OpenStreetMap" | As marcas da A22 desaparecem (sem outras fontes nessa estrada) |
| 3.4 | As referências "TESTE" antigas deste navegador (de testes anteriores) | Só são enviadas se carregar **Enviar referências antigas** — não as envie se não quiser |

## Parte 4 — Percurso GPS na base central

No computador o GPS é aproximado; o teste a sério é no telemóvel (Parte 6). Aqui confirma-se o envio:

| # | O que fazer | O que deve acontecer |
|---|---|---|
| 4.1 | Conta A: **Percurso GPS** → Iniciar → (andar alguns metros ou esperar umas posições) → Terminar | Cria uma medição "Percurso" |
| 4.2 | Sincronizar | Sem aviso de "ficheiro das posições" no painel |
| 4.3 | Supabase → *Storage* → `gps-percursos` | Existe a pasta do projeto com `<percurso>.json.gz` |
| 4.4 | Conta B (editor, voltar a adicioná-la se removida) → sincronizar | O percurso de A aparece; "Rever pontos" mostra as posições |
| 4.5 | Supabase → *Storage* → tentar abrir o contentor sem sessão (link público) | Não há link público: o contentor é privado |

## Parte 5 — Uso sem rede e instalação (computador)

A versão de desenvolvimento (5173) **não** funciona sem rede; isto testa-se na versão compilada:

```powershell
npm run build
```

```powershell
npm run preview
```

(abre na porta 4173)

| # | O que fazer | O que deve acontecer |
|---|---|---|
| 5.1 | Abrir `http://localhost:4173`, separador **Camadas** → secção **Uso sem rede** | "Aplicação: Pronta: abre sem rede." |
| 5.2 | Navegar no mapa na zona de trabalho (com rede) | "Guardados: N mosaicos" aumenta |
| 5.3 | Parar o servidor (Ctrl+C na janela do preview) e **recarregar** a página | A aplicação abre; a Rede Rodoviária carrega; a zona já vista aparece no mapa |
| 5.4 | Desligar o Wi-Fi | Aparece a faixa **"Sem rede — pode continuar a medir…"** |
| 5.5 | Sem rede, desenhar uma medição | Fica guardada ("por enviar") |
| 5.6 | Voltar a ligar o Wi-Fi (e o servidor) | A medição é enviada na sincronização seguinte |
| 5.7 | Chrome/Edge: ícone de instalar na barra de endereço, ou botão **Instalar aplicação** | Abre numa janela própria com o ícone RoadMeasure |

Os dados da porta 4173 são separados dos da 5173 (outra origem): pode precisar de entrar outra vez.

## Parte 6 — Telemóvel

O GPS e a instalação no telemóvel só funcionam em **HTTPS**. A aplicação está publicada em:

**https://luanreis01.github.io/roadmeasure/**

(atualiza-se sozinha alguns minutos depois de cada envio para o GitHub; quando houver versão nova aparece o aviso "Há uma versão nova da aplicação"). Abra o endereço no Chrome (Android) ou Safari (iPhone), entre com a conta de teste e:

| # | O que fazer | O que deve acontecer |
|---|---|---|
| 6.0 | Cabeçalho | Mostra o botão **Entrar** (com contorno azul); ao tocar abre o formulário de e-mail e palavra-passe, dentro do ecrã |
| 6.1 | Android/Chrome: menu ⋮ → **Instalar aplicação**; iPhone/Safari: **≡** ou **⋯** junto ao endereço (botão do Safari, não o da aplicação) → Partilhar → **Adicionar ao ecrã principal** (no iOS anterior ao 26, □↑ na barra de baixo) | Ícone no ecrã principal |
| 6.0b | Barra flutuante à direita: **Medir**, **GPS**, **PK**, **+**/**−** | Botões grandes; **Medir** abre o menu com todas as ferramentas (Linha, 2 pontos, Área, Contar, Percurso a pé/de carro), que fecha ao escolher ou ao tocar fora |
| 6.0c | Medir → **2 pontos** → tocar num ponto de uma estrada nacional (EN/IC/IP/A) → tocar noutro ponto da mesma estrada, depois de uma curva ou rotunda | Ao **2.º toque** a medição conclui sozinha; a linha **acompanha a estrada** (curvas, rotunda) e fica guardada como "Pela estrada N (EN…)" |
| 6.0d | Repetir com um ponto numa rua municipal (longe de estradas nacionais) | Guardada em **linha reta**, com o aviso do motivo ("a mais de 40 m de uma estrada da rede nacional") |
| 6.0e | Medir → Linha → colocar 4 pontos → **⌫ Apagar** | Apaga o último ponto; com um vértice selecionado (tocar nele), apaga esse vértice |
| 6.1b | Botão **GPS** (na barra à direita) → permitir a localização | O mapa aproxima até ao nível de rua e mostra o **ponto azul** da sua posição; o painel do GPS fica recolhido (▾ mostra os detalhes) |
| 6.1b2 | Painel do GPS (▾): ficar parado ~30 s ao ar livre; depois entrar num edifício | Ao ar livre: "Sinal bom/razoável", a precisão aparece como **declarada** e a linha "Estabilidade" mostra ~1 posição por segundo. Dentro do edifício: o sinal desce e aparece "Sinal não adequado para medições: …" com o motivo (precisão, oscilação, poucas posições) |
| 6.1c | Afastar/arrastar o mapa e tocar outra vez em **GPS** | Volta a centrar e aproximar na posição (o GPS **não** desliga; desliga-se no × do painel) |
| 6.2 | **A pé**: Percurso GPS ~200 m numa rua, com uma pausa a meio | Distância próxima da real (± 5 %); a pausa não conta |
| 6.3 | **De carro** (passageiro): ~2 km | Saltos de GPS rejeitados (ver "Rever pontos") |
| 6.3c | Perda e recuperação do sinal durante um percurso | **Protocolo detalhado na Parte 6B (V3 e V4).** |
| 6.3b | Bloquear o ecrã durante um percurso | **Protocolo detalhado na Parte 6B (V6).** |
| 6.4 | Modo avião → abrir a aplicação → medir e registar um PK | Funciona; fica "por enviar" |
| 6.5 | Desligar modo avião | Tudo é enviado; aparece na conta no computador |

## Parte 6B — Validação da E1/E1b (integridade do GPS) no telemóvel

Objetivo: confirmar num aparelho real o que os testes automáticos já provam com posições simuladas. São precisos cerca de 45 min, numa rua sossegada e ao ar livre.

### Preparação

1. **Aparelho:** de preferência Android com Chrome; o iPhone com Safari é recomendado como segunda ronda. Anote o **modelo, a versão do sistema e a do navegador**.
2. Abrir **https://luanreis01.github.io/roadmeasure/**. Se aparecer "Há uma versão nova da aplicação", tocar em **Atualizar**.
3. Usar um projeto de teste ("Teste E1 AAAA-MM-DD"). Os percursos de teste não se apagam fisicamente: fica tudo guardado, de propósito.
4. Ativar a localização **precisa** para o navegador (Android: Definições → Localização → Chrome → "Usar localização precisa").
5. Ter à mão um relógio ou cronómetro e, se possível, um segundo telemóvel para filmar o ecrã durante V3–V6. O vídeo é a melhor prova dos tempos.
6. Antes de cada teste, abrir o painel do GPS (botão **GPS** → ▾) e esperar até aparecer **"Sinal bom"** ou **"Sinal razoável"**. Esta espera faz parte do procedimento: com sinal fraco os resultados não são comparáveis.

Abreviaturas: o **canto do painel** é o estado no topo do painel do percurso ("A gravar", "Sem posições há X s" ou "Em pausa"). A **revisão** abre-se automaticamente ao **Terminar**.

### Testes no telemóvel

| # | Procedimento | Resultado esperado |
|---|---|---|
| **V1** Início e gravação contínua | Medir → **Percurso a pé** → caminhar **2 min** em linha reta a passo normal, sem parar, sempre com a aplicação visível → **Terminar** | Durante a gravação o canto mostra **"A gravar"** (ponto vermelho a piscar) **sem interrupções**; a distância sobe de forma contínua; "pontos usados" aumenta ~1 por 2–5 s (E3: em reta, o espaçamento mínimo é ~1× a precisão declarada). Na revisão: "posições recebidas" ≈ 1 por segundo (≈ 100–130 em 2 min); **0 períodos sem posições**; **0 lacunas**; a linha no mapa segue o caminho feito |
| **V2** Distância de referência | Escolher dois pontos fixos a ~100 m (ex.: dois postes) e medir essa distância no mapa com **Medir → 2 pontos** sobre a ortofoto. Depois, **Percurso a pé** de um ponto ao outro, em linha reta, → **Terminar** | A distância do percurso fica a **± 5 %** da distância medida na ortofoto. Anote os dois valores. *(Este é um teste de referência para a E3: um desvio maior é registado, mas não reprova a E1)* |
| **V3** Perda **longa** (> 30 s) | Iniciar **Percurso a pé**, caminhar ~30 s. **Sem parar de andar**, desligar a **Localização** do telemóvel (painel de definições rápidas) e continuar a andar **40 s**, contados no relógio. Voltar a ligar a localização e andar mais ~30 s → **Terminar** | (a) **No máximo 12 s** depois de desligar, o canto passa de "A gravar" a **"Sem posições há X s"** (âmbar), com o aviso "Não chegam posições do GPS há X s: nada está a ser acrescentado ao percurso e nenhuma posição é inventada". Se o navegador comunicar logo a falha, passa **de imediato**, e por baixo aparece um destes avisos: **"A localização do aparelho parece estar desligada… nova tentativa dentro de X s"** (a contagem desce e recomeça a cada 5 s) ou **"O serviço de localização não está disponível…"**. Ambos estão corretos. Anote o texto que viu; (b) **a distância não aumenta** enquanto "Sem posições" está visível; (c) a partir de 30 s o aviso diz que o troço "fica como lacuna (não contada)"; (d) ao religar, **sem tocar em nada**, volta **"A gravar"** em menos de ~10 s (até 5 s de espera pela tentativa seguinte, mais o tempo do GPS a voltar a dar posição); o percurso **nunca** passa a "Em pausa"; (e) na revisão: **"1 período(s) sem posições"** com o horário (≈ 40–45 s), **1 lacuna**, **0 pausas**, e a caixa "Contabilizar 1 lacuna… (X m não contados)" **desligada**. A distância total = troço antes + troço depois (o troço feito sem posições **não** entra) |
| **V4** Perda **curta** (10–30 s) | Igual a V3, mas com a localização desligada só **20 s** | (a) e (b) como em V3; o aviso diz "Se passar de 30 s, o troço … fica como lacuna"; (d) igual: volta sozinho, sem pausa. Na revisão: **"1 período(s) sem posições"** (≈ 20–27 s: a espera pela tentativa seguinte, até 5 s, mais o tempo do GPS a voltar a dar posição), **0 lacunas** e **0 pausas**: abaixo do limite, o troço entre a última posição e a seguinte **é contado em linha reta**. É o comportamento previsto, e o aviso informa-o durante a gravação. Confirmar que **não aparecem pontos** no período sem sinal (o ponto seguinte só aparece onde a posição voltou). *Atenção (ver C-2): o limite conta entre o último ponto **usado** antes da falha e o primeiro **usado** depois. Se, ao religar, as primeiras posições forem rejeitadas por precisão insuficiente durante mais de ~10 s, o total passa de 30 s e o troço fica, corretamente, como lacuna. Nesse caso anote a hora do 1.º ponto usado (tocar nele na revisão)* |
| **V5** Pausa e retoma | Iniciar **Percurso a pé**, andar ~30 s → **❚❚ Pausar** → andar **50 m** → **▶ Retomar** → andar ~30 s → **Terminar** | Em pausa: o canto mostra **"Em pausa"**, a distância **não muda** e o contador de pontos não aumenta. Na revisão: "1 pausa(s) — o percurso durante a pausa não é contado"; os 50 m feitos em pausa **não** entram na distância; **0 períodos sem posições** (uma pausa não é falta de sinal) |
| **V6** Ecrã bloqueado | Iniciar **Percurso a pé**, andar ~30 s, **bloquear o ecrã** durante **20 s** sem parar de andar, desbloquear e andar mais ~30 s → **Terminar** | Ao desbloquear: o painel mostra **"Interrupções por segundo plano: 1"** e o ecrã volta a ficar mantido ligado. Pode aparecer **"Sem posições"** durante alguns segundos até chegar a primeira posição, o que é correto. Na revisão: "1 interrupção(ões): a aplicação esteve em segundo plano…", o troço feito com o ecrã bloqueado aparece como **lacuna** (não contada) e **nunca** como linha reta somada em silêncio. *Se, pelo contrário, houver posições durante o bloqueio, anotar: é informação importante sobre o aparelho* |
| **V7** Recuperação de sessão | Iniciar **Percurso a pé**, andar ~30 s e anotar a **distância** e os **pontos usados**. **Fechar o separador** (ou a aplicação instalada) sem terminar. Esperar ~30 s e reabrir o endereço | Aparece **"Percurso por terminar"** com o nome e a hora de início → **Recuperar**: fica **"Em pausa"** com a mesma distância e os mesmos pontos anotados (ou **1 ponto a mais** e até ~1× a precisão de distância a mais: ao recuperar, a última posição recebida passa a contar, como numa pausa — E3) → **▶ Retomar** → andar ~30 s → **Terminar**. Na revisão: o tempo em que a aplicação esteve fechada conta como **pausa** (não como distância), "posições recebidas" = antes + depois (**sem duplicados**: nenhum ponto repetido no sítio onde retomou) |
| **V8** Avisos de validação (sem falsos alarmes) | Na revisão de V1, V3 e V5 | **Não** aparece "posição(ões) com velocidade, rumo ou altitude inválidos". Se aparecer, tocar num dos pontos assinalados e anotar o texto "Avisos: …": não reprova a E1, mas indica que o aparelho envia valores estranhos e tem de ser analisado |
| **V10** Paragem (E3) | Iniciar **Percurso a pé**, andar ~30 s, **ficar parado 2 min** no mesmo sítio (ao ar livre, telemóvel na mão), andar mais ~30 s → **Terminar** | Ao fim de ~15–30 s parado, o painel mostra **"Movimento: parado — a deriva do GPS parado não é acrescentada"**, e a distância praticamente não sobe (anotar quanto subiu durante os 2 min: o esperado em simulação é < 10 m com ±5 m; se subir mais de 20 m, anotar). Ao recomeçar a andar, o movimento volta a "a pé" e a distância volta a subir. Na revisão, as posições do período parado aparecem como **rejeitadas** com o motivo "parado" (não apagadas) |
| **V11** Revisão e rastreabilidade (E4) | Na revisão de V5: (1) ler o bloco **"Confiança do percurso"**; (2) tocar num ponto → **Mover…** → tocar no mapa a ~10 m; (3) **Repor posição recebida**; (4) tocar noutro ponto → **Excluir**; (5) **Exportar camadas** | (1) Mostra um nível (alta / média / baixa), com os motivos se não for "alta", e a frase "não é uma garantia". Uma pausa não baixa a confiança; lacunas, períodos sem posições, precisão fraca e edições baixam. Anotar o nível e os motivos; (2)–(4) o bloco passa a "média" (decisões manuais) e o **Histórico de edições** lista "movido", "posição recebida reposta" e "excluído", com a hora e o utilizador; depois de (3) o ponto volta exatamente ao sítio de onde saiu; (5) é descarregado um ficheiro `…_camadas.geojson`. Abrir em geojson.io (ou QGIS): as camadas `recebidas`, `filtrada`, `final` e `editados` aparecem separadas, e o ponto excluído continua em `recebidas` |
| **V12** Origem «pela estrada» (E5; no computador serve) | Medir → **2 pontos** com "pela estrada" ligado, em dois pontos de uma estrada nacional → abrir a medição; depois **Editar geometria**, mover um vértice e guardar | A medição mostra **Origem: pela estrada (eixo da RRN)** e uma linha **Cálculo** com as estradas percorridas, a distância dos pontos ao eixo e a hora. Depois de mudar a geometria, a origem passa a **desenhada no mapa** e o histórico regista a mudança. No relatório (PDF/Excel), a coluna da origem diz "Pela estrada (eixo da RRN)" |
| **V13** Fotografias (E7; no telemóvel, com o GPS ligado) | **Fotos → Tirar fotografia**, ao lado de uma estrada nacional; depois desligar o GPS e tirar outra; na segunda, **Indicar local no mapa**. Ligar a primeira a uma medição. **Exportar fotografias** | A primeira mostra a posição com **±X m** (GPS) e a estrada/PK com "(estimado)"; a segunda aparece "sem local" e, depois de tocar no mapa, "posterior" (ponto violeta). O ZIP tem os originais com o tamanho do telemóvel, `fotografias.csv` e `fotografias.geojson`. **Verificar original** → "Original intacto". Com sessão iniciada e a 0008 aplicada, **Sincronizar** → sem avisos de fotografias |
| **V14** Inventário (E9; no telemóvel, ao lado de uma estrada nacional) | **Inventário → Novo elemento** → Sinalização vertical, "Sinal de perigo" → **A minha posição (GPS)** → Guardar. Depois **Novo elemento** → Marcas rodoviárias → **Desenhar no mapa** (3 toques → Concluir) → Guardar → abrir a linha → **Editar pontos da linha** → arrastar um ponto com o dedo e tocar no ponto do meio de um troço → **Guardar**. Abrir o primeiro, mudar o estado para "Mau", ligar uma fotografia, **Arquivar** com um motivo e **Repor**. Em **Camadas → Inventário**, esconder "Marcas rodoviárias" | O sinal aparece no mapa (vermelho, contorno verde) com a estrada e o PK "(estimado)" e a posição "GPS ±X m"; a linha aparece branca. O histórico mostra Criado, Alterado (estado), Arquivado (com o motivo) e Reposto. Ao esconder a categoria, a linha desaparece do mapa. Com a 0009 aplicada, **Sincronizar** → sem recusas, e um colega membro do levantamento recebe os elementos |
| **V15** Progressiva (E10; depois da V14, com medições "Entre PK" na mesma estrada) | **Medições → Progressiva (entre PK)** → escolher a estrada → PK de/até que incluam as medições e os elementos, e um troço sem nada → **Descarregar CSV** → **Ver no mapa** | A lista está ordenada pelo PK e cada PK tem a proveniência. A barra mostra a cobertura e um aviso "Sem medições entre PK …" para o troço vazio. O CSV abre no Excel com acentos. O mapa enquadra o troço |
| **V16** Relatórios (E13) | **Medições → Relatório** → estrada e PK de/até → marcar **Inventário de elementos** (com um estado) e **Fotografias** (com **Imagens no PDF**) e **Histórico de alterações** → **Descarregar PDF**, **Descarregar Excel** e **CSV** | O PDF tem as secções Progressiva (com avisos), Inventário, Fotografias e **Folha de fotografias** (miniaturas legíveis, 2 por linha, com hora e PK estimado; **todas** as fotografias do levantamento entram, as que estão longe da estrada/PK escolhidos aparecem assinaladas "Fora da estrada/PK escolhidos"), **Histórico de alterações** (com a mudança de estado da V14 e o motivo), e as notas de qualidade GPS. O Excel tem as folhas Resumo, Medições, Por estrada, Elementos, Fotografias, Progressiva e Histórico, e abre sem avisos de reparação. O CSV abre no Excel com acentos e decimais com vírgula |
| **V17** Ajuste à rede (E11; percurso de carro numa estrada nacional) | Gravar um percurso de 2–5 km → **Rever** → **Ajustar à rede** → **Exportar camadas** | Aparece "X % ajustado à rede" com as estradas e a distância média ao eixo. A linha azul tracejada segue o eixo; nos nós e nas ruas municipais fica por ajustar, com o motivo. A distância medida **não muda**. O GeoJSON tem a camada "ajustada" com o estado de cada troço |
| **V18** Desempenho e detalhes técnicos (E14; telemóvel) | Gravar um percurso longo (> 1 h de carro) com o ecrã ligado → observar a fluidez do mapa e do painel. Depois **Camadas → Detalhes técnicos** → **Copiar para o apoio** | A gravação não fica mais lenta com o tempo (o mapa continua a responder). Ao abrir a aplicação, o mapa responde enquanto o motor PK é preparado. Os detalhes mostram o número de posições, os tempos do motor PK neste telemóvel (processo principal e segundo plano) e a precisão **declarada** do GPS. O texto copiado tem as mesmas linhas |
| **V19** Áreas sem rede (E12/D5; telemóvel, **com Wi-Fi** para descarregar) | Instalar a aplicação no ecrã principal. **Camadas → Áreas sem rede** → Estrada entre PK (uma estrada próxima, 2–4 km com PK calculável) → Pormenor 18 → ver a estimativa → **Guardar** → esperar "completa". Ativar o **modo de voo** → fechar e abrir a aplicação → ir à área com a imagem DGT ligada → fazer uma medição e uma fotografia → registar 2 min de percurso GPS (o GPS funciona em modo de voo) → desligar o modo de voo → **Sincronizar**. No fim, **Apagar** a área. *Variante:* num levantamento que já tenha medições ou fotografias, escolher **Dados de um levantamento** em vez de "Estrada entre PK" | A estimativa aparece antes de começar, com aviso se estiver em dados móveis. Em modo de voo, a imagem aparece em toda a área, até ao pormenor escolhido (fora da área só aparece o que já foi visto). A medição, a fotografia e o percurso ficam guardados e são enviados depois, sem perdas. Apagar liberta o espaço indicado e não toca nos dados de campo |
| **V20** Outros levantamentos no mapa (E8; telemóvel ou computador, depois de haver 2 levantamentos com dados) | Com o levantamento A ativo, ir a **Camadas → Outros levantamentos** → ligar **Medições, percursos e fotografias dos outros levantamentos** → tocar numa linha cinzenta tracejada. Mudar o levantamento ativo para B e repetir | As medições, percursos e fotografias do outro levantamento aparecem a cinzento tracejado; a janela diz de que levantamento são e que são só para consulta. As do levantamento ativo continuam com as cores normais e editáveis. Desligar a opção esconde-as |
| **V21** Símbolos por tipo (E9; v0.15.0) | Abrir **Camadas → Inventário → Símbolos por tipo** e comparar com os elementos já gravados (sinais, candeeiros, linhas). | Cada ponto aparece com a forma do seu tipo (ex.: triângulo para "Sinal de perigo"). O contorno tem a cor do estado. As linhas descontínuas e mistas aparecem tracejadas. O toque num símbolo abre o elemento. |
| **V22** Fotografias dos colegas (E7; v0.16.0; duas contas no mesmo levantamento) | Conta A no telemóvel: tirar 2 fotografias no levantamento partilhado → **Sincronizar**. Conta B (outro aparelho ou computador, membro do levantamento) → **Sincronizar** → **Fotos**. | A mensagem diz "2 fotografia(s) de colegas". As fotografias aparecem com a miniatura, a posição, a estrada/PK e a nota, e com o aviso "Recebida de …: aqui está só a cópia reduzida". Não aparece "Verificar original". No relatório PDF de B, as imagens aparecem. Se A mudar a nota e sincronizar, a nota nova chega a B na sincronização seguinte. |
| **V23** Validação em campo (E15; v0.17.0; 3 percursos de carro e 2 a pé) | 1) No computador, em **Medir → Linha**, desenhar sobre o **Ortofotomapa DGT 2025** (zoom máximo) o bordo direito de 1–2 km de uma estrada, e chamar-lhe "REF …". 2) No telemóvel, gravar o percurso nesse troço, junto ao bordo (pela berma, a pé, ou na via mais à direita, de carro). 3) **Rever** o percurso → **Comparar com referência (validação E15)** → escolher a medição "REF …" → **Descarregar resultados (CSV)**. Repetir com outro telemóvel, se houver. | A comparação mostra as posições comparadas, a média, a mediana, o P95, o máximo, as percentagens a ≤ 2/5/10 m e a diferença de comprimento. Enviar os CSV: servem para afinar os limiares do filtro (E3), da confiança (E4) e do ajuste à rede (E11). Valores esperados (indicativos, não garantia): mediana de 2–5 m em céu aberto; de carro, a distância inclui o desvio entre a via e o bordo desenhado. |
| **V24** Elementos nos levantamentos ligados (E9; v0.18.0; **depois da 0010**, §0.9; contas A e B) | Conta A: criar dois levantamentos, "Origem (teste)" e "Ligado (teste)". Partilhar **só** "Ligado (teste)" com a conta B, como **leitor**. Em "Origem (teste)", criar um elemento → abri-lo → **Também nos levantamentos** → marcar "Ligado (teste)" → **Sincronizar**. Conta B: **Sincronizar** → escolher "Ligado (teste)" como levantamento ativo → **Inventário** → abrir o elemento e tentar mudar o estado. Conta A: mudar a nota do elemento → **Sincronizar**; conta B: **Sincronizar** | B vê o elemento no inventário e no mapa de "Ligado (teste)". Ao abri-lo, aparece a mensagem "pertence a um levantamento de que não é membro… só para consulta" e os campos ficam bloqueados. "Origem (teste)" **não** aparece na lista de projetos de B. A nota nova chega a B. Uma conta C sem nenhuma partilha não recebe o elemento. |
| **V25** Posição no mapa e modo carro (v0.20.0; no carro, **com outra pessoa a conduzir**) | 1) Tocar em **GPS**: o mapa centra e segue a posição. 2) Bloquear o ecrã 30 s (ou mudar para outra aplicação) e voltar. 3) Tocar outra vez em **GPS**: o botão passa a **Carro**. Circular uns minutos. 4) Tocar em **Carro**: volta a **GPS**. 5) Arrastar o mapa com o dedo. 6) Num sítio sem sinal (garagem, túnel), esperar 20 s | 1) O ponto azul aparece sem precisar de novo toque. 2) Ao voltar, o ponto continua a atualizar-se sozinho (em poucos segundos). 3) O mapa roda com o sentido da marcha para cima, fica inclinado e a posição fica abaixo do centro; o ecrã não se apaga; parado num semáforo, o mapa não gira. 4) Norte para cima e sem inclinação, continua a seguir. 5) Deixa de seguir (botão branco). 6) O ponto fica **cinzento** (posição antiga) e volta a azul quando o sinal regressa. |
| **V26** Medir entre 2 pontos com o GPS (v0.21.0; ao ar livre) | **Medir → 2 pontos**. Escolher "Linha reta". Tocar em **Iniciar**. No ponto 1, tocar em **Adicionar ponto**; andar uns 50 m; tocar outra vez em **Adicionar ponto**; tocar em **Finalizar**. Depois tocar em **Iniciar nova medição** e cancelar com ✕ | Antes de Iniciar só aparece **Iniciar**. Depois de Iniciar aparecem **Adicionar ponto** e **Finalizar**, sem nenhum ponto criado; Adicionar ponto só fica ativo com posição GPS recente; Finalizar só com os 2 pontos. As coordenadas e a precisão de cada passo aparecem no painel. Ao finalizar: "✓ Guardada como Distância N: … m", e a medição aparece na lista com origem GPS (e sincroniza como as outras). |
| **V29** Atualização do mapa (v0.25.0; telemóvel) | 1) **Camadas → Atualização do mapa**: ver a data dos dados e das alterações recentes. 2) Tocar em **Verificar agora**. 3) Em modo **Mapa**, ir a uma zona com ruas novas ou renomeadas que conheça, com zoom 15. 4) Ver essa zona, ativar o modo de avião, fechar e abrir a aplicação. 5) Abrir uma medição antiga pela estrada. | 1) Alterações até ontem ou anteontem. 2) A hora da verificação muda. 3) A rua está certa; se não estiver, usar **Comunicar erro ao OpenStreetMap**. 4) A zona vista continua a aparecer. 5) O valor é o mesmo de antes |
| **V30** Aviso com a aplicação aberta (v0.26.0; contas A e B em dois aparelhos; depois da 0012, §0.11) | 1) B com a aplicação aberta. 2) A: projeto → **Partilhar** → adicionar B. 3) B: tocar em **Abrir**. 4) A: mudar a permissão de B. | 2) O aviso aparece em B em segundos, com o projeto e o nome de A, e o sino mostra 1. 3) O projeto abre e o contador desaparece. 4) Não aparece outro aviso |
| **V31** Aviso com a aplicação fechada (Android, iPhone/iPad e computador; depois de [NOTIFICACOES](NOTIFICACOES.md) §2, passo 2) | 1) B: sino → **Ativar notificações neste aparelho** → permitir → **Enviar um ensaio**. No iPhone/iPad, com a aplicação instalada e aberta pelo ícone. 2) Fechar a aplicação. 3) A partilha outro projeto com B. 4) Tocar na notificação. | 1) Chega o ensaio. 3) Chega **uma** notificação do sistema. 4) A aplicação abre já nesse projeto e o aviso fica lido |
| **V32** Sem rede e sem acesso | 1) B em modo de avião; A partilha um projeto; B volta a ter rede e abre a aplicação. 2) A retira B desse projeto; B abre a lista de avisos. | 1) O aviso está no sino. 2) O aviso diz que já não tem acesso, sem o nome do projeto |
| **V28** Rotunda e meia rotunda na ortofoto (v0.24.0; telemóvel ou tablet; **com a ortofoto da DGT a carregar**; depois da 0011, §0.10) | Escolher uma rotunda **com dimensão conhecida** (projeto, medição com fita/roda ou outra fonte independente). 1) **Medir → Rotunda**: o mapa passa para Satélite, Ortofotomapa DGT 2025. Aproximar até ao zoom 18–19. Tocar 6 a 8 pontos no **mesmo contorno** (por exemplo, o lancil exterior), à volta toda. O círculo segue os pontos. **Concluir**. Anotar o perímetro e o ± indicado. 2) Comparar com o valor conhecido (perímetro = π × diâmetro). 3) **Medir → Meia rotunda**: marcar por ordem o início, 2 ou 3 pontos intermédios e o fim de um arco (por exemplo, a ilha de uma meia rotunda). Comparar com o valor conhecido. 4) Em **Medições**, abrir a medição e confirmar a imagem (DGT 2021, 0,25 m), o zoom e a incerteza. 5) Mudar a imagem para Satélite DGT 2023 durante a medição: o **Concluir** fica desativado (só consulta). | Diferença para o valor conhecido dentro do ± indicado (normalmente 1 a 2 m num perímetro de 100 m) |
| **V27** Partilhar e instalar (v0.23.0: também ☰ → **⤓ Instalar a aplicação**, que no Android abre a instalação e noutros aparelhos mostra os passos; dois telemóveis, ou o telemóvel e o computador) | No computador ou no telemóvel A: ☰ → **Partilhar a aplicação**. Com a câmara do telemóvel B, ler o QR. No B (Android/Chrome): tocar em **Instalar** na faixa. Fechar o navegador e abrir pelo ícone. Imprimir `docs/acesso/qr-roadmeasure.svg` e ler com a câmara | O QR abre o RoadMeasure no B. A faixa "Instale o RoadMeasure" aparece; depois de instalar, o ícone abre a aplicação em ecrã inteiro (sem barra do navegador) e a faixa não volta. "Agora não" esconde-a. No iPhone, a faixa explica Partilhar → Adicionar ao ecrã principal. O QR impresso abre o site publicado. |
| **V33** Estrada e PK por GPS (v0.27.0; no carro, **com outra pessoa a conduzir**; autoestrada com marcos) | Tocar em **GPS** e circular uns quilómetros. Comparar com os marcos da estrada. Passar por um nó e por uma estrada paralela. | Aparecem a estrada e o PK. Anotar a diferença em 5 marcos. Em caso de dúvida, a aplicação pergunta em que estrada está. Num ramo, não mostra o PK da autoestrada. |
| **V34** Confirmar PK no local (v0.27.0; **parado em segurança**, junto a um marco) | 1) **PK** → escrever o PK do marco → ler o efeito → **Confirmar PK**. 2) Repetir com um valor errado de propósito (por exemplo, + 5 km). 3) **PK → Calibrações de PK** → abrir → **Reverter**. | 1) Mostra a diferença e o troço corrigido; o PK passa a "Confirmado no terreno". 2) Fica guardado, sem efeito, a aguardar validação. 3) Os PK voltam ao que eram e os dois registos continuam na lista. |
| **V35** Importar um ficheiro real de uma concessionária (v0.27.0; computador ou tablet) | **Camadas → Importar eixos e PK** → escolher o ficheiro → **Ver no mapa** → voltar → preencher a origem → **Importar**. | Os eixos caem em cima da estrada na imagem. Os PK batem certo com o projeto em 3 pontos conhecidos. |
| **V36** Sem rede e entre aparelhos (v0.27.0; contas A e B; depois da 0013, §0.12) | 1) A em modo de avião: confirmar um PK. 2) A com rede: **Sincronizar**. 3) B: **Sincronizar**. | B vê o mesmo PK recalibrado e o registo em **Calibrações de PK**, sem repetidos. |
| **V37** Partilhar um conjunto de PK (v0.28.0; contas A e B; depois da 0014, §0.13) | Usar um ficheiro **sem dados reservados**. 1) A: **Camadas** → abrir o conjunto → **Partilhar com um projeto** → escolher um projeto onde B está. 2) B: **Sincronizar**. 3) A: **Deixar de partilhar**. 4) B: **Sincronizar**. | 2) B vê os eixos e os PK, com o nome de quem partilhou. 4) O conjunto desaparece em B, com aviso. Em A continua tudo igual. |
| **V38** Folha e diário sem rede (v0.32.0) | 1) **Pinturas** → **Mais opções** → **Folhas e validação** → **Nova folha**: 2 linhas Spray e 1 Manual. 2) Modo de avião; **Pinturas** → **Registo Diário** → **Novo registo diário** → confirmar que a folha está associada, preencher os trabalhadores, juntar uma fotografia. 3) Ligar a rede. | Áreas = fator × quantidade. O total do diário inclui a folha uma só vez. Passa de "por enviar" a "sincronizado" e ganha número. |
| **V39** Validação com duas contas (depois da 0015, §0.14) | 1) Dono: **Pinturas** → **Mais opções** → **Empreitada** → dar funções. 2) Uma conta submete. 3) A outra devolve com motivo. 4) Corrigir, submeter e aprovar em todos os passos. | Só quem tem a função vê os botões. O motivo aparece a quem corrige. Depois de aprovado, não se altera sem abrir revisão. |
| **V40** Imagem no catálogo (depois da 0015) | Gestor: **Pinturas** → **Mais opções** → **Catálogo** → elemento que não seja linha (ex.: seta) → carregar um desenho → **Gravar**. Fazer uma medição nova. | A imagem aparece na escolha, na folha, no PDF e no Excel. As medições antigas ficam como estavam. |
| **V41** PDF e Excel da produção | Num diário com folha e fotografia: **Exportar PDF** e **Exportar Excel**. No Excel, mudar uma quantidade. | O PDF tem todas as secções. No Excel, a área e os totais recalculam. |
| **V42** Medir e adicionar a Pinturas | 1) **Medir** → **Linha** → **Eixo** → LBC → 0,10 m → **Marcar no mapa**; marcar cerca de 100 m; **Concluir** (entra sozinha na folha). 2) **Medir** → **Escrever sem usar o mapa** → **Símbolos** → deficiência → quantidade 3 → **Continuar** → **Adicionar às medições**. 3) **Pinturas** → **Medições**. | 1) Área = metros × 0,100. 2) 1,152 m². 3) As duas aparecem, uma em Spray e outra em Manual, com o total certo. **Ver no mapa** abre a linha. |
| **V43** Percurso com marcação (no terreno, **sem mexer no telemóvel a conduzir**) | **Medir** → **Percurso a pé** ou **de carro** → **Eixo** ou **Guias** → tipo e espessura → **Iniciar percurso**. Terminar e rever o percurso. | Depois da revisão aparece a confirmação com os metros e a área. |
| **V44** Registo diário completo | **Pinturas** → **Registo Diário** → **Novo registo diário**. Preencher trabalhadores, viatura, material e fotografia. **Exportar PDF** e **Excel**. | As medições do dia já estão em "Produção do dia", uma só vez. Os ficheiros chamam-se "Registo Diário de Produção". |
| **V45** Pinturas em dois aparelhos | A mede sem rede, liga a rede e sincroniza. B sincroniza e abre **Pinturas** → **Medições**. | B vê a mesma medição, sem repetidos, e **Ver no mapa** funciona. |
| **V46** Eixo e guias (v0.35.0) | 1) **Medir** → **Escrever sem usar o mapa** → **Guias** → 0,10 m → escrever 500 em "Comprimento já medido" → **Continuar** → **Adicionar às medições**. 2) Repetir com **LBC** 0,10 m. 3) **Pinturas** → **Medições** → **Exportar PDF**. | 1) 2 × 500 ml × 0,100 = 100 m². 2) 50 m². 3) O PDF indica "Guias: 2 × 500 ml" e "Eixo". |
| **V47** Eixo e guias em Linha e 2 pontos (v0.36.0) | 1) **Medir** → **Linha** → **Guias** → marcar a linha → **Concluir**. 2) Repetir com **Eixo** e com **Só medir**. 3) **Medir** → **2 pontos** → **Eixo + guias** → **Iniciar** → 2 pontos → **Finalizar**. | 1) Duas linhas no mapa e o dobro do comprimento. 2) Linha tracejada; linha simples; sem dobrar. 3) Três linhas e o triplo do comprimento. |
| **V48** Mudar o tipo do eixo no carro (v0.37.0) | 1) **Medir** → **Eixo + guias em percurso** → escolher guias e eixo contínuo → **Iniciar de carro**. 2) Parar o carro em segurança onde começa a tracejada → **Mudar o tipo do eixo** → escolher → **Mudar a partir daqui** → seguir. 3) **Terminar** → **Concluir revisão**. 4) **Adicionar às medições**. | 2) A distância continua, sem perder metros. 3) Guias com o comprimento total × 2 e cada tipo de eixo com os seus metros; os metros de eixo somam o percurso. 4) Uma medição de guias e uma por tipo de eixo em Pinturas. |
| **V49** Folha da empresa (v0.38.0) | Depois da 0017 (0.16). 1) **Pinturas** → **Medições** → **Folha da empresa (Excel)**. 2) Abrir no Excel e comparar com a aplicação. 3) Medir 90 m² de raias, área envolvente 0,30, e exportar de novo. | 1) Descarrega um ficheiro .xlsx. 2) Mesmo desenho da folha da empresa e os mesmos totais Spray, Manual e Geral. 3) 20 m² de área pintada. |
| **V50** Entrada automática na folha (v0.39.0; no telemóvel) | 1) **Medir** → **Linha** → **Eixo + guias**, escolher os dois tipos, marcar 2 pontos, **Concluir**. 2) **Medir** → **2 pontos** → **Guias**. 3) **Medir** → **Área**, escolher a marcação, contornar, **Concluir**. 4) **Pinturas** → **Medições**. | 1) a 3) Aparece "Já está na folha de medições", com a área. 4) Estão lá todas, com as guias × 2, sem ter adicionado nada à mão. |
| **V51** Linha pela estrada (v0.39.1; no telemóvel) | 1) **Medir** → **Linha** → o que vai medir → **Ajustar à estrada** → **Marcar no mapa**. 2) Tocar em 3 pontos de uma estrada nacional com curvas. 3) **Concluir**. 4) Repetir com um ponto numa rua municipal. | 2) O traçado segue as curvas. 3) O comprimento é o do traçado. 4) Esse troço fica reto e há aviso. |
| **V52** Fatores por tipo (v0.39.2) | Depois da 0019 (0.18). 1) **Medir** → **Linhas longitudinais** → **LBM** → 0,12 m → 5/2 → **Eixo** → escrever 100 → **Continuar**. 2) **Medir** → **Inscrições** → Outras inscrições, por letra → 8. | 1) Fator 0,205714 e 20,571 m². 2) 2,64 m². |
| **V53** Passadeiras e barras de paragem (v0.40.0; no telemóvel) | 1) **Medir** → **Passadeiras e barras** → **Passadeiras** → quantidade 6, comprimento 4 → **Continuar** → **Adicionar às medições**. 2) Repetir com **Barras de paragem**: 1 e 3,5. 3) **Pinturas** → **Medições**. 4) Abrir a passadeira e mudar a quantidade para 8. | 1) 6 × 4,00 m × 0,50 m = 12,00 m². 2) 1,75 m². 3) Estão em grupos separados, cada um com o seu total. 4) Passa a 16,00 m². |
| **V54** Fotografia sem linhas por cima (v0.40.1; no telemóvel) | 1) Abrir o painel, **Camadas**: ver a secção Imagem. 2) Em **Híbrido**, aproximar numa rotunda ou estrada até ver a pintura. 3) Afastar. 4) Escolher **Mapa**. | 1) Só aparece o Ortofotomapa DGT 2025. 2) Vê-se a estrada sem faixas por cima, com os nomes. 3) As linhas coloridas voltam. 4) O mapa desenhado está como antes. |
| **V55** Fundo do ecrã no iPhone (v0.40.2; aplicação instalada) | 1) Abrir a aplicação pelo ícone e tocar em **Atualizar** se aparecer. 2) Olhar para o fundo do ecrã, por baixo da barra com ZOOM. 3) Abrir **Pinturas**. | 1) A versão no fim do painel é v0.40.2. 2) A faixa escura por baixo do ZOOM fica mais baixa do que antes (cerca de dois terços). 3) O fundo do ecrã de Pinturas também fica mais baixo; os botões continuam fáceis de tocar. |
| **V56** Guias, LBC e LBT separadas (v0.41.0; telemóvel ou tablet) | 1) **Medir → Escrever sem usar o mapa**: ver o "Tipo de linha". 2) Tocar em **Guias**. 3) Tocar em **LBC** e depois em **LBT** com 0,10 m. 4) **Medir → Linha → Guias**. 5) **Eixo**. | 1) Aparecem Guias, LBC e LBT, por esta ordem; o resto está em "Outras linhas". 2) Espessuras 0,10 a 0,25 m; ao escolher uma, a posição é "Guias (× 2)". 3) LBC tem 0,10 a 0,30 m e LBT mostra os traço/espaço; a posição é "Eixo". 4) "Tipo das guias" só tem Guias e Guia dentada. 5) "Tipo do eixo" tem LBC, LBT e as outras, sem guias. |
| **V57** Linha à mão e caixa curta (v0.42.0; telemóvel ou tablet) | 1) Ligar o GPS no botão **GPS**. 2) **Medir → Linha**. 3) Tocar em **Eixo** (ou **Guias**), escolher o tipo e a espessura e tocar em **Marcar no mapa**. 4) Tocar em 2 ou 3 pontos no mapa e em **Concluir**. 5) **Medir → 2 pontos** → o que vai medir → **Iniciar**; no início, **Adicionar ponto**; andar uns metros e tocar em **Ponto final**. | 1) O mapa vai para a sua posição. 2) e 3) A Linha está em "À mão" e o mapa deixa de andar atrás da posição; não há botão "+ GPS". A outra opção chama-se "Ajustar à estrada". A caixa é curta: o comprimento, uma linha com o tipo ("Mudar") e uma fila de botões. 4) Os pontos ficam onde tocou; a medição vai para a folha como antes. 5) Depois de Iniciar só aparecem "Adicionar ponto" e "Ponto final" (com o GPS ± m por cima). "Ponto final" guarda a medição com a posição desse momento. |
| **V58** O dono valida (v0.43.0; com a sua conta) | 1) **Entrar** com a sua conta e esperar pela sincronização. 2) **Pinturas**, escolher a empreitada e abrir **Registo Diário**. 3) Tocar em "registo(s) à espera da sua validação" e abrir o registo. 4) Tocar em **Validar** e confirmar. 5) Repetir até **Aprovar**. | 1) Fica "Sincronizado". 3) O registo enviado está na lista. 4) O registo passa a "Em validação" e o histórico mostra a validação com a sua função. 5) Fica "Aprovado". Em **Mais opções → Empreitada** aparecem todas as funções marcadas para si. |
| **V59** Aviso de registo à espera (v0.44.0; depois da migração 0021) | 1) No telemóvel, com a sua conta: **sino → Ativar notificações neste aparelho** (se ainda não estiver) → **Enviar um ensaio**. 2) Criar um registo diário com uma medição e tocar em **Submeter**. 3) Fechar a aplicação e esperar um minuto. 4) Tocar na notificação (ou, com a aplicação aberta, no aviso por cima do mapa → **Abrir**). | 1) Chega "As notificações estão a funcionar neste aparelho." Se aparecer "Falta configurar o envio na base central", os avisos só aparecem com a aplicação aberta (ver [NOTIFICACOES](NOTIFICACOES.md) §2, passo 2). 2) No sino aparece "Registo diário DP-… está à espera da sua validação · nome da empreitada". 3) Chega a notificação do sistema "Registo à espera da sua validação". 4) Abre o registo em Pinturas, com o botão **Validar**; o aviso fica lido. |
| **V60** Medições avulsas e troca de projeto (v0.45.0) | 1) Escolher **Projeto local** → **Medições** → tocar uma vez em **Apagar todas (N)** (desde a v0.47.0, no fim da lista). 2) Tocar em **Desfazer**. 3) Num projeto, começar uma Área com 2 pontos e abrir o menu dos projetos. 4) Cancelar a Área; escolher outro projeto; voltar. 5) Em **Pinturas**, escolher outra empreitada no seletor do topo e fechar. | 1) Sem pergunta, as avulsas saem da lista e do mapa; aparece "N medições apagadas… Desfazer" e ficam em "Apagadas". As medições dos projetos não mudam. 2) Voltam todas. 3) Aviso "Há uma medição por acabar neste projeto…" e os outros projetos ficam bloqueados. 4) Em cada projeto, a lista e o mapa mostram só as medições e os desenhos desse projeto. 5) O mapa passa para essa empreitada (nome no topo). |
| **V61** Correções da análise geral (v0.46.0) | 1) Medir uma **Área** com uma marcação e tocar **duas vezes seguidas** em **Concluir**. 2) Em **Medições**, abrir essa área, pôr **Multiplicador 2** e **Guardar alterações**. 3) Responder **Atualizar a folha**. 4) **Apagar** a área e responder **Retirar da folha**. 5) Em **Apagadas**, tocar em **Repor**. 6) **Medições → Cópia de segurança → Descarregar cópia**. 7) Gravar um **percurso a pé** de 2 minutos e tocar em **Terminar**. 8) Se usar duas contas no mesmo telemóvel: sair, entrar com a outra e voltar à primeira | 1) Uma só medição e uma só linha na folha. 2) Aparece a pergunta com o valor antigo e o novo. 3) A folha fica com o valor novo. 4) Sai do mapa e da folha. 5) Volta ao mapa e à folha. 6) Fica um ficheiro `roadmeasure-copia-….zip`. 7) Uma só medição, com a distância certa. 8) A página recarrega e cada conta vê só os seus dados; nada se perdeu |
| **V62** Apagar todas e botões do topo (v0.47.0) | 1) No topo, escolher **Projeto local**. 2) Medir uma **Linha** e uma **Área** com marcação. 3) Abrir **Medições**, descer até ao fim da lista e tocar em **Apagar todas**. 4) Tocar em **Desfazer**. 5) Abrir **Pinturas → Medições**, descer e tocar em **Apagar todas**. 6) Escolher um projeto e abrir **Medições**. 7) Tocar nos botões do topo com o polegar | 3) Sem perguntas: a lista fica vazia e as linhas e áreas saem do mapa e da folha. 4) Volta tudo. 5) As medições de pintura e os seus desenhos no mapa saem (uma medida que não tinha marcação fica no mapa). 6) As medições dos projetos estão todas lá e não há "Apagar todas". 7) Acerta-se à primeira |
| **V63** Desenho da marcação no mapa (v0.48.0) | 1) **Medir → Área → Yellow Box → Contornar no mapa**. 2) Marcar 3 ou 4 pontos numa zona aproximada. 3) **Concluir**. 4) Afastar e aproximar o mapa. 5) Repetir com **Raias oblíquas 0,50 m**. 6) Tocar em **Retirar da folha** | 2) A partir do 3.º ponto, a área aparece quadriculada a amarelo. 3) O desenho fica. 4) Ao longe vê-se só a cor; ao perto, o quadriculado. 5) Aparecem as raias brancas. 6) O desenho sai e fica a área simples |
| **V64** Menu Medir simplificado (v0.49.0; telemóvel ou tablet) | 1) Tocar em **Medir**. 2) **Linha** → **Eixo + guias** → escolher as guias e o eixo → **Marcar no mapa** → 2 pontos → **Concluir**. 3) **Medir → 2 pontos → Eixo → Iniciar**. 4) **Medir → Área → Yellow Box → Contornar no mapa**. 5) **Medir → Contar** → uma seta → marcar 2 no mapa → **Concluir**. 6) **Medir → Passadeiras e barras**: 6 de 4 m. | 1) O menu cabe todo no ecrã: "Eixo + guias em percurso" em cima e, por baixo, as formas de medir. 2) O tipo e a espessura pedem-se depois de escolher a forma; a medida entra na folha com as guias × 2. 3) O último tipo usado já vem escolhido. 4) O mapa abre logo para marcar. 5) 2 × o fator da seta. 6) 12,00 m². Em todos os ecrãs, **‹** volta ao menu. |
| **V65** LPU e auto de medições (v0.50.0; telemóvel ou tablet; de preferência depois da migração 0022) | 1) **Pinturas → Documentos** com "Projeto local" escolhido em cima. 2) Criar um projeto e escolher o ficheiro da LPU. 3) Conferir os artigos e tocar em **Está certo, continuar**. 4) Conferir as marcações de cada artigo e tocar em **Guardar e criar o auto de medições**. 5) No mapa, **Medir** uma linha de um tipo que esteja na lista. 6) **Pinturas → Auto de medições**. 7) **Exportar em Excel**. 8) Com outra conta, membro do projeto mas sem função de gestão, abrir **Documentos**. | 1) Pede para criar primeiro um projeto. 2) Lê o ficheiro e mostra os artigos. 3) Números, unidades e preços iguais aos do ficheiro. 4) Abre o auto. 5) O cartão diz em que artigo entrou. 6) A quantidade e o valor estão no artigo certo. 7) O total do Excel é igual ao do ecrã. 8) Não vê preços, só a explicação. |
| **V66** Cargos e memória de cálculo (v0.51.0; depois da 0023, §0.22; a sua conta e a de um colega, em dois aparelhos) | 1) Com a sua conta, sincronizar e abrir o menu de projetos. 2) **Pessoas e cargos** → pôr o colega como **Utilizador**. 3) **Partilhar** um projeto com LPU → escolher o colega. 4) No aparelho dele, sincronizar e abrir o projeto. 5) Ele abre **Pinturas → Auto de medições** e **Memória de cálculo**. 6) Ele corrige uma medição na memória de cálculo. 7) Na sua conta, sincronizar e abrir a memória de cálculo. 8) Passar o colega a **Coordenador**; ele sincroniza e abre o auto. | 1) Aparece "Administrador" e todos os projetos. 2) "Passou a utilizador". 3) O colega fica na lista. 4) Vê as medições no mapa; não tem "Novo projeto" nem "Partilhar". 5) Vê artigos, quantidades e contas, sem euros. 6) O total muda logo. 7) A correção está lá. 8) Passa a ver os preços. |
| **V67** Adicionar uma pessoa (v0.52.0; depois da função, §0.23; a sua conta e o aparelho da pessoa nova) | 1) Menu de projetos → **Pessoas e cargos** → **Adicionar pessoa**. 2) Nome, e-mail, cargo **Utilizador** e um projeto → **Criar conta**. 3) **Enviar** ou **Copiar**, e **Concluir**. 4) No outro aparelho: **Entrar** com o e-mail e a palavra-passe provisória. 5) Escolher a palavra-passe definitiva → **Guardar**. 6) **Sair** e entrar com a nova. | 2) Aparece a palavra-passe provisória e "Já tem acesso ao projeto". 3) A pessoa fica na lista. 4) Vê o projeto; o painel pede-lhe uma palavra-passe nova. 5) "Palavra-passe mudada". 6) Entra; a provisória já não serve. |

**Resultado (2026-12-17):** V21–V24 validados pelo utilizador. Na V23 os ficheiros CSV não foram enviados: os limiares de E3, E4 e E11 ficam os afinados em simulação.

**Resultado (2026-12-16):** V10–V20 validados pelo utilizador no telemóvel. A V16 foi validada depois da correção das fotografias (v0.14.4).

#### Preparação da V18 e da V19 (telemóvel; ≈ 10 min antes de sair)

1. No telemóvel, com Wi-Fi, abrir **https://luanreis01.github.io/roadmeasure/**. Se aparecer "Há uma versão nova", tocar em **Atualizar**. O cabeçalho tem de mostrar **"v0.19.0 · inventário e relatórios"**.
2. Instalar no ecrã principal: Android/Chrome → menu ⋮ → "Instalar aplicação"; iPhone/Safari → Partilhar → "Adicionar ao ecrã principal". Abrir a partir do ícone.
3. **Camadas → Uso sem rede:** confirmar "Pronta: abre sem rede" e tocar em **Pedir proteção**, se aparecer.
4. **Camadas → Detalhes técnicos → Copiar para o apoio:** colar o texto numa nota. Fica como registo do aparelho **antes** do teste (núcleos, memória, tempos do motor PK neste telemóvel).
5. **Bateria acima de 50 %** e ecrã sem bloqueio automático durante a V18 (Definições → Ecrã → Tempo limite).
6. Para a V19, escolher em casa (com Wi-Fi) uma estrada próxima com PK calculável: **Pesquisar** "EN… 10+000" deve mostrar o ponto. Se não houver PK, usar "Zona visível no mapa".
7. **No fim de cada teste**, copiar de novo os Detalhes técnicos e enviar os dois textos, com o resultado (sim/não) de cada coluna "Resultado esperado".

| Registo | V18 | V19 |
|---|---|---|
| Data, telemóvel e navegador | | |
| Versão no cabeçalho (v0.19.0) | sim / não | sim / não |
| Duração / posições do percurso (V18) · mosaicos e MB da área (V19) | | |
| O mapa continuou a responder (V18) · imagem sem rede em toda a área (V19) | sim / não | sim / não |
| Motor PK: tempo no processo principal e em segundo plano | | |
| Dados enviados depois, sem perdas (V19) | — | sim / não |
| Observações | | |
| **V9** De carro (passageiro, opcional) | Percurso **de carro** de ~2 km, com uma passagem por túnel ou parque subterrâneo, se houver | Como V3: "Sem posições" ao fim de ~10 s sem posições; acima de 15 s entre pontos usados o troço fica como lacuna; **nenhum ponto usado** no túnel. Dentro do túnel podem chegar posições aproximadas (rede móvel ou Wi-Fi): ficam gravadas como **rejeitadas** e, enquanto chegarem, o canto mantém "A gravar" (ver C-5) |

**Durante V3/V4, anote o aviso que aparece no painel do percurso e no do GPS** (C-1, corrigido): "A localização do aparelho parece estar desligada… volta a ligar-se sozinha (nova tentativa dentro de X s)", "O serviço de localização não está disponível…" ou "A permissão de localização foi negada…". Nos dois primeiros casos a aplicação volta a ligar-se **sozinha** depois de religar a localização (tentativas a cada 5 s no 1.º minuto), **sem** pôr o percurso em pausa e **sem** pedir autorização. **Se não voltar** (o canto continua em "Sem posições" mais de 30 s depois de religar): anotar como **falha a reportar**, tocar em **Tentar agora / Tentar de novo** (no painel) e anotar se resultou. Também é **falha a reportar** se o telemóvel mostrar um **pedido** (de permissão ou "Ativar a localização?") a cada tentativa automática.

**Como distinguir recuperação automática de intervenção do utilizador (V3/V4):** durante o teste **não toque** no ecrã entre desligar e religar a localização, nem depois, até voltar "A gravar" ou passarem 30 s. Assim:

| O que observou | Classificação a registar |
|---|---|
| Voltou "A gravar" sem tocar em nada | **Automática** |
| Teve de tocar em **Tentar agora / Tentar de novo** ou no botão **GPS** e só então voltou | **Manual (botão)**: falha a reportar no caso "localização desligada"; normal no caso "permissão negada" |
| Teve de tocar em **×** e **▶ Retomar** | **Manual (pausa)**: falha a reportar. Na revisão aparece "1 pausa" (é a prova) |
| Não voltou mesmo com os botões | **Não recuperou**: falha a reportar |
| Apareceu um pedido do navegador ou do sistema durante as tentativas automáticas | Registar "**pedido repetido**" (falha a reportar), com captura |

O vídeo do ecrã (preparação, ponto 5) é a prova: mostra se houve toques e a contagem "nova tentativa dentro de X s". Na revisão, **0 pausas** confirma que não se usou × → Retomar.

**Teste opcional de permissão negada (V3-P, ~3 min, depois dos outros):** com um percurso a gravar, retirar a permissão de localização **ao site** (Chrome: ícone à esquerda do endereço → Permissões → Localização → Bloquear). Esperado: aviso "A permissão de localização foi negada… não volta a pedi-la sozinha", **nenhuma** tentativa nem pedido durante 2 min, o percurso continua sem pontos novos e sem pausa. Ao voltar a **Permitir** nas mesmas definições, o GPS retoma sozinho (sem pedido). Repor a permissão no fim.

**Dentro de edifícios** o telemóvel pode continuar a dar posições por Wi-Fi, com má precisão. Nesse caso o canto mantém **"A gravar"** e as posições aparecem como **rejeitadas** ("precisão insuficiente"), sem "Sem posições". É o comportamento correto, porque há posições a chegar. Por isso, para V3/V4 use **desligar a localização**, e não "entrar numa cave".

### O que é testado automaticamente (não precisa de telemóvel)

Correr `npm test` → **475 aprovados, 0 falhados**. Cobre, com posições simuladas (a gestão da localização desligada, da permissão negada e da recuperação está em `apps/web/test/gps-recovery.test.ts`):

| Requisito | Teste automático | Precisa de telemóvel? |
|---|---|---|
| Posições inválidas (NaN, fora de gama, 0,0), precisão inválida, hora inválida | `packages/geo/test/track.test.ts` — "integridade das posições GPS (E1)" | Não |
| Posições antigas/atrasadas, relógio desacertado | idem | Não (o atraso real depende do aparelho: observado em V6/V7) |
| **Velocidade, rumo e altitude inválidos** ou velocidade incoerente: posição mantida, valor original intacto, aviso guardado; decisões iguais com dados válidos | "E1b: velocidade, rumo e altitude…" + `apps/web/test/measure-v2.test.ts` "valores inválidos…" | **Não**: um telemóvel real quase nunca os produz e não há forma fiável de os provocar. No aparelho só se confirma que não há falsos avisos (V8) |
| Estado "Sem posições" (10 s, GPS em erro, posições anteriores à retoma) | `recordingState` | A lógica não; a **apresentação e o tempo real** sim (V3, V4) |
| Nenhuma posição inventada; troço sem posições como lacuna; distância não somada | "perda e regresso do sinal…" (Dexie) | Lógica não; comportamento do GPS real sim (V3, V4, V6, V9) |
| Períodos sem posições registados | `noFixPeriods` | Não (apresentação: V3, V4) |
| Pausa, retoma, recuperação, sem duplicados, numeração contínua, avisos preservados | "reentrega exata…", "em pausa nada é gravado…", "recupera um percurso interrompido…" | Lógica não; **fecho real do navegador** sim (V7) |
| Regresso do segundo plano abre lacuna | "regresso do segundo plano…" | **Sim**: só o aparelho mostra o que o navegador faz com o ecrã bloqueado (V6) |
| Wake Lock volta a ser pedido ao regressar | — (depende da API do navegador) | **Sim** (V6) |

### Critérios objetivos para dar a E1/E1b como validada

A E1/E1b fica **validada** quando, num Android com Chrome (aparelho anotado), **todos** os seguintes se verificam:

1. `npm test`: **475/475** (ou mais) aprovados, 0 falhados.
2. **V1:** 0 interrupções do estado "A gravar", 0 períodos sem posições e 0 lacunas numa gravação contínua de 2 min.
3. **V3:** "Sem posições" aparece **≤ 12 s** depois de desligar a localização, em **3 de 3** repetições; a distância mostrada **não aumenta** enquanto está visível; regressa a "A gravar" **≤ 10 s** depois de religar (ver C-6); a revisão mostra 1 período sem posições, 1 lacuna não contada e **0 pausas**; nenhum pedido de autorização apareceu durante as tentativas automáticas (C-1).
4. **V4:** 1 período sem posições, nenhum ponto no período sem sinal, e o troço **contado em linha reta (0 lacunas)** quando o intervalo entre o último ponto usado antes e o primeiro usado depois é **≤ 30 s**. Se for maior (C-2), o resultado correto é 1 lacuna.
5. **V5:** a distância não muda durante a pausa; os 50 m em pausa não entram; 0 períodos sem posições.
6. **V6:** o troço com o ecrã bloqueado aparece como lacuna ou interrupção, **nunca** somado em silêncio; o ecrã volta a ficar mantido ligado.
7. **V7:** "Percurso por terminar" oferecido; distância e pontos iguais aos anotados; tempo fechado conta como pausa; sem pontos duplicados.
8. **V8:** 0 avisos de validação em gravações normais (ou avisos explicados e registados).

**V2** (± 5 %) e **V9** são **registados mas não reprovam** a E1: a exatidão da distância é objeto da E3 (filtro adaptativo). O iPhone é registado à parte. Se falhar só no iPhone, a E1 fica "validada em Android, limitada em iOS", com a limitação documentada.

### Conformidade do protocolo com o código (verificada em 2026-12-15, commit `d9af81c`)

Regras implementadas em que os resultados esperados se baseiam (`packages/geo/src/track.ts`, `apps/web/src/features/track/*`):

- **Estado "Sem posições":** passa a "Sem posições" quando a última posição **recebida** (mesmo rejeitada) tem mais de **10 s**, contados desde o início ou a retoma, ou logo que o serviço de localização dá erro (`unavailable`, `service-off`, `blocked` ou `denied`).
- **Estados do GPS (C-1):** `denied` = permissão do site negada (nunca volta a tentar sozinho); `service-off` = erro de permissão com a permissão do site concedida, ou seja, a localização do aparelho está desligada (volta a tentar sozinho, sem pedidos); `blocked` = causa indeterminada (só tenta por ação do utilizador); `unavailable` = erro do fornecedor (a vigilância continua; se não chegar nada em 30 s é recriada); `timeout` = sem sinal temporário (a vigilância continua). Volta a "A gravar" quando chega **qualquer** posição, mesmo que seja rejeitada.
- **Lacuna:** o troço entre dois pontos **usados** é lacuna (não contada) quando o intervalo entre eles passa de **30 s a pé / 15 s de carro** (`gapTime`), ou quando o ponto seguinte é o primeiro depois de a aplicação voltar do segundo plano. Abaixo disso é contado em linha reta. Desde a v0.37.0, estar parado com posições a chegar não conta como perda de sinal.
- **Período sem posições:** intervalo de mais de 10 s entre duas posições **recebidas** da mesma parte. Só é registado na revisão; não muda a distância.
- **Pausa:** cada retoma abre uma parte nova. O troço entre partes nunca é contado e não é período sem posições.
- **Duplicados:** uma reentrega exata da última posição recebida não é gravada.

| Teste | Corresponde ao código? | Notas |
|---|---|---|
| V1 | ✅ | O critério "0 lacunas" pode falhar por um **salto de GPS confirmado** (3 posições coerentes longe da anterior também abrem uma lacuna). Isto é comportamento do filtro (E3), não da E1: se acontecer, anote a hora do ponto onde começa a lacuna. |
| V2 | ✅ (registo) | A exatidão da distância é da E3. |
| **V3 (40 s)** | ✅ **Ramo A** (o navegador continua a tentar): "Sem posições" até 10 s depois (ou de imediato, com "O serviço de localização não está disponível"); no regresso, o intervalo entre pontos usados é ≈ 40 s > 30 s → **lacuna não contada**; 1 período sem posições. | ✅ **C-1 corrigido (2026-12-15):** se o navegador comunicar a localização desligada como "permissão negada" (erro 1), a aplicação consulta o estado da permissão do site (sem pedir nada). Com a permissão concedida, trata-o como **localização do aparelho desligada**: o percurso **continua a gravar** (não é posto em pausa) e a aplicação volta a tentar sozinha (5 s no 1.º minuto, depois até 30 s). O resultado esperado passa a ser o mesmo do ramo A. Com a permissão **efetivamente negada** não volta a tentar; com causa indeterminada (sem Permissions API ou pedido fechado sem resposta) mostra **Tentar de novo**. Testado em `apps/web/test/gps-recovery.test.ts`. **Revisão final (2026-12-15):** desligar o GPS (×) cancela a tentativa pendente e o vigia (0 temporizadores); após 20 tentativas falhadas há sempre 1 vigilância e 1 temporizador de tentativa; com a permissão negada não há tentativas automáticas e fica 1 só ouvinte de alteração da permissão (corrigido: antes acumulava um por recusa). **Terminar ou descartar o percurso não desliga o GPS** (comportamento já existente): as tentativas continuam enquanto o painel do GPS estiver aberto e param no ×. |
| **V4 (20 s)** | ✅ Ramo A: intervalo entre pontos usados ≈ 20–22 s < 30 s → **contado em linha reta**, 0 lacunas, 1 período sem posições (≈ 20 s). | ⚠️ **C-2:** se as primeiras posições ao religar forem rejeitadas (precisão > 15 m) durante mais de ~8–10 s, o intervalo entre pontos **usados** passa de 30 s e o troço fica como lacuna. É correto pelas regras atuais, mas difere do resultado "típico". O registo pede a hora do 1.º ponto usado para o distinguir. Com a correção da C-1, a espera até à próxima tentativa automática (até 5 s) também entra neste intervalo: uma falha de 20 s fica, na prática, entre 20 e ~27 s. |
| V5 | ✅ | Em pausa o GPS continua ligado, mas as posições são ignoradas (não gravadas). |
| V6 | ✅ | A marca de "regresso do segundo plano" só é posta se a gravação estava **ativa** (não em pausa) quando o ecrã bloqueou. A lacuna aparece mesmo com menos de 30 s. |
| V7 | ✅ | Ao recuperar, o GPS só volta a ligar em **▶ Retomar**. O tempo fechado conta como pausa. A posição repetida ao retomar não é gravada. |
| V8 | ✅ com nota | ⚠️ **C-3:** o aviso de **velocidade incoerente** entra na mesma contagem que os inválidos ("posição(ões) com velocidade, rumo ou altitude inválidos"). Ao tocar no ponto, o texto distingue-os ("velocidade declarada incoerente…"). Em aparelhos reais pode aparecer ocasionalmente, sobretudo em arranques e saltos. Registar e não reprovar sem análise. |
| V9 | ✅ (texto corrigido) | ⚠️ **C-5:** no túnel podem chegar posições aproximadas da rede. Ficam rejeitadas, e o canto mantém "A gravar" enquanto chegarem. |

Outras divergências documentadas (sem alteração de código):

- ✅ **C-4: versão visível (resolvido, 2026-12-15).** O cabeçalho e o rodapé do painel mostram **"v0.12.0"** (no telemóvel, no fundo do painel lateral: "RoadMeasure v0.12.0"). Se aparecer "v0.11.0", a versão nova ainda não foi carregada: recarregar ou tocar em "Atualizar".
- ⚠️ **C-6: critério 3 ("regressa a A gravar ≤ 10 s").** Este tempo mede o **recetor GPS do telemóvel** (tempo até à 1.ª posição depois de religar), não a aplicação, que volta a "A gravar" com a primeira posição recebida. Proposta: registar o tempo, mas só reprovar se a aplicação **não** voltar a "A gravar" depois de o painel do GPS já mostrar posições novas. **Até decisão sua, o critério mantém-se como está.**

### Registo da validação E1/E1b

**Aparelho e condições** (preencher uma vez por ronda):

| Campo | Valor |
|---|---|
| Data | |
| Modelo do telemóvel | |
| Versão do Android (ou iOS) | |
| Navegador e versão (Chrome: ⋮ → Definições → Acerca do Chrome) | |
| Aplicação instalada (PWA) ou no navegador | |
| Versão nova confirmada (C-4: "RoadMeasure v0.12.0" no fundo do painel lateral) | sim / não |
| Localização precisa ligada | sim / não |
| Poupança de bateria desligada | sim / não |
| Local (rua, céu aberto/urbano) e tempo (céu limpo/nublado/chuva) | |
| Testes automáticos (`npm test`) no dia | ___ / ___ aprovados |

**Resultados por teste** (copiar da revisão de cada percurso; "Distância" = valor no topo da revisão):

| Teste | Hora início–fim | Distância (m) | Recebidas / usadas / rejeitadas | Lacunas (nº · m não contados) | Períodos sem posições (nº · s) | Pausas | Interrupções 2.º plano | Avisos de validação | Resultado (OK / falhou) | Ocorrências |
|---|---|---|---|---|---|---|---|---|---|---|
| V1 | | | | | | | | | | |
| V2 | | ortofoto: ___ · percurso: ___ · dif.: ___ % | | | | | | | registo | |
| V3 (1) | | | | | | | | | | |
| V3 (2) | | | | | | | | | | |
| V3 (3) | | | | | | | | | | |
| V4 | | | | | | | | | | |
| V3-P (opcional) | | | | | | | | | | |
| V5 | | | | | | | | | | |
| V6 | | | | | | | | | | |
| V7 | | | | | | | | | | |
| V8 | (das revisões V1, V3, V5) | — | — | — | — | — | — | | | |
| V9 (opcional) | | | | | | | | | registo | |

**Medições de tempo (V3, V4, V6) e recuperação (V7):**

| Teste | Hora em que desligou / bloqueou | "Sem posições" apareceu aos ___ s | Texto do aviso ("Não chegam posições…" / "A localização do aparelho parece estar desligada…" / "O serviço de localização não está disponível…" / "A permissão… foi negada") | Recuperação (automática / manual — botão / manual — pausa / não recuperou) · apareceu algum pedido? | Hora em que religou / desbloqueou | "A gravar" voltou aos ___ s | Hora do 1.º ponto usado depois | A distância mudou durante "Sem posições"? |
|---|---|---|---|---|---|---|---|---|
| V3 (1) | | | | | | | | sim / não |
| V3 (2) | | | | | | | | sim / não |
| V3 (3) | | | | | | | | sim / não |
| V4 | | | | | | | | sim / não |
| V6 | | | | — | | | | sim / não |
| V3-P (opcional) | (hora em que bloqueou a permissão) | | | tentativas automáticas em 2 min: ___ · pedidos: ___ · retomou ao permitir: sim / não | (hora em que permitiu) | | | sim / não |

| V7 | Antes de fechar | Depois de recuperar (em pausa) | No fim |
|---|---|---|---|
| Distância (m) | | | |
| Pontos usados | | | |
| Posições recebidas (revisão) | — | — | |
| Pontos repetidos no local da retoma? | — | — | sim / não |

**Ocorrências** (tudo o que não estava previsto: mensagens, bloqueios, saltos, avisos, comportamento com o ecrã bloqueado):

| Hora | Teste | O que aconteceu | Captura/vídeo |
|---|---|---|---|
| | | | |

## Parte 7 — Relatórios PDF e Excel

| # | O que fazer | O que deve acontecer |
|---|---|---|
| 7.1 | Separador **Medições** → **Relatório (PDF / Excel)** | Mostra filtros e "N medições do projeto ativo incluídas" |
| 7.2 | **Descarregar PDF** | Ficheiro `Relatorio_<projeto>_<data>.pdf`. Abre no leitor de PDF |
| 7.3 | Conferir o PDF | 1.ª página: projeto, **gerado por** (o seu e-mail), data/hora, seleção, **unidades**; totais por tipo e por estrada; mapa com as medições numeradas, escala e norte. Depois: tabela com todas as medições e o total; notas de método; rodapé "Página i de N" |
| 7.4 | Comparar totais | O total do PDF = o total mostrado no topo da lista *Medições* |
| 7.5 | PK no PDF | Aparecem como "PK **calculado** a partir de…", nunca como PK oficial |
| 7.6 | **Descarregar Excel** e abrir no Excel (ou LibreOffice) | Abre sem aviso de reparação. Folhas **Resumo**, **Medições**, **Por estrada** |
| 7.7 | No Resumo, clicar num total | É uma fórmula (SOMA.SE sobre a folha Medições) e o valor coincide com o PDF |
| 7.8 | Na folha Medições, alterar uma quantidade | O total no Resumo recalcula (prova de que as fórmulas estão ligadas). Não guardar |
| 7.9 | Filtros: escolher só "Linha" e uma estrada | O relatório só tem essas medições; a "Seleção" no topo indica o filtro |
| 7.10 | Sem rede (versão 4173), gerar um relatório | Funciona (é gerado no dispositivo) |
| 7.11 | **GeoPackage** (v0.19.0), com "Inventário de elementos" e "Fotografias" marcados; abrir o ficheiro `.gpkg` no QGIS (Camada → Adicionar camada vetorial) ou no ArcGIS Pro | Mensagem "GeoPackage gerado: N medições, N inventário de elementos, N fotografias". No SIG aparecem as camadas **medicoes**, **elementos** e **fotografias** no sítio certo (WGS84), com os atributos (estrada, PK, estado, autor…). A tabela **roadmeasure_info** indica projeto, autor, data, versão, filtros e o aviso de que os PK são estimados. Fotografias sem posição ficam de fora (a mensagem diz quantas). Funciona sem rede |

**Resultado 7.11 (2026-12-17, QGIS 3.x):** validado pelo utilizador com um relatório real de Abrantes (1 medição, 0 elementos, fotografias). Camadas **medicoes**, **fotografias** e **roadmeasure_info** abertas; sem camada "elementos" porque o relatório tinha 0 (camadas vazias não são criadas). EPSG:4326, posição correta sobre o OpenStreetMap, título e aviso dos PK lidos pelo QGIS, atributos conferidos. Comprimento: `$length` elipsoidal do QGIS = `comprimento_m` (3243,887 m); a medição manual só entre as pontas deu 3132,282 m porque a linha tem vértices intermédios. Não feito (opcional): gerar sem rede no telemóvel.

---

## Registo de resultados

| Parte | Resultado (OK / falhou) | Observações |
|---|---|---|
| 0 Preparação | | |
| 1 Entrar e envio | | |
| 2 Partilha e permissões | | |
| 3 Referências PK | | |
| 4 Percurso GPS na base central | | |
| 5 Sem rede (computador) | | |
| 6 Telemóvel | | 1.ª ronda (2026-12-12): faltava "Entrar" no telemóvel, ponto da posição/aproximar e eliminar projeto — corrigidos na v0.9.0 |
| 6B Validação E1/E1b | | Ver o registo próprio na Parte 6B |
| 7 Relatórios | OK | V16 validada no telemóvel (2026-12-16, v0.14.4) |

Depois dos testes, para limpar: apagar o projeto de teste não é possível pela aplicação (nada é apagado fisicamente — de propósito). Pode ficar arquivado; ou, se quiser mesmo removê-lo, posso preparar o SQL para correr consigo no SQL Editor.
