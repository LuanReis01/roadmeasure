-- RoadMeasure — 0012: notificações de partilha de projetos
--
-- Não é destrutiva e pode ser aplicada mais do que uma vez. Só acrescenta tabelas, funções e um gatilho;
-- nenhuma tabela, regra ou função existente é alterada.
--   * quando alguém é adicionado a um projeto, o SERVIDOR cria a notificação (seja qual for o caminho);
--   * cada pessoa só vê as suas, e o nome do projeto só enquanto tiver acesso a ele;
--   * receber uma notificação não dá acesso a nada: o acesso continua a ser só rm.project_members;
--   * envio push opcional (ver docs/NOTIFICACOES.md): sem configuração, nada é enviado e nada falha.

create table if not exists rm.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references rm.profiles (id) on delete cascade,
  kind        text not null check (kind in ('projeto-partilhado')),
  project_id  uuid not null references rm.projects (id),
  actor_id    uuid references rm.profiles (id),
  role        rm.member_role,
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index if not exists notifications_user on rm.notifications (user_id, created_at desc);
-- sem duplicados: no máximo uma por ler, por pessoa e projeto
create unique index if not exists notifications_por_ler on rm.notifications (user_id, project_id, kind) where read_at is null;

-- aparelhos que aceitaram push; ninguém lê esta tabela pela API
create table if not exists rm.push_subscriptions (
  endpoint     text primary key check (endpoint ~ '^https://' and length(endpoint) <= 2000),
  user_id      uuid not null references rm.profiles (id) on delete cascade,
  p256dh       text not null check (length(p256dh) between 80 and 100),
  auth         text not null check (length(auth) between 16 and 40),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user on rm.push_subscriptions (user_id);

-- pedidos feitos ao serviço de envio (para retirar aparelhos que já não existem)
create table if not exists rm.push_log (
  request_id  bigint primary key,
  user_id     uuid not null,
  at          timestamptz not null default now()
);

alter table rm.notifications enable row level security;
alter table rm.push_subscriptions enable row level security;
alter table rm.push_log enable row level security;
revoke all on rm.notifications, rm.push_subscriptions, rm.push_log from public, anon, authenticated;
-- leitura direta só para o Supabase Realtime entregar o aviso à própria pessoa; alterar só pelas funções
grant select on rm.notifications to authenticated;
drop policy if exists notif_ler on rm.notifications;
create policy notif_ler on rm.notifications for select to authenticated using (user_id = auth.uid() and rm.can_read(project_id));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'rm' and tablename = 'notifications') then
    alter publication supabase_realtime add table rm.notifications;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
end $$;

-- ─────────────────────────────── envio push (opcional) ───────────────────────────────
-- Endereço e segredo do serviço de envio, guardados no Vault (cifrados). Só o administrador, no SQL Editor.
create or replace function rm.configure_push(p_url text, p_secret text) returns text
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  k text;
  v text;
  sid uuid;
begin
  if p_url !~ '^https://' or length(coalesce(p_secret, '')) < 32 then
    raise exception 'Endereço (https) ou segredo inválido.' using errcode = 'RM400';
  end if;
  for k, v in select * from (values ('rm_push_url', p_url), ('rm_push_secret', p_secret)) t loop
    execute 'select id from vault.secrets where name = $1' into sid using k;
    if sid is null then execute 'select vault.create_secret($1, $2)' using v, k;
    else execute 'select vault.update_secret($1, $2)' using sid, v;
    end if;
  end loop;
  return 'Envio de notificações configurado.';
end $$;

-- retira os aparelhos que o serviço de envio disse já não existirem, e os sem uso há 90 dias
create or replace function rm.push_cleanup() returns void
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  if to_regclass('net._http_response') is not null then
    execute $q$
      delete from rm.push_subscriptions s using (
        select jsonb_array_elements_text(case when r.content like '{%' then coalesce(r.content::jsonb -> 'expired', '[]') else '[]' end) as endpoint
        from rm.push_log l join net._http_response r on r.id = l.request_id where r.status_code = 200
      ) x where s.endpoint = x.endpoint $q$;
  end if;
  delete from rm.push_subscriptions where last_seen_at < now() - interval '90 days';
  delete from rm.push_log where at < now() - interval '1 day';
exception when others then
  raise warning 'limpeza de push: %', sqlerrm;
end $$;

-- Pede o envio. Nunca falha: partilhar o projeto não pode depender do serviço de envio.
create or replace function rm.push_send(p_user uuid, p_payload jsonb) returns text
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  url text;
  secret text;
  subs jsonb;
  req bigint;
begin
  perform rm.push_cleanup();
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return 'sem-configuracao'; end if;
  execute $q$select max(decrypted_secret) filter (where name = 'rm_push_url'), max(decrypted_secret) filter (where name = 'rm_push_secret')
             from vault.decrypted_secrets$q$ into url, secret;
  if url is null or secret is null then return 'sem-configuracao'; end if;
  select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)) into subs
  from rm.push_subscriptions where user_id = p_user;
  if subs is null then return 'sem-aparelhos'; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)' into req
    using url, jsonb_build_object('subscriptions', subs, 'payload', p_payload),
      jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || secret);
  insert into rm.push_log (request_id, user_id) values (req, p_user) on conflict do nothing;
  return 'enviado';
exception when others then
  raise warning 'envio push: %', sqlerrm;
  return 'erro';
end $$;

-- ─────────────────────────────── criação da notificação ───────────────────────────────
create or replace function rm.tg_member_notify() returns trigger
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  actor uuid := auth.uid();
  nid uuid;
  pname text;
begin
  if tg_op = 'DELETE' then
    -- deixou de ter acesso: o aviso por ler deixa de fazer sentido
    update rm.notifications set read_at = now() where user_id = old.user_id and project_id = old.project_id and read_at is null;
    return null;
  end if;
  -- quem cria o projeto entra como dono: não se avisa a si próprio
  if new.user_id = actor or new.role = 'dono' then return null; end if;
  select nome into pname from rm.projects where id = new.project_id and deleted_at is null;
  if pname is null then return null; end if;
  insert into rm.notifications (user_id, kind, project_id, actor_id, role)
    values (new.user_id, 'projeto-partilhado', new.project_id, (select id from rm.profiles where id = actor), new.role)
    on conflict (user_id, project_id, kind) where read_at is null do nothing
    returning id into nid;
  if nid is not null then
    perform rm.push_send(new.user_id, jsonb_build_object('id', nid, 'projectId', new.project_id,
      'title', 'Projeto partilhado consigo',
      'body', left(coalesce((select nome from rm.profiles where id = actor), 'O administrador'), 80) || ' partilhou o projeto "' || left(pname, 120) || '".'));
  end if;
  return null;
exception when others then
  -- o aviso é acessório: nunca impede partilhar ou retirar o acesso
  raise warning 'notificação de partilha: %', sqlerrm;
  return null;
end $$;
drop trigger if exists membro_notificar on rm.project_members;
create trigger membro_notificar after insert or delete on rm.project_members for each row execute function rm.tg_member_notify();

-- ─────────────────────────────── funções da aplicação ───────────────────────────────
-- Histórico (as 100 mais recentes). Sem acesso ao projeto, não devolve o nome nem o id dele.
create or replace function rm.my_notifications() returns jsonb
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x."createdAt" desc), '[]'::jsonb) from (
    select n.id, n.kind, case when a.ok then n.project_id end as "projectId", case when a.ok then p.nome end as "projectName",
      case when a.ok then pr.nome end as "actorName", case when a.ok then n.role end as role,
      n.created_at as "createdAt", n.read_at as "readAt"
    from rm.notifications n
    join rm.projects p on p.id = n.project_id
    left join rm.profiles pr on pr.id = n.actor_id
    cross join lateral (select rm.can_read(n.project_id) and p.deleted_at is null as ok) a
    where n.user_id = auth.uid()
    order by n.created_at desc limit 100) x
$$;

-- Marca como lida uma notificação da própria pessoa (ou todas, com null). Devolve quantas mudaram.
create or replace function rm.mark_notifications_read(p_id uuid default null) returns int
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  n int;
begin
  update rm.notifications set read_at = now() where user_id = auth.uid() and read_at is null and (p_id is null or id = p_id);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function rm.register_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  perform rm.push_cleanup();
  -- o mesmo aparelho com outra conta: passa para a conta atual (a anterior deixa de receber nele)
  insert into rm.push_subscriptions (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, last_seen_at = now();
  -- no máximo 10 aparelhos por pessoa (ficam os usados há menos tempo)
  delete from rm.push_subscriptions where endpoint in (
    select endpoint from rm.push_subscriptions where user_id = auth.uid() order by last_seen_at desc, created_at desc offset 10);
end $$;

create or replace function rm.unregister_push(p_endpoint text) returns void
language sql security definer set search_path = rm, pg_temp as $$
  delete from rm.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid()
$$;

-- Notificação de ensaio, só para os aparelhos da própria pessoa (no máximo uma a cada 10 s)
create or replace function rm.test_push() returns text
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  if exists (select 1 from rm.push_log where user_id = auth.uid() and at > now() - interval '10 seconds') then return 'aguarde'; end if;
  return rm.push_send(auth.uid(), jsonb_build_object('title', 'RoadMeasure', 'body', 'As notificações estão a funcionar neste aparelho.'));
end $$;

revoke all on function rm.configure_push(text, text), rm.push_cleanup(), rm.push_send(uuid, jsonb), rm.tg_member_notify(), rm.my_notifications(),
  rm.mark_notifications_read(uuid), rm.register_push(text, text, text), rm.unregister_push(text), rm.test_push() from public, anon, authenticated;
grant execute on function rm.my_notifications(), rm.mark_notifications_read(uuid), rm.register_push(text, text, text),
  rm.unregister_push(text), rm.test_push() to authenticated;
