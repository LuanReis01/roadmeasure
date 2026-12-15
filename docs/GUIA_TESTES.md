# RoadMeasure — Guia de testes passo a passo

Data: 2026-12-12 · Versão da aplicação: **v0.11.0**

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

Abrir `http://localhost:5173`. → O cabeçalho mostra **"v0.11.0 · relatórios"**, "Projeto local" e "Entrar".

### 0.2 Testes automáticos (opcional, confirma que nada está partido)

```powershell
npm test
```

→ **254 testes aprovados, 0 falhados** (≈ 30 s).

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
| 6.1 | Android/Chrome: menu ⋮ → **Instalar aplicação**; iPhone/Safari: Partilhar → **Adicionar ao ecrã principal** | Ícone no ecrã principal |
| 6.0b | Barra flutuante à direita: **Medir**, **GPS**, **PK**, **+**/**−** | Botões grandes; **Medir** abre o menu com todas as ferramentas (Linha, 2 pontos, Área, Contar, Percurso a pé/de carro), que fecha ao escolher ou ao tocar fora |
| 6.0c | Medir → **2 pontos** → tocar num ponto de uma estrada nacional (EN/IC/IP/A) → tocar noutro ponto da mesma estrada, depois de uma curva ou rotunda | Ao **2.º toque** a medição conclui sozinha; a linha **acompanha a estrada** (curvas, rotunda) e fica guardada como "Pela estrada N (EN…)" |
| 6.0d | Repetir com um ponto numa rua municipal (longe de estradas nacionais) | Guardada em **linha reta**, com o aviso do motivo ("a mais de 40 m de uma estrada da rede nacional") |
| 6.0e | Medir → Linha → colocar 4 pontos → **⌫ Apagar** | Apaga o último ponto; com um vértice selecionado (tocar nele), apaga esse vértice |
| 6.1b | Botão **GPS** (na barra à direita) → permitir a localização | O mapa aproxima até ao nível de rua e mostra o **ponto azul** da sua posição; o painel do GPS fica recolhido (▾ mostra os detalhes) |
| 6.1b2 | Painel do GPS (▾): ficar parado ~30 s ao ar livre; depois entrar num edifício | Ao ar livre: "Sinal bom/razoável", a precisão aparece como **declarada** e a linha "Estabilidade" mostra ~1 posição por segundo. Dentro do edifício: o sinal desce e aparece "Sinal não adequado para medições: …" com o motivo (precisão, oscilação, poucas posições) |
| 6.1c | Afastar/arrastar o mapa e tocar outra vez em **GPS** | Volta a centrar e aproximar na posição (o GPS **não** desliga; desliga-se no × do painel) |
| 6.2 | **A pé**: Percurso GPS ~200 m numa rua, com uma pausa a meio | Distância próxima da real (± 5 %); a pausa não conta |
| 6.3 | **De carro** (passageiro): ~2 km | Saltos de GPS rejeitados (ver "Rever pontos") |
| 6.3c | Durante um percurso a pé, entrar numa cave ou túnel (sem sinal) ~40 s, depois sair e continuar | Ao fim de ~10 s o canto do painel passa de "A gravar" a **"Sem posições há X s"**, com o aviso de que nada é acrescentado; ao voltar o sinal regressa "A gravar". Na revisão: "1 período(s) sem posições" com o horário, e o troço aparece como **lacuna** (não contada) |
| 6.3b | Durante um percurso a pé: **bloquear o ecrã** ~20 s enquanto caminha, desbloquear e continuar | O painel mostra "Interrupções por segundo plano: 1" e o ecrã volta a ficar mantido ligado; na revisão, o troço sem posições aparece como **lacuna** (não contada, pode ser incluída na caixa) — nunca como linha reta somada em silêncio |
| 6.4 | Modo avião → abrir a aplicação → medir e registar um PK | Funciona; fica "por enviar" |
| 6.5 | Desligar modo avião | Tudo é enviado; aparece na conta no computador |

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
| 7 Relatórios | | |

Depois dos testes, para limpar: apagar o projeto de teste não é possível pela aplicação (nada é apagado fisicamente — de propósito). Pode ficar arquivado; ou, se quiser mesmo removê-lo, posso preparar o SQL para correr consigo no SQL Editor.
