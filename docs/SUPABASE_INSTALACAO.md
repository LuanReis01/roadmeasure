# RoadMeasure — Instalar a base central no Supabase (plano gratuito)

Data: 2026-12-12 · Etapa 3b. Os nomes dos menus do Supabase mudam com alguma frequência; se algum não corresponder, procurar a opção equivalente. Os passos 1–2 e 6 são do utilizador (criação de conta e convites); o resto pode ser feito em conjunto.
As migrações foram testadas numa base PostgreSQL 19 + PostGIS 3.7 local (PGlite) — ver §7.

### Estado da instalação real (2026-12-12)

| Passo | Estado |
|---|---|
| Organização "RoadMeasure" (plano Free) e projeto `roadmeasure` (West EU / Irlanda) | feito |
| Registo público de contas | **desligado** (só por convite) |
| Migrações 0001, 0002, 0003 | corridas sem erros (conteúdo verificado por SHA-256 antes de correr). PostgreSQL 17.12, PostGIS 3.3.7 |
| Verificação | 18 relações em `rm`, 0 tabelas sem RLS, 36 políticas, 19 gatilhos + gatilho em `auth.users`; anon sem acesso ao esquema nem a funções |
| Teste de funcionamento no servidor real (transação anulada no fim; base ficou vazia) | projeto e medição aplicados; repetição = duplicada; revisão antiga = conflito; RoadMeasure vs PostGIS = 0,000 mm; eliminação física recusada; utilizador de fora não vê nem altera; não se promove a validador |
| Esquema `rm` exposto (Integrations → Data API → Settings) | feito; pela API, sem sessão → "permission denied for schema rm" |
| Importação da RRN (§6) | **pendente** |
| Migração 0004 (partilha de projetos) | **feito** (2026-12-12, SHA-256 do conteúdo verificado antes de correr). O editor mostra o aviso "destructive operations" por causa das palavras `delete`/`revoke` dentro das funções — esperado |
| Migração 0005 (ficheiros das posições GPS) | **feito** (2026-12-12, SHA-256 verificado). Verificação: contentor `gps-percursos` privado, 10 MB, só `application/gzip`; 3 políticas (SELECT/INSERT/UPDATE), nenhuma de DELETE; funções novas sem acesso para `anon`, `log_member`/`check_owner` só internas |

Notas da instalação real:
- Ao correr a 0001 o editor avisa que as tabelas são criadas sem RLS: escolher **Run and enable RLS** (a 0002 liga-o de qualquer forma).
- Em *Data API → Settings* **não** usar "Exposed tables" / "Exposed functions" nem "Automatically expose new tables": dariam privilégios também a `anon`. Os privilégios certos já são dados pelas migrações (só `authenticated`).

## 1. Criar a conta e o projeto (utilizador)

1. Criar conta em supabase.com (pode ser com a conta GitHub).
2. **New project** → plano **Free** (não pede cartão). Região na UE (ex.: *West EU* ou *Central EU*).
3. Guardar a palavra-passe da base num gestor de palavras-passe. Não a enviar por chat nem a colocar em ficheiros do projeto.
4. Confirmar em *Organization → Billing* que o plano é **Free**. No plano gratuito não há cobrança automática: ao atingir um limite o serviço fica limitado, não é cobrado.

## 2. Autenticação (utilizador)

- *Authentication → Providers*: manter só **Email**.
- *Authentication → Sign In / Providers*: **desativar "Allow new users to sign up"**. As contas da equipa são criadas por convite (*Authentication → Users → Invite user*). Assim ninguém de fora cria conta — importante porque as referências PK e a RRN são visíveis para todos os utilizadores autenticados.

## 3. Criar o esquema (SQL Editor)

No *SQL Editor*, abrir cada ficheiro, colar o conteúdo e correr, **por esta ordem e uma única vez**:

| Ordem | Ficheiro | Conteúdo |
|---|---|---|
| 1 | [`db/migrations/0001_schema.sql`](../db/migrations/0001_schema.sql) | PostGIS, esquema `rm`, tabelas |
| 2 | [`db/migrations/0002_rls.sql`](../db/migrations/0002_rls.sql) | Permissões por linha (RLS) e privilégios |
| 3 | [`db/migrations/0003_sync.sql`](../db/migrations/0003_sync.sql) | Histórico, regras, `sync_push` / `sync_pull` |
| 4 | [`db/migrations/0004_partilha.sql`](../db/migrations/0004_partilha.sql) | Partilha de projetos: `my_projects`, `project_members_list`, `add_member`, `set_member_role`, `remove_member` (só o dono gere membros; cada alteração fica no histórico) |
| 5 | [`db/migrations/0005_ficheiros_gps.sql`](../db/migrations/0005_ficheiros_gps.sql) | Contentor **privado** `gps-percursos` no Storage (≤ 10 MB por ficheiro, só gzip): um ficheiro por percurso em `<projeto>/<percurso>.json.gz`; membros leem, dono/editor gravam, ninguém apaga pela API. Não usar a opção "Public bucket" |

**Não** correr `db/test/supabase-shim.sql` (só serve para testes locais; no Supabase isso já existe).

## 4. Expor o esquema à API

*Project Settings → Data API → Exposed schemas*: acrescentar **`rm`**. Sem isto a aplicação não consegue chamar `rm.sync_push` / `rm.sync_pull`.

## 5. Verificar (SQL Editor)

```sql
select extensions.postgis_lib_version();                                    -- 3.x
select count(*) from information_schema.tables where table_schema = 'rm';   -- 18 (17 tabelas + 1 vista)
select tablename, rowsecurity from pg_tables where schemaname = 'rm';       -- todas com rowsecurity = true
```

## 6. Importar a Rede Rodoviária Nacional

1. No computador: `npm run db:rrn-sql` → gera `db/seed/out/rrn-001.sql … rrn-014.sql` (≈ 1 MB cada; a pasta não vai para o Git).
2. No *SQL Editor*, correr as partes **por ordem** (a 1.ª cria as estradas). Cada parte é uma transação e pode ser repetida sem duplicar.
3. Verificar: `select count(*) from rm.roads;` → 1215 · `select count(*) from rm.road_axes;` → 4077.

A RRN é geometria pública da IP (CC-BY 4.0, atribuição obrigatória) e **não contém PK**.

## 7. Chaves e segurança

| Chave | Onde pode estar |
|---|---|
| URL do projeto + chave pública (*anon* / *publishable*) | Frontend (`.env`: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) — Etapa 5. É pública por natureza; a proteção é o RLS |
| Chave *service_role* / *secret* | **Nunca** no frontend, no Git ou em chat. Só em segredos do GitHub Actions (backup, Etapa 4) |
| Palavra-passe da base | Gestor de palavras-passe; segredo do GitHub Actions para o `pg_dump` |

O que as migrações garantem (todos verificados nos testes `db/test/db.test.ts`):

- sem sessão (*anon*) não há acesso a nada;
- um utilizador só vê os projetos de que é membro; o leitor não escreve; quem não é membro não vê nem altera;
- a mesma operação enviada duas vezes só é aplicada uma vez (`op_id`);
- alteração a partir de uma revisão antiga → **conflito** com a versão do servidor, nunca sobreposição;
- sem eliminação física (nem pela API nem pelo administrador, salvo manutenção explícita);
- histórico de todas as alterações escrito pelo servidor (quem, quando, o quê, motivo);
- referência PK "oficial" só por um validador e com entidade + referência da fonte;
- um utilizador não se pode promover a validador (feito pelo administrador: `update rm.profiles set validador = true where id = '…'`);
- comprimentos e áreas do RoadMeasure coincidem com o PostGIS (elipsoide WGS84) a menos de 1 mm.

## 8. Limites do plano gratuito (lembrete)

500 MB de base, 1 GB de ficheiros, 5 GB de tráfego, pausa ao fim de 7 dias sem atividade, **sem backups automáticos**. A cópia diária (`pg_dump`) e o pedido diário para evitar a pausa ficam na Etapa 4 (GitHub Actions). A RRN ocupa ≈ 20–30 MB com índices (estimativa).

## 9. Contas de utilizador (enquanto não há convites pela aplicação)

*Authentication → Users → Add user → Create new user*: email + palavra-passe, com **Auto Confirm User** ligado. A palavra-passe é escolhida pelo próprio utilizador (ou comunicada por um canal seguro) — nunca por chat. Depois, na aplicação: botão de estado no cabeçalho → **Entrar**.
Para tornar alguém validador de referências PK: `update rm.profiles set validador = true where id = (select id from auth.users where email = '…');`