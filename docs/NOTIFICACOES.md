# RoadMeasure — Notificações de partilha de projetos (v0.26.0)

Quando alguém é adicionado a um projeto, recebe um aviso com o nome do projeto e de quem partilhou. Tocar no aviso abre o projeto e marca o aviso como lido.

**Desde a v0.44.0 (migração 0021):** quando um registo de produção chega a um passo de validação, recebe o aviso quem tem a função desse passo na empreitada; se ninguém a tiver, o dono. Tocar no aviso abre o registo em Pinturas. Quem acabou de validar não é avisado do passo seguinte. Fica no máximo um destes avisos por ler, por empreitada: o do registo mais recente (a lista "À minha espera", em Pinturas, mostra todos).

## 1. Como funciona

```
Dono adiciona a pessoa → base central (Supabase), gatilho da migração 0012
        ├─ 1. guarda o aviso em rm.notifications ......... central (sino), com histórico
        ├─ 2. Supabase Realtime .......................... aplicação aberta: aparece logo
        └─ 3. pg_net → Cloudflare (/api/push) → navegador . aplicação fechada: notificação do sistema
```

O aviso guardado na base (1) é o que conta: quem estiver sem rede encontra-o ao abrir. O tempo real (2) e o push (3) são formas mais rápidas de chegar ao mesmo aviso. O identificador é o mesmo nos três, por isso não há duplicados.

| Peça | Onde |
|---|---|
| Tabelas, gatilho, permissões, funções | `db/migrations/0012_notificacoes.sql` |
| Aviso de registo à espera de validação | `db/migrations/0021_avisos_registos.sql` |
| Central, tempo real e push na aplicação | `apps/web/src/features/notify/` |
| Receção com a aplicação fechada | `apps/web/src/pwa/sw.ts` (`push`, `notificationclick`) |
| Serviço de envio (sem bibliotecas) | `apps/push/` |
| Criação das chaves | `apps/web/public/configurar-push.html` |

## 2. Configuração (só o administrador)

### Passo 1: migração 0012 (obrigatório) — aplicada em 2026-12-18
Supabase → **SQL Editor** → novo separador → colar `db/migrations/0012_notificacoes.sql` → **Run** → "Success".

Só com este passo já funcionam a central e o tempo real.

### Passo 1b: migração 0021 (aviso de registos à espera)
Supabase → **SQL Editor** → novo separador → colar `db/migrations/0021_avisos_registos.sql` → **Run** → "Success". Precisa da 0012 e da 0015.

### Passo 2: avisos com a aplicação fechada (opcional)
Abrir https://roadmeasure.engluanreis.workers.dev/configurar-push.html e seguir os passos no ecrã. A página cria as chaves no próprio navegador e tem botões para copiar:

| Valor | Onde fica | O que é |
|---|---|---|
| `VAPID_JWK` | Cloudflare → roadmeasure → Settings → Variables and Secrets, tipo **Secret** | Chave que identifica o RoadMeasure nos serviços de push |
| `PUSH_SECRET` | Idem | Segredo entre a base central e o Cloudflare |
| `select rm.configure_push(…)` | Supabase → SQL Editor | Guarda o endereço de envio e o segredo no Vault (cifrado) |

Estes valores nunca vão para o código, para o GitHub nem para o chat. Para os mudar, repete-se o passo 2 por inteiro. Cada aparelho volta a registar-se na próxima abertura da aplicação.

### Passo 3: em cada aparelho
Sino → **Ativar notificações neste aparelho** → aceitar → **Enviar um ensaio**.

## 3. Compatibilidade

| Aparelho | Com a aplicação aberta | Com a aplicação fechada |
|---|---|---|
| Android (Chrome, Edge, Firefox, Samsung Internet) | ✅ | ✅ Instalada ou no navegador |
| iPhone e iPad | ✅ | ✅ Só com iOS/iPadOS 16.4 ou mais recente **e** a aplicação instalada no ecrã principal e aberta pelo ícone. Regra da Apple ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)) |
| Windows (Chrome, Edge, Firefox) | ✅ | ✅ Com o navegador em execução (pode estar em segundo plano) |
| macOS (Safari 16 ou mais recente, Chrome, Edge, Firefox) | ✅ | ✅ No Chrome, Edge e Firefox, com o navegador em execução |
| Endereço antigo (github.io) | ✅ | ❌ Não tem serviço de envio: usar o endereço novo |

Os modos de poupança de bateria, "Não incomodar" e Concentração podem atrasar ou esconder a notificação do sistema. O aviso fica sempre na central.

## 4. Segurança

- O aviso é criado pela base de dados, não pela aplicação. Ninguém consegue criar, alterar ou apagar avisos pela API.
- Cada pessoa só lê os seus avisos. Se perder o acesso ao projeto, o nome do projeto e de quem partilhou deixam de ser devolvidos.
- Um aviso **não dá acesso**. Ao abrir, a lista de projetos vem do servidor e só entra quem é membro.
- Só o dono pode adicionar pessoas (regra da 0004, mantida). O gatilho também funcionaria com editores, se um dia essa permissão for alargada.
- Os endereços dos aparelhos não são legíveis pela API. O Cloudflare não tem acesso à base, não guarda nada e só contacta os serviços da Google, Apple, Microsoft e Mozilla. O conteúdo segue cifrado até ao aparelho (RFC 8291).
- Ao sair da conta, o aparelho deixa de receber avisos dela.
- A chave `service_role` não é usada em lado nenhum.

## 5. Custos e limites

Tudo nos planos gratuitos, sem cartão: Supabase Realtime (200 ligações em simultâneo, 2 milhões de mensagens por mês), Cloudflare Workers (100 000 pedidos por dia; um envio gasta um) e serviços de push dos navegadores (gratuitos). Cada pessoa pode ter até 10 aparelhos. Os que não são usados há 90 dias são retirados.

## 6. Se algo falhar

| Sinal | Causa provável |
|---|---|
| "As notificações ainda não estão ativas na base central" | Falta a migração 0012 |
| "Neste endereço, os avisos aparecem só com a aplicação aberta" | Falta o segredo `VAPID_JWK` no Cloudflare, ou está no endereço antigo |
| Ensaio: "Falta configurar o envio na base central" | Falta o `configure_push` no Supabase, ou a extensão `pg_net` |
| Ensaio enviado, mas nada aparece | Notificações bloqueadas no sistema, ou `PUSH_SECRET` diferente nos dois lados |

Para ver a resposta do Cloudflare aos últimos envios, no SQL Editor:

```sql
select l.at, r.status_code, left(r.content, 80) as resposta
from rm.push_log l left join net._http_response r on r.id = l.request_id
order by l.at desc limit 10;
```

200 é normal. 401 quer dizer segredo diferente; 503, segredos em falta no Cloudflare.

## 7. O que foi e não foi testado

- **Com serviços reais:** envio pelo Worker (motor do Cloudflare, local) através do serviço de push da Microsoft até um Edge isolado no Windows. Chegou, e o envio repetido não criou uma segunda notificação.
- **Automático:** migração 0012 em PostgreSQL, permissões, cifra igual ao exemplo da norma, central, tempo real e abertura do projeto (com servidor e WebSocket simulados).
- **Por confirmar:** a ligação Realtime e o `pg_net`/Vault no projeto Supabase verdadeiro (dependem da 0012), e o push em Android, iPhone, iPad e macOS. Testes V30 a V32 do [GUIA_TESTES](GUIA_TESTES.md).
