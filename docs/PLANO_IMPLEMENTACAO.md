# RoadMeasure — Plano de implementação (Etapa 2)

Data: 2026-12-12 · Estado: **para aprovação.** Etapas 1 e 2 concluídas (este documento e os restantes da série). Nenhuma alteração estrutural antes da aprovação.

## 1. Ordem ajustada após a auditoria

A ordem do pedido mantém-se com dois ajustes, porque a auditoria mostrou que:

- não existe Git (risco de perder código) → **Etapa 0**;
- a medição por pontos e o percurso GPS são **locais** (não dependem da cloud) e dão valor imediato em campo → podem avançar **em paralelo** com a preparação da cloud, depois de uniformizado o modelo local.

| # | Etapa | Depende de | Ação do utilizador necessária |
|---|---|---|---|
| 0 | Git + GitHub privado | — | Instalar Git; criar conta/repositório GitHub |
| 3a | Modelo local uniforme (M1: `rev`, histórico, projeto local, fila) | 0 | Aprovar |
| 7 | Medição por pontos + percurso GPS (local, offline) | 3a | Teste de campo com telemóvel |
| 3b | Base central: SQL, RLS, funções de sincronização, testes | 0 | Criar conta Supabase (gratuita) |
| 4 | Persistência central: importação da RRN, primeiro envio (M2–M3) | 3a, 3b | — |
| 5 | Contas, projetos partilhados, permissões | 3b | Convidar colegas |
| 6 | Sincronização automática IndexedDB ↔ servidor | 4, 5 | — |
| 8 | Cartografia: PWA/offline, cache por área, revisão de fontes | 6 (para o offline completo) | — |
| 9 | Relatórios PDF/Excel e exportações | 5 | Validar modelos de relatório |
| 10 | Testes de integração, segurança, vários utilizadores; disponibilização no Cloudflare Pages | todas | Criar conta Cloudflare (gratuita) |

## 2. Detalhe por etapa

### Etapa 0 — Controlo de versões
Repositório Git com o estado atual (commit inicial), `.gitignore` já existente, GitHub privado. **Critério:** histórico criado e enviado.

### Etapa 3a — Modelo local uniforme
- Dexie: medições v2 (projeto local, `rev`, histórico, `deviceId`, `deletedAt`, `outbox`); PK v3 (`outbox`, `classification`).
- Cópia JSON automática antes da migração + importador.
- **Testes:** migração v1→v2 sem perdas (contagens, quantidades), histórico, idempotência da fila.

### Etapa 7 — Novas medições (local)
**Medição por pontos:** ferramenta “Medição por pontos” — ponto inicial e final no mapa, arrastáveis, distância geodésica atualizada ao mover, m/km, guardar; texto a distinguir de “distância ao longo da estrada”.
**Percurso GPS:** modos a pé/de carro; iniciar, pausar, retomar, terminar; gravação ponto a ponto no IndexedDB; filtros (precisão, duplicados, distância mínima, saltos de velocidade, perda de sinal, intervalo); painel com posição, ponto inicial, trajetória, distância, tempo, estado e precisão; revisão (eliminar/mover/acrescentar pontos, recalcular); recuperação de percursos incompletos ao reabrir; Wake Lock quando disponível.
Reutiliza: `gpsStore.ts`, `geodesicDistance`, `measure()`, `measureLayer.ts`, `useDrawing.ts`.
**Testes:** distância de 2 pontos (casos geodésicos conhecidos); percurso em curva = soma dos segmentos ≠ reta início-fim; filtros (salto, impreciso, duplicado, perda de sinal); interrupção e recuperação; pausa não acrescenta distância. **Teste de campo** a pé e de carro em HTTPS.

### Etapa 3b — Base central
`db/migrations/0001–0003` (esquema, RLS, sincronização); script de importação da RRN; testes SQL contra uma base PostGIS de teste (projeto Supabase de teste ou PostgreSQL local com Docker).
**Testes:** permissões entre utilizadores, `sync_push` idempotente, conflito por `rev`, `sync_pull` por cursor, restrição “oficial exige fonte”.

### Etapa 4 — Persistência central
Primeiro envio (M3) com resumo e relatório; backup diário (`pg_dump`) por GitHub Actions; pedido diário leve para evitar a pausa.
**Testes:** contagens e somas iguais no cliente e no servidor; restauro do `pg_dump` numa base vazia.

### Etapa 5 — Utilizadores e projetos
Supabase Auth (e-mail); criação/partilha de projetos; papéis dono/editor/leitor; autor de cada medição; histórico visível.
**Testes:** acesso negado a projetos alheios (RLS); leitor não escreve.

### Etapa 6 — Sincronização
Fila automática quando há rede; estado por registo (local / a enviar / sincronizado / conflito); resolução de conflitos (reutiliza a interface das referências PK).
**Testes:** dois clientes simultâneos, operações interrompidas, nenhuma perda silenciosa.

### Etapa 8 — Cartografia e PWA
Service worker (app offline), cache de mosaicos por área com limites, `navigator.storage.persist()`; avaliação de mosaicos próprios (PMTiles).
**Testes:** abrir a app sem rede; medir e registar PK offline e sincronizar depois.

### Etapa 9 — Relatórios
PDF e Excel no navegador: identificação de projeto, utilizador, data, unidades; listagens de quantidades, comprimentos por estrada/PK, áreas por tipo de sinalização (depende do catálogo), pontos e percursos; mapa da medição.
**Testes:** totais do relatório = totais calculados (teste automático); ficheiros abrem sem erros.

### Etapa 10 — Validação final
Testes de integração e segurança (chaves: só a chave pública “anon” no frontend; a chave de serviço nunca), testes com vários utilizadores, disponibilização no Cloudflare Pages.

## 3. Pendências fora da cloud (registadas, não esquecidas)

| Pendência | Origem |
|---|---|
| Calibração PK através de rotundas e descontinuidades | Auditoria §2.2 / estudo ArcGIS |
| Catálogo de sinalização horizontal/vertical e fotografias | Antiga Fase 4 |
| Validação do sistema de referências PK pelo cliente | `docs/PK_REFERENCIAS_RELATORIO.md` |
| Decisão sobre o estudo ArcGIS e isolamento de `@arcgis/core` | `docs/ARCGIS_ESTUDO.md` |
| Teste de campo com GPS real (telemóvel, HTTPS) | Fases 2–3 |

## 4. Riscos técnicos

| Risco | Impacto | Mitigação |
|---|---|---|
| GPS de telemóvel impreciso (3–10 m) e saltos | Distâncias de percurso inflacionadas | Filtros + revisão manual + precisão registada |
| Gravação em segundo plano em iOS | Percursos com lacunas | Aviso, Wake Lock, marcação de lacunas |
| Pausa/limites do Supabase Free | Servidor indisponível | Local primeiro; pedido diário; backup e plano B |
| Conflitos de sincronização | Alterações perdidas | `rev` + histórico + conflito explícito |
| Bases IndexedDB apagadas pelo navegador | Perda de dados não enviados | Armazenamento persistente + cópia JSON |
| Sem Git | Perda de código | Etapa 0 primeiro |
| Âmbito grande para uma equipa pequena | Atrasos | Etapas pequenas, cada uma utilizável |

## 5. Progresso

| | Estado |
|---|---|
| Etapa 1 — Auditoria | **100 %** ([AUDITORIA_ESTADO_ATUAL.md](AUDITORIA_ESTADO_ATUAL.md)) |
| Etapa 2 — Arquitetura e planos | **100 %** (7 documentos) — aprovada em 2026-12-12 (Supabase, sem Fastify por agora) |
| Etapa 0 — Git | **100 %** — repositório público https://github.com/LuanReis01/roadmeasure (público por exigência do GitHub Pages gratuito; sem segredos — ver §13) |
| Etapa 3a — Modelo local uniforme | **≈ 80 %** — medições v2 feitas; PK v3 (fila de envio das referências) adiada para a Etapa 6 |
| Etapa 7 — Medição por pontos + percurso GPS | **≈ 85 %** — falta o teste de campo (telemóvel, HTTPS) e afinar os limites dos filtros |
| Etapa 3b — Base central (SQL, RLS, sincronização) | **≈ 95 %** — instalada e verificada no Supabase real (2026-12-12); falta importar a RRN |
| Etapa 4 — Persistência central (cópias) | **≈ 70 %** — cópia diária + restauro verificado automaticamente (ensaio no CI aprovado), pedido diário contra a pausa; falta o dono do repositório definir 2 segredos para a cópia real ([COPIAS_SEGURANCA.md](COPIAS_SEGURANCA.md)) |
| Etapa 5 — Utilizadores e projetos | **≈ 85 %** — entrada, projetos, projeto ativo, mudar o nome, eliminar/repor, partilha por email (dono/editor/leitor); 0004 aplicada e verificada no Supabase (2026-12-12); falta o teste real com contas |
| Etapa 6 — Sincronização | **≈ 90 %** — medições, referências PK e percursos GPS completos (posições no Storage), com conflitos sem sobreposição; 0004/0005 aplicadas e verificadas; falta o teste real com contas |
| Etapa 8 — Cartografia e uso sem rede | **≈ 75 %** — aplicação instalável e a abrir sem rede (verificado no navegador), RRN no dispositivo, mapa/imagem já vistos guardados com limite, atualizações com aviso; publicada em HTTPS (§13); falta teste no telemóvel e mosaicos próprios (PMTiles, avaliação) |
| Etapa 10 — Publicação HTTPS | **≈ 80 %** — GitHub Pages (gratuito) em vez do Cloudflare Pages: https://luanreis01.github.io/roadmeasure/, publicada automaticamente com testes a cada envio; falta o teste no telemóvel |
| Etapa 9 — Relatórios PDF e Excel | **≈ 85 %** — PDF e Excel gerados no dispositivo (também sem rede), com identificação, totais por tipo/estrada, mapa e notas; falta validar o modelo com o cliente e as áreas por tipo de sinalização (depende do catálogo) |
| Conclusão global do RoadMeasure (âmbito novo) | **≈ 86 %** (ver §6 a §17; o que falta depende sobretudo de testes de campo e de decisões/dados do cliente — ver [ENTREGA.md](ENTREGA.md)) |
| Testes | 254 executados, 254 aprovados, 0 falhados (também na compilação automática do GitHub) · guia de testes manuais: [GUIA_TESTES.md](GUIA_TESTES.md) |

## 6. Registo — Etapas 3a e 7 (2026-12-12)

**Feito**
- Base `roadmeasure-measure` v2 (Dexie): projeto local, `rev`, `deviceId`, autor, `calcVersion`, eliminação lógica (`deletedAt`), histórico, fila de envio (`outbox`, uma operação pendente por medição, `opId` único), percursos (`tracks`, `trackPoints`). Migração v1 → v2 com cópia JSON integral (`backups`) antes de alterar; campos e quantidades das medições antigas intactos. Verificado no navegador real (base migrada).
- "Apagar" passa a ser reversível (lista "Apagadas" com "Repor"); histórico visível por medição; cópia de segurança JSON e reposição sem apagar nem sobrepor versões locais mais recentes.
- **Medição por pontos** (`distancia`): 2 pontos arrastáveis, distância geodésica e rumo, aviso de que não é a distância ao longo da estrada.
- **Percurso GPS** (`percurso`): a pé / de carro; iniciar, pausar, retomar, terminar, descartar (sem apagar pontos); todas as posições gravadas no IndexedDB com o motivo de rejeição; filtros (precisão, duplicados, intervalo, parado, distância mínima, saltos com confirmação, perda de sinal); pausas e lacunas não contadas (lacunas opcionalmente contabilizadas); recuperação ao reabrir; Wake Lock quando disponível; revisão (excluir/incluir, mover, acrescentar, reaplicar filtros) que atualiza a medição com histórico. Motor de filtros em `packages/geo/src/track.ts` (puro, reutilizável no servidor).
- Exportação GeoJSON: distância (LineString), percurso (MultiLineString), projeto, utilizador, revisão, versão do cálculo.

**Recálculo da percentagem** (pesos da auditoria §8): medição por 2 pontos 0 → 95 %; percurso GPS 5 → 75 %; sincronização 15 → 25 % (rev, histórico, fila local); importação/exportação 70 → 75 %; segurança e backups 5 → 40 % (cópia local). Total ≈ 50 %.

**Pendente**: teste de campo com GPS real a pé e de carro; limites dos filtros são propostas; com o ecrã bloqueado (sobretudo iOS) o navegador pode parar de enviar posições — só há aviso e Wake Lock; PK v3 (fila das referências) na Etapa 6; Etapa 0 (Git).

## 7. Registo — Etapa 3b (2026-12-12)

**Feito**
- `db/migrations/0001_schema.sql`: esquema `rm` com PostGIS (perfis, projetos e membros, estradas e eixos, referências PK, dados PK importados, catálogo, medições, percursos, ficheiros, relatórios, histórico, registo de alterações, operações de sincronização). Campos alinhados com o IndexedDB atual.
- `0002_rls.sql`: RLS em todas as tabelas; anon sem acesso; dono/editor/leitor por projeto; referências PK partilhadas, alteradas só pelo autor ou validador; sem DELETE.
- `0003_sync.sql`: gatilhos (revisão obrigatória, campos imutáveis, sem eliminação física, "oficial" só por validador com fonte, histórico e registo de alterações escritos pelo servidor); `rm.sync_push` (idempotente por `op_id`, conflito por revisão, uma operação recusada não afeta as outras); `rm.sync_pull` (cursor por transação — não perde alterações confirmadas fora de ordem; receção completa por projeto); vista `rm.measurement_checks` (RoadMeasure vs PostGIS).
- `scripts/rrn-to-sql.mjs` (`npm run db:rrn-sql`): RRN → 14 partes SQL de ≤ 1 MB, idempotentes.
- Testes (`npm run test:db`): 26 testes contra PostgreSQL 19 + PostGIS 3.7 em memória (PGlite, dependência só de desenvolvimento, Apache-2.0; extensão PostGIS GPL-2.0, como em qualquer PostGIS).
- Guia: [SUPABASE_INSTALACAO.md](SUPABASE_INSTALACAO.md).

**Recálculo da percentagem** (pesos da auditoria §8): backend + PostGIS 0 → 60 % (esquema, permissões e sincronização feitos e testados; não instalados); projetos/utilizadores/permissões 0 → 30 % (modelo e RLS no servidor; sem interface); sincronização 25 → 45 % (funções do servidor; falta o cliente). Total ≈ 60 %.

**Atualização 2026-12-12**: instalada no Supabase (PostgreSQL 17.12, PostGIS 3.3.7) e verificada com um teste de funcionamento no servidor real — ver [SUPABASE_INSTALACAO.md](SUPABASE_INSTALACAO.md). **Pendente**: importar a RRN (14 partes); Etapa 4 (primeiro envio, backup diário, pedido diário); cliente de sincronização (Etapa 6); interface de contas e projetos (Etapa 5).

## 8. Registo — Etapas 5–6, parte 1: ligação da aplicação (2026-12-12)

**Feito**
- `apps/web/src/features/sync/remote.ts`: cliente mínimo do Supabase só com `fetch` (sem SDK): entrada por email + palavra-passe, renovação do token, chamadas a `rm.sync_push` / `rm.sync_pull`. Só a chave pública; opcional (sem `VITE_SUPABASE_*` a aplicação fica em modo local).
- `syncEngine.ts`: envio da fila (só sai depois de "aplicada"), revisão do servidor por medição (`syncRev`), conflitos guardados na fila sem sobrepor nada (escolha "manter a deste dispositivo" / "usar a do servidor", a outra versão fica no histórico), recusadas ficam com o motivo, receção sem sobrepor alterações locais pendentes, projeto local criado no servidor na primeira sincronização.
- `syncStore.ts` + `SyncButton.tsx`: estado no cabeçalho (Só local / Entrar / Sincronizado / Por enviar / Sem ligação), painel com conta, contagens, conflitos e recusadas; sincroniza ao entrar, ao voltar a rede, a cada 2 min e ~5 s depois de cada alteração.
- Testes (`apps/web/test/sync.test.ts`, 6): motor real contra as migrações reais (PGlite) — primeira sincronização, sem rede, receção de outro dispositivo, conflito (ambas as resoluções), recusa por falta de permissão. Total: 180/180.

**Pendente**: teste com uma conta real (o utilizador cria a conta); referências PK e percursos GPS; partilha de projetos (adicionar membros por email — precisa de uma migração 0004); cópia diária (Etapa 4).

## 9. Registo — Etapas 5–6, parte 2: projetos partilhados, referências PK e percursos (2026-12-12)

**Feito**
- `db/migrations/0004_partilha.sql` (só acrescenta funções): `rm.my_projects`, `rm.project_members_list`, `rm.add_member` (o dono adiciona uma conta **existente** pelo email como editor ou leitor — nenhuma conta é criada), `rm.set_member_role`, `rm.remove_member` (não apaga dados do membro). Cada alteração fica no histórico do projeto; anon sem acesso.
- Projetos na aplicação (`measure/projects.ts`, `sync/ProjectMenu.tsx`): projeto ativo no cabeçalho (as medições e os percursos novos entram nele; a lista de medições mostra só o projeto ativo), criar projeto (vai para a base central na sincronização seguinte, mesmo vazio), painel "Partilhar" com membros, papéis e remoção. Num projeto só de leitura ou de que o utilizador foi removido, a aplicação não deixa alterar (os dados locais ficam).
- Motor (`syncEngine.ts`): a cada sincronização lê os projetos do utilizador no servidor (papéis, partilhas novas, remoções); um projeto partilhado entretanto é recebido por inteiro.
- Referências PK (`sync/refSync.ts`): sem fila separada — "por enviar" quando `rev` ≠ `syncLocalRev` (a marca fica na mesma escrita). Conflito com o servidor usa o mecanismo já existente (decisão no detalhe da referência, filtro "Conflitos"); conteúdo igual não é conflito. A classificação "oficial" e a fonte vêm só do servidor (validador) e uma correção local não as rebaixa; o detalhe mostra "PK oficial" com a fonte. Referências registadas no dispositivo **antes** da primeira entrada na conta só são enviadas depois de o utilizador o pedir ("Enviar referências antigas"), para não levar testes para a base da equipa.
- Percursos GPS: o resumo (estado, filtros, nº de posições usadas e rejeitadas por motivo) é enviado depois da medição; as posições brutas ficam no dispositivo e na cópia de segurança.
- Testes: `db/test/partilha.test.ts` (5) e `apps/web/test/sync-share.test.ts` (8, motor real contra as migrações reais): referências antigas à espera de autorização, receção de referências e da classificação oficial, conflito sem sobreposição, recusa sem permissão, leitor recebe o projeto e não altera, editor grava percurso (medição + resumo), projeto vazio criado no servidor, membro removido mantém os dados sem os poder alterar. O teste ArcGIS "estrutura dos eixos" (≈ 5,1 s nesta máquina) passou a ter limite de 20 s; as verificações não mudaram. Total: 193/193.

**Recálculo da percentagem** (pesos da auditoria §8): projetos/utilizadores/permissões 30 → 80 %; sincronização 45 → 80 %. Total ≈ 68 %.

**Pendente**: aplicar a 0004 no Supabase e teste real com contas (no fim, como combinado); ~~posições GPS brutas no Storage do Supabase (decisão D3)~~ feito, ver §10; renomear/arquivar projetos; o motor de PK ainda trata todas as referências como "observado" (a classificação oficial é só mostrada); importar a RRN; Etapa 4 (backups); Etapa 0 (Git).

## 10. Registo — Etapa 6, parte 3: posições GPS dos percursos na base central (2026-12-12)

**Feito**
- `db/migrations/0005_ficheiros_gps.sql` (só acrescenta): contentor **privado** `gps-percursos` no Supabase Storage, ≤ 10 MB por ficheiro e só gzip; políticas iguais às dos projetos (membros leem; dono/editor gravam e substituem; caminho tem de ser `<projeto>/<percurso>.json.gz`; sem política de eliminação). Função `rm.storage_project` lê o projeto do caminho sem erro se o caminho for inválido.
- `apps/web/src/features/track/rawFile.ts`: ficheiro JSON comprimido (gzip, pelo próprio navegador — sem bibliotecas) com **todas** as posições recebidas (aceites e rejeitadas, com o motivo) e as decisões da revisão (posição original guardada quando um ponto foi movido). Medido: 1 h a 1 posição/s (3600 posições com velocidade, rumo e altitude) = 1,1 MB em JSON → ≈ 220 KB comprimido; 1 GB gratuito ≈ 4500 horas de percurso.
- Envio: ao sincronizar, cada percurso terminado cuja revisão ainda não foi enviada envia o ficheiro primeiro; o resumo no servidor passa a indicar o ficheiro (`raw_file`). Uma falha do armazenamento (ex.: 0005 por aplicar) não impede o resto da sincronização: aparece um aviso no painel e volta a tentar.
- Receção: percursos de colegas (com o ficheiro já no servidor) são criados neste dispositivo e as posições descarregadas; um percurso revisto noutro dispositivo volta a ser descarregado, exceto se houver alterações locais por enviar.
- Testes: `db/test/ficheiros.test.ts` (4: contentor privado e limites; dono grava e substitui, membros leem, quem está fora não vê; leitor/fora/caminhos inválidos recusados; ninguém apaga) e 3 casos novos em `apps/web/test/sync-share.test.ts` (ficheiro com as 5 posições incluindo a rejeitada; sem armazenamento o resto sincroniza e o ficheiro vai depois; receção do percurso de um colega). Total: 199/199.

**Custos**: só o plano gratuito (1 GB de ficheiros, 5 GB de transferência/mês); o plano gratuito não fatura excedentes (ao ultrapassar, o serviço é restringido) — confirmar no painel "Usage" do Supabase. Limite de 10 MB por ficheiro imposto pelo contentor.

**Recálculo da percentagem**: sincronização 80 → 90 %; percurso GPS 75 → 80 %. Total ≈ 70 %.

**Pendente**: aplicar 0004 e 0005 no Supabase e teste real com contas; teste de campo do GPS; renomear/arquivar projetos; importar a RRN; Etapa 4 (backups, inclui os ficheiros); Etapa 0 (Git).

## 11. Registo — Etapa 8, parte 1: aplicação instalável e uso sem rede (2026-12-12)

**Feito**
- **Service worker** próprio, sem bibliotecas novas (`apps/web/src/pwa/sw.ts`; regras puras em `swLogic.ts`), gerado na compilação por um pequeno plugin em `apps/web/vite.config.ts`, que injeta a lista de ficheiros da aplicação e as versões (hash do conteúdo). A página experimental ArcGIS fica de fora. Só existe na versão compilada; em desenvolvimento (porta 5173) não há service worker.
  - Aplicação (página, JS, CSS, ícones): guardada ao instalar; abre sem rede.
  - Rede Rodoviária Nacional (`/data/`, 12 MB): guardada numa cache própria que só é descarregada de novo quando os ficheiros mudam (uma atualização da aplicação não a volta a descarregar — verificado).
  - Mapa (OpenFreeMap) e imagem (DGT): guarda **apenas os mosaicos que o utilizador vê**, até 2500 de cada (os mais antigos saem primeiro), e só volta a pedir um mosaico guardado ao fim de 7 dias. **Sem descarregamento em massa** — os servidores públicos não são usados como serviço ilimitado. Botão para apagar o mapa guardado.
  - Base central (Supabase), sessões e envios: **nunca** guardados pelo service worker.
- **Atualizações**: uma versão nova fica à espera; aparece "Há uma versão nova… Atualizar agora". Durante a gravação de um percurso o botão não aparece ("Atualize depois de terminar o percurso").
- **Instalável**: `manifest.webmanifest` em pt-PT, ícones gerados por `scripts/make-icons.mjs` (sem bibliotecas de imagem; inclui ícone "maskable" e ícone iOS), botão "Instalar aplicação" quando o navegador o permite e instruções para Android/iPhone.
- **Dados protegidos**: pedido ao navegador de armazenamento persistente (`navigator.storage.persist()`), estado visível e botão "Pedir proteção".
- **Faixa "Sem rede"** a explicar que se pode continuar a medir e registar.
- Painel "Uso sem rede" no separador Camadas (estado, espaço usado, mosaicos guardados). Versão 0.7.0.
- Configuração `web-compilada` em `.claude/launch.json` (porta 4173, origem separada — não mexe nos dados da 5173).

**Problema encontrado e corrigido na verificação**: depois de uma atualização, a versão antiga abria **em branco**. Causa: o servidor responde `Vary: Origin` e os scripts de módulo levam o cabeçalho `Origin`, por isso a cópia guardada não correspondia; o pedido seguia para o servidor, que já não tinha o ficheiro antigo. Correção: `ignoreVary` nas caches e procura também na cache da versão anterior antes de ir à rede. Verificado de novo: versão A aberta → compilada a versão B → A abre na mesma com o servidor a responder só com B, mostra o aviso → "Atualizar agora" passa para B, apaga a cache de A e mantém RRN e mapa → servidor parado → B abre sem rede com a RRN carregada.

**Testes**: `apps/web/test/pwa.test.ts` (9): o que é e não é guardado (aplicação, RRN, mapa/imagem só dos servidores previstos e só HTTPS/GetMap; Supabase, sessões, POST e página ArcGIS nunca), limpeza de versões antigas sem apagar o mapa guardado nem caches alheias, limite e renovação dos mosaicos, valores iguais entre aplicação e service worker, manifesto e ícones (PNG com as dimensões declaradas). A compilação falha se o service worker importar outros ficheiros. Total 208/208.

**Termos**: OpenFreeMap — uso gratuito, guardar mosaicos vistos para uso próprio; DGT — dados abertos (CC-BY 4.0) com atribuição mantida. Nenhum descarregamento por área nem pedidos automáticos fora do que o utilizador vê.

**Recálculo da percentagem**: Etapa 8 0 → 70 %. Total ≈ 74 %.

**Pendente**: testar no telemóvel (instalar, modo avião, medir e registar PK, voltar a ter rede e sincronizar) — exige a aplicação publicada em HTTPS (Etapa 10, Cloudflare Pages) ou uma ligação HTTPS de teste; avaliar mosaicos próprios (PMTiles) para zonas de trabalho sem rede prévia; outros separadores abertos numa versão antiga continuam a funcionar mas só mudam de versão ao recarregar.

## 12. Registo — Etapa 9: relatórios PDF e Excel (2026-12-12)

**Feito** (sem bibliotecas novas; tudo gerado no dispositivo, funciona sem rede)
- `apps/web/src/features/report/reportModel.ts`: conteúdo do relatório a partir das medições do projeto ativo com o **mesmo cálculo** da aplicação (`quantities`); filtros por tipo, estrada e datas; ordenação por estrada e PK; totais (comprimento m, área m², área pintada m², unidades) geral, por tipo e por estrada — somados com os valores exatos, arredondados só na apresentação. Medições apagadas não entram.
- **Identificação** em todos os relatórios: projeto, quem gerou (e-mail da sessão ou nome do dispositivo), data/hora, seleção e **unidades**; versão da aplicação.
- **PK**: sempre "PK calculado a partir de …" com a fonte; nota de método "não são PK oficiais, exceto quando a fonte oficial é indicada".
- **PDF** (`pdfDoc.ts` + `reportPdf.ts`): escritor PDF próprio com as fontes padrão (Helvetica, WinAnsi — português completo); 1.ª página com identificação, totais por tipo e por estrada e **mapa esquemático** desenhado a partir das geometrias (numeração = Nº da tabela, escala, norte, fundo opcional com os eixos da RRN; **sem imagens de servidores de mapas**, logo sem questões de termos); tabela de medições com detalhe (autor, revisão, fórmula, nota do PK, observações, avisos) e total; notas de método; rodapé com "Página i de N" em todas as páginas.
- **Excel** (`zip.ts` + `xlsx.ts`): .xlsx próprio (ZIP sem compressão + XML). Folhas **Resumo** (identificação, totais como **fórmulas SOMA.SE/SOMA.SE.S** sobre a folha Medições, com o valor calculado guardado), **Medições** (22 colunas, números como números, datas como datas, filtro e cabeçalho fixo) e **Por estrada**. Textos sempre como texto (um nome começado por "=" não vira fórmula).
- Interface: separador Medições → **Relatório (PDF / Excel)** com filtros e contagem. Versão 0.8.0. Os ficheiros do relatório entram na cópia sem rede da aplicação.
- [GUIA_TESTES.md](GUIA_TESTES.md): passo a passo dos testes manuais (contas, sincronização, partilha, PK, percursos, sem rede, telemóvel, relatórios) com registo de resultados.

**Problemas encontrados e corrigidos**: medições sem PK na mesma estrada eram ordenadas como se estivessem no PK 0 (apanhado pelos testes); título do PDF com "—" mal codificado nos metadados (visto no leitor de PDF do navegador — metadados passaram a UTF-16); coluna "Criada" cortava a hora (passou a só data; a hora fica no Excel).

## 13. Registo — Git, GitHub e publicação HTTPS (2026-12-12)

**Feito**
- Migrações 0004 e 0005 aplicadas no Supabase real e verificadas (bucket privado `gps-percursos`, 3 políticas, sem apagar; funções fechadas a anónimos).
- Git instalado; repositório **público** https://github.com/LuanReis01/roadmeasure (escolha do utilizador: GitHub Pages gratuito exige repositório público). Autor dos commits `LuanReis01` com o endereço "noreply" do GitHub (o e-mail pessoal não fica no histórico).
- Verificado antes do envio: `.env.local` e `.claude/` fora do Git; nenhum segredo nem caminho local nos ficheiros.
- Aplicação preparada para funcionar numa pasta (`/roadmeasure/`): `base` do Vite por `RM_BASE_PATH` (só na compilação do GitHub; localmente continua `/`), registo e âmbito do service worker, rotas do service worker (`routeOf` com a pasta; outros sites do mesmo domínio github.io nunca são intercetados), lista de ficheiros guardados e manifesto com caminhos relativos.
- `.github/workflows/pages.yml`: a cada envio para `main` corre `npm ci`, **os testes**, compila e publica. Usa só valores públicos (variáveis do repositório `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` — chave publishable, protegida por RLS). Sem custos (GitHub Actions e Pages gratuitos para repositórios públicos).
- Endereço para o telemóvel: **https://luanreis01.github.io/roadmeasure/**

**Problemas encontrados e corrigidos**: na máquina do GitHub (mais rápida) um teste falhava porque duas ações do histórico de PK no mesmo milissegundo ficavam com a mesma hora e podiam aparecer pela ordem errada — erro real da aplicação; a hora do histórico passou a ser sempre crescente no dispositivo (+1 ms), com teste novo. O navegador embutido do ambiente de desenvolvimento não instala service workers de sites da internet (confirmado com outra aplicação pública), por isso o uso sem rede da versão publicada só pode ser confirmado no telemóvel.

**Pendente**: testes no telemóvel (GUIA_TESTES, Parte 6) e com contas reais (Partes 1–3).

## 14. Registo — 1.ª ronda de testes no telemóvel → v0.8.1 (2026-12-12)

**Observações do utilizador e correções**
1. **"Entrar" não aparecia no telemóvel.** Em ecrãs estreitos o texto do botão da base central estava escondido (ficava só um ponto) e o cabeçalho não encolhia, empurrando botões para fora do ecrã. Agora "Entrar" está sempre visível e destacado; a pesquisa encolhe (só a lupa no telemóvel); os menus do cabeçalho (Entrar, Projetos, Partilhar) ocupam a largura do ecrã no telemóvel. Verificado no navegador em 375 × 812.
2. **Mostrar a minha posição e aproximar sempre.** O 2.º toque no botão de localização desligava o GPS (o ponto desaparecia) e o painel do GPS tapava o centro do mapa, onde fica a posição. Agora cada toque centra e aproxima (nível de rua, zoom ≥ 17); o GPS desliga-se só no × do painel; o painel começa recolhido no telemóvel (resumo: sinal e precisão; ▾ para detalhes); ponto da posição maior, com auréola.
3. **Eliminar projeto.** Eliminação **lógica** (nada é apagado; usa o `deleted_at` que a base central já tinha — sem migração nova): só o dono, ou qualquer pessoa se o projeto só existe no dispositivo; o "Projeto local" não se elimina; confirmação explícita; recusado se houver alterações do projeto por enviar ou por resolver; desaparece também nos dispositivos dos colegas; "Projetos eliminados → Repor" (só o dono); projeto eliminado não aceita alterações. Fica no histórico da base central ("apagada"/"reposta").

**Testes**: 2 novos com a base de dados real (PGlite + PostGIS + RLS): não-dono recusado, alterações por enviar bloqueiam, eliminação/reposição no servidor e no dispositivo, medições intactas; projeto só local sai da fila de envio e volta ao repor. 231/231.

**Pendente**: confirmar no telemóvel (GUIA_TESTES 6.0, 6.1b, 6.1c, 1.7, 1.8).

**v0.8.2 — não era possível entrar no iPhone.** Os registos do Supabase mostraram os pedidos de entrada a chegar com `401 UNAUTHORIZED_INVALID_API_KEY` (a palavra-passe nem chegava a ser verificada). Causa: a variável `VITE_SUPABASE_ANON_KEY` do GitHub foi colada com a linha inteira do `.env` (`VITE_SUPABASE_ANON_KEY=sb_publishable_…`). Correção: a aplicação limpa o nome, aspas e espaços do valor (`cleanEnvValue`, com teste) e a compilação automática avisa (ou para, se for uma chave secreta). Versão visível no fundo do painel lateral, para confirmar a atualização no telemóvel. 232/232 testes.

**Verificação independente**: PDF aberto no leitor de PDF do Chromium (2 páginas, texto e mapa corretos); Excel descompactado pelo leitor ZIP do Windows e as 9 partes XML lidas pelo leitor XML do .NET sem erros. Não há Excel/LibreOffice nesta máquina: a abertura no Excel fica no guia de testes (passo 7.6).

**Testes**: `apps/web/test/report.test.ts` (19): totais do relatório = totais calculados de forma independente; grupos somam o total; ordenação; PK nunca apresentado como oficial; filtros; nome do ficheiro; pacote xlsx completo com CRC válidos, quantidades por linha, fórmulas e valores do resumo, linha "sem estrada", texto que parece fórmula; ZIP (CRC-32 de referência); PDF com tabela xref e comprimentos de stream corretos, identificação e totais presentes, várias páginas com rodapé, relatório vazio, metadados UTF-16, codificação e cortes de texto. Total 227/227.

**Recálculo da percentagem**: Etapa 9 0 → 85 %. Total ≈ 79 %.

**Pendente**: validar o modelo de relatório com o cliente (o plano pede "validar modelos de relatório"); áreas por tipo de sinalização (precisa do catálogo de sinalização); mapa com imagem de fundo (exigiria rever termos das fontes); CSV/KML se forem pedidos.

## 15. Registo — 2.ª ronda de observações (telemóvel/tablet) → v0.9.0 (2026-12-12)

**Pedido**: (1) botão Apagar ao lado de Desfazer/Refazer; (2) medição por pontos: o 2.º toque conclui e a linha segue a estrada (curvas, rotundas); (3) opções numa barra flutuante lateral, simples, que mostra tudo quando acionada; (4) uso confortável em telemóvel e tablet.

**Feito**
- **Apagar** (⌫) no painel de desenho: apaga o vértice selecionado ou, sem seleção, o último ponto (também Delete/Backspace). Desfazer/Refazer mantêm-se.
- **2 pontos pela estrada**: motor próprio `packages/geo/src/roadRoute.ts` — grafo da Rede Rodoviária Nacional (extremos, vértices partilhados, entroncamentos em "T" e extremos a < 3 m ligados) e caminho mais curto (Dijkstra) entre os pontos encaixados no eixo (≤ 40 m). Corre num **Web Worker** (`roadWorker.ts`, ~1,4 s a preparar a rede, sem congelar o ecrã; cada caminho em milissegundos). Sem serviços externos (funciona sem rede).
  - Guardado como **Linha** "Pela estrada N (EN… → …)", com nota da origem e do afastamento ao eixo (pode ser editada como qualquer linha). Não foi preciso migração: o tipo `distancia` continua a ser só de 2 pontos em linha reta.
  - Se não for possível (ponto a > 40 m de uma estrada nacional, sem ligação, pontos coincidentes ou rede indisponível) → guarda **em linha reta** e **avisa o motivo** (nunca em silêncio).
  - Opção "Pela estrada / Linha reta" no painel (guardada como preferência).
  - Limitações (indicadas na nota): só a rede nacional (sem ruas municipais); não considera sentidos de trânsito.
- **Barra flutuante** (`components/MapRail.tsx`) à direita: Medir (menu com todas as ferramentas), GPS, PK, aproximar/afastar e repor o norte (só com o mapa rodado). Substitui a barra de ferramentas do topo, o botão "Registar referência PK" e os controlos de zoom do MapLibre.
- **Toque**: botões ≥ 44–48 px em ecrãs táteis (`pointer-coarse`), painel de desenho sempre em baixo, painel do GPS ao lado da barra.

**Testes**: 244/244 (+12: caminho pela estrada — curva, mudança de estrada, cruzamento a meio de linha, rotunda, "T", extremos próximos, fora da rede, sem ligação, pontos coincidentes; decisão do que gravar — linha pela estrada vs reta com aviso). Verificado com a RRN real (ex.: EN13 8,1 km em reta → 8,3 km pela estrada) e no navegador em 375×812 e 768×1024, sem erros na consola.

**Pendente**: confirmar no telemóvel/tablet (GUIA_TESTES 6.0b–6.0e).

## 16. Registo — PK nas estradas: marcos do OpenStreetMap (não oficial) → v0.10.0 (2026-12-12)

**Pedido**: fazer os PK aparecerem nas estradas; procurar ferramentas e aplicações com PK georreferenciados.

**Pesquisa** (detalhe em INTEGRACOES §5, §6 e §11): nenhum dado aberto oficial tem PK (5 conjuntos da IP no dados.gov.pt, WFS INSPIRE de autoestradas, ANSR); o IPKm não tem API (sem scraping). A única fonte aberta com PK georreferenciados é o OpenStreetMap (`highway=milestone`, ODbL), adotada como **não oficial**. Pedido formal à IP redigido: `docs/PEDIDO_IP_PK.md` (envio pelo responsável).

**Feito**
- `scripts/build-osm-pk.mjs` (`npm run data:osm-pk`): uma consulta Overpass → `apps/web/public/data/osm-pk.json` (76 KB, 1 624 marcos). A aplicação nunca consulta a Overpass.
- Motor de PK: nova fonte calibrada com `calibrateReferences` (mesma validação das referências observadas; classificação `nao-oficial`; sem extrapolação). Prioridade: oficial > observado > manual > não oficial.
- Mapa: marcas de 100 m com "(não oficial)", atribuição ODbL no rodapé; cartão com "Interpolado entre marcos do OpenStreetMap (não oficial, aproximado)", qualidade do troço e marcos que o delimitam; opção para ligar/desligar (Camadas → PK), guardada como preferência.
- Resultado com dados reais: 722 marcos usados, ≈ 1 436 km com PK em 49 estradas (A1, A4, A22, A25, A17, A29…).

**Testes**: 249/249 (+5: normalização das tags OSM, classificação não oficial e fonte, troço e qualidade, sem extrapolação, prioridade das referências observadas, fonte desligada). Verificado no navegador: A22 16+300 e pesquisa "A1 100+250".

**Limitações**: cobertura sobretudo em autoestradas; troços longos entre marcos (ex.: A1 61+100–199+000) aparecem como "Razoável"; marcos rejeitados (duplicados nos dois sentidos, longe do eixo da RRN) não entram.

**Pendente**: resposta da IP; atualizar `osm-pk.json` periodicamente; confirmar no telemóvel (GUIA_TESTES 3.5–3.6).
**Atualização v0.10.1 (2026-12-12)** — pedido: "manter a opção de adicionar PK manualmente; basta atualizar um PK e a ferramenta recalcula todos os possíveis". As referências registadas (botão PK, já existente) entram também na calibração dos marcos OSM: uma única referência substitui o marco OSM do mesmo quilómetro (< 500 m de PK) e prolonga o troço até ela, sem extrapolar. O cartão indica quando o troço termina numa referência registada (◆). Os marcos OSM não são editados. Testes: 252/252 (+3: prolongar, corrigir, referência rejeitada ignorada).
## 17. Registo — Fecho desta fase → v0.11.0 (2026-12-12)

**Pedido**: "vou adicionar o PK quando estiver em campo; por agora, finalize o projeto". Fechado tudo o que não depende de testes de campo nem de decisões/dados do cliente.

**Feito**
- **Mudar o nome de projetos** (Etapa 5): botão "Nome" na lista de projetos. Só o dono (ou qualquer um se o projeto só existe no dispositivo); o "Projeto local" mantém o nome. Chega aos outros membros na sincronização (sem migração: usa o `sync_push` existente).
- **Cópias de segurança** (Etapa 4): `.github/workflows/backup.yml` + `db/backup/` — ensaio diário de cópia e restauro numa base vazia com comparação de contagens (**aprovado no GitHub Actions**: 18 tabelas, contagens iguais); pedido diário contra a pausa do Supabase (testado: 200); cópia real cifrada (AES-256, 30 dias) que se ativa com 2 segredos. Ver [COPIAS_SEGURANCA.md](COPIAS_SEGURANCA.md).
- **Documento de entrega**: [ENTREGA.md](ENTREGA.md) — o que está feito, como usar no terreno, manutenção e o que falta (com quem decide).

**Testes**: 254/254 (+2: mudar o nome com RLS real; dados de ensaio da cópia). Ensaio de restauro aprovado no CI.

**Recálculo da percentagem**: Etapa 4 0 → 70 %; Etapa 5 80 → 85 %. Total ≈ 86 %.

**Pendente**: ver ENTREGA.md §4.
## 18. Registo — Cartografia atualizada e notificações → v0.26.0 (2026-12-18)

| Melhoria | Estado |
|---|---|
| 01 Cartografia atualizada sem reinstalar | Publicada e a funcionar com dados reais. Falta o teste V29 no telemóvel |
| 02 Notificações de partilha | Código publicado. 0012 aplicada. Falta configurar o push e os testes V30 a V32 |

Detalhe: [AUDITORIA_PLATAFORMA](AUDITORIA_PLATAFORMA.md) §5.42 e §5.43, [INTEGRACOES](INTEGRACOES.md) §13, [NOTIFICACOES](NOTIFICACOES.md).

## 19. Registo — Eixos, PK e recalibração no terreno → v0.27.0 (2026-12-18)

| Etapa | Estado |
|---|---|
| A Auditoria e fontes | Concluída. Nenhuma fonte oficial aberta tem PK |
| B Importação e proveniência | Publicada. Falta testar com um ficheiro real de concessionária (V35) |
| C Mapa e identificação por GPS | Publicada. Falta a validação em estrada (V33) |
| D Confirmação, recalibração e histórico | Publicada. Falta a validação em estrada (V34) |
| E Sem rede e sincronização | Publicada. 0013 aplicada. Falta o teste V36 |

Decidido (2026-12-18): os conjuntos importados partilham-se só com os membros de um projeto, por escolha de quem importou (v0.28.0). 0014 aplicada; falta o teste V37.

Detalhe: [AUDITORIA_PLATAFORMA](AUDITORIA_PLATAFORMA.md) §5.45 e [INTEGRACOES](INTEGRACOES.md) §14 e §15.

## 20. Registo — Mais PK com os mesmos marcos → v0.29.0 (2026-12-18)

PK em ≈ 1 665 km e 76 estradas, sempre como fonte não oficial. Detalhe: [AUDITORIA_PLATAFORMA](AUDITORIA_PLATAFORMA.md) §5.47.

## 21. Registo — Imagem aérea de 2025 → v0.30.0 (2026-12-18)

Detalhe: [AUDITORIA_PLATAFORMA](AUDITORIA_PLATAFORMA.md) §5.48 e [INTEGRACOES](INTEGRACOES.md) §0.

## 22. Registo — Traçados atualizados das estradas → v0.31.0 (2026-12-18)

Detalhe: [AUDITORIA_PLATAFORMA](AUDITORIA_PLATAFORMA.md) §5.49 e [INTEGRACOES](INTEGRACOES.md) §5.1.

## 23. Registo — Produção de sinalização horizontal → v0.32.0 (2026-12-18)

| Etapa | Estado |
|---|---|
| 2.1 Catálogo | Publicado. Desenhos à escala incluídos (v0.33.0). Faltam os códigos das tracejadas |
| 2.2 Folha de medições | Publicada |
| 2.3 Diário de produção | Publicado |
| 2.4 Validação e revisões | Publicada. 0015 e 0016 aplicadas; falta a prova com contas reais |
| 2.5 Painel | Publicado |
| 2.6 PDF e Excel | Publicados |

Detalhe: [PRODUCAO_SINALIZACAO](PRODUCAO_SINALIZACAO.md) e [AUDITORIA_PLATAFORMA](AUDITORIA_PLATAFORMA.md) §5.50.

## 24. Registo — Medições integradas em Pinturas → v0.34.0 (2026-12-19)

| Etapa | Estado |
|---|---|
| Escolher a marcação em Medir, confirmar e adicionar | Feito. Falta V42 e V43 |
| Pinturas → Medições e Folha de Medição | Feito |
| Pinturas → Registo Diário | Feito. Falta V44 |
| Sincronização dos campos novos | Testada com as migrações reais. Falta V45 |

Detalhe: [PRODUCAO_SINALIZACAO](PRODUCAO_SINALIZACAO.md) e [AUDITORIA_PLATAFORMA](AUDITORIA_PLATAFORMA.md) §5.51.

## 25. Registo — Eixo e guias → v0.35.0 (2026-12-19)

Feito: escolha Eixo / Guias nas linhas, guias × 2. Falta V46. Detalhe: [PRODUCAO_SINALIZACAO](PRODUCAO_SINALIZACAO.md).

## 26. Registo — Eixo e guias em Linha e 2 pontos → v0.36.0 (2026-12-19)

Feito. Falta V47. Detalhe: [PRODUCAO_SINALIZACAO](PRODUCAO_SINALIZACAO.md).

## 27. Registo — Tipo do eixo a mudar durante o percurso → v0.37.0 (2026-12-19)

Feito e testado com GPS simulado. Falta V48, no carro. Detalhe: [PRODUCAO_SINALIZACAO](PRODUCAO_SINALIZACAO.md).

## 28. Registo — Folha de medições no modelo da empresa → v0.38.0 (2026-12-19)

Feito. Falta fazer a V49. Detalhe: [PRODUCAO_SINALIZACAO](PRODUCAO_SINALIZACAO.md).

v0.38.1: bandas cromáticas a dobrar. 0017 e 0018 aplicadas pelo utilizador (2026-12-19).

v0.39.0: Linha, 2 pontos e Área entram sozinhas na folha de medições. Feito; falta a V50 no telemóvel.

v0.39.1: a ferramenta Linha também segue a estrada. Feito; falta a V51 no telemóvel.

v0.39.2: fatores por largura e traço/espaço nos tipos que a folha da empresa não tem. 0019 aplicada pelo utilizador (2026-12-20). Falta a V52.

v0.40.0: passadeiras e barras de paragem por quantidade × comprimento × 0,50 m, sem migração (substitui as opções das v0.39.3 e v0.39.4; a 0020 deixou de ser precisa). Falta a V53 no telemóvel.

v0.40.1: só a imagem DGT 2025 e sem linhas de estradas por cima da fotografia ao aproximar. Feito; falta a V54 no telemóvel.

v0.40.2: faixa vazia no fundo do ecrã do iPhone reduzida à parte que é do iOS. Feito; falta a V55 no iPhone.

v0.41.0: Guias, LBC e LBT como categorias independentes ao medir; as guias não são LBC. Feito; falta a V56 no telemóvel.

v0.42.0: Linha sempre à mão, sem seguir o GPS; "Ajustar à estrada"; caixa curta na Linha e só "Adicionar ponto"/"Ponto final" no 2 pontos. Feito; falta a V57 no telemóvel.

v0.43.0: o dono da empreitada valida os registos (assume todas as funções ao decidir, com confirmação da base central). Feito; falta a V58 com a conta real.

v0.44.0: aviso (sino, tempo real e notificação do sistema) quando um registo fica à espera de quem o valida; migração 0021 (aplicada no Supabase em 2026-12-21). Feito; falta a V59 no telemóvel.

v0.45.0: medições avulsas (Projeto local) apagadas com um só toque, com Desfazer; cada projeto mostra só as suas medições e desenhos (medição por acabar e percurso GPS não passam de projeto; Pinturas muda o projeto do mapa). Sem migração. Feito; falta a V60 no telemóvel.

v0.46.0: corrigidos os 11 erros da análise geral (percurso GPS, sincronização, toque duplo, duas contas, cópia de segurança, sessão, folha que acompanha o mapa, falhas isoladas, rede fraca, nomes repetidos, áreas cruzadas) e os fatores do catálogo que vem na aplicação. Sem migração. Feito; falta a V61 no telemóvel.

v0.47.0: "Apagar todas" as medições avulsas no fim das duas listas (mapa e Pinturas), com os desenhos e a folha por submeter; ecrã de erro com "Recarregar"; botões do topo com 44 pontos; listas longas por partes. Sem migração. Feito; falta a V62 no telemóvel.

v0.48.0: em "Outras marcações" a área contornada mostra o desenho da marcação escolhida (Yellow Box quadriculada a amarelo, raias oblíquas), à escala, ao marcar e depois de guardada. Sem migração. Feito; falta a V63 no telemóvel.

v0.49.0: menu Medir simplificado. Ficam "Eixo + guias em percurso" e as formas de medir; o tipo de linha e a espessura, ou a marcação, escolhem-se depois, num só ecrã. Sem migração. Feito; falta a V64 no telemóvel.

v0.50.0: Documentos do projeto, com a lista de preços unitários (LPU, Excel ou PDF) e o auto de medições preenchido pelas medições. Precisa da migração 0022 para chegar aos outros aparelhos; sem ela fica só no aparelho. Feito; faltam a 0022 no Supabase, a V65 no telemóvel e uma LPU verdadeira para afinar a leitura.

v0.51.0: cargos da empresa (administrador, coordenador, utilizador), lista e auto para todos os membros do projeto (preços só para administradores e coordenadores) e memória de cálculo do projeto. Precisa da migração 0023, depois da 0022, e de definir o administrador. Feito; faltam as duas migrações no Supabase e a V66.

v0.51.1: o telemóvel do administrador só descarrega fotografias e percursos GPS das obras que abrir, com a obra aberta sempre primeiro; as fotografias de colegas aparecem assim que chegam. Sem migração. 0022 e 0023 aplicadas no Supabase (2026-12-23). Feito; falta a V66 com contas reais.

v0.52.0: o administrador adiciona pessoas na aplicação (Pessoas e cargos → Adicionar pessoa), com palavra-passe provisória, e cada pessoa muda a sua palavra-passe. Precisa da função "criar-conta" no Supabase (guia, §0.23); sem ela o botão explica o que falta. Sem migração. Feito; faltam a instalação da função e a V67.
