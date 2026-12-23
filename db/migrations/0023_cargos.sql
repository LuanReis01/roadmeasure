-- RoadMeasure — 0023: cargos da empresa (administrador, coordenador, utilizador)
--
-- Não é destrutiva e pode ser aplicada mais do que uma vez. Precisa da 0022.
--   * cada conta tem um só cargo, que vale em toda a empresa:
--       administrador  vê e gere todos os projetos e define os cargos;
--       coordenador    cria projetos e, nos projetos a que pertence, junta e retira pessoas, gere a lista de
--                      preços e o auto de medições e valida os registos;
--       utilizador     nos projetos a que pertence vê o mapa, mede e altera medições; vê o auto e a memória
--                      de cálculo só com quantidades, sem preços. Não cria projetos;
--   * NADA MUDA até haver um administrador: `select rm.set_admin('e-mail da conta');` (só no SQL Editor).
--     Nesse momento, quem já é dono de projetos fica coordenador, para continuar a poder geri-los;
--   * o "Projeto local" de cada pessoa (medições avulsas) continua a ser só dela, mesmo para o administrador,
--     até o partilhar;
--   * os papéis de cada projeto (dono, editor, leitor) não são alterados nem apagados: o cargo conta por cima.
--     "Só leitura" num projeto continua a ser só leitura (exceto para o administrador);
--   * quem não pode ver preços passa a receber a lista SEM preços (retirados aqui, não na aplicação).

do $$ begin
  if to_regclass('rm.project_docs') is null then raise exception 'Aplique primeiro a migração 0022 (documentos do projeto).'; end if;
end $$;

create table if not exists rm.company_roles (
  user_id     uuid primary key references rm.profiles (id),
  cargo       text not null check (cargo in ('administrador', 'coordenador', 'utilizador')),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references rm.profiles (id)
);

-- quem mudou o quê; só se acrescenta
create table if not exists rm.company_role_log (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references rm.profiles (id),
  from_cargo  text,
  to_cargo    text not null,
  by_user     uuid references rm.profiles (id),
  at          timestamptz not null default now()
);

-- "Projeto local" de cada pessoa: medições avulsas, ainda não partilhadas com ninguém
create table if not exists rm.personal_projects (
  project_id  uuid primary key references rm.projects (id)
);
insert into rm.personal_projects (project_id)
  select p.id from rm.projects p
  where p.nome = 'Projeto local' and not exists (select 1 from rm.project_members m where m.project_id = p.id and m.role <> 'dono')
  on conflict do nothing;

do $$
declare t text;
begin
  drop trigger if exists append_only on rm.company_role_log;
  create trigger append_only before update or delete on rm.company_role_log for each row execute function rm.tg_prod_append_only();
  foreach t in array array['company_roles', 'company_role_log', 'personal_projects'] loop
    execute format('alter table rm.%I enable row level security', t);
    execute format('revoke all on rm.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ─────────────────────────────── cargo e papel que contam ───────────────────────────────
-- null = os cargos ainda não estão em uso (ou não há sessão): valem as regras anteriores.
create or replace function rm.cargo_of(u uuid) returns text
language sql stable security definer set search_path = rm, pg_temp as $$
  select case when u is not null and exists (select 1 from rm.company_roles where cargo = 'administrador')
    then coalesce((select cargo from rm.company_roles where user_id = u), 'utilizador') end
$$;

-- Papel de uma pessoa num projeto, depois de contar com o cargo.
create or replace function rm.role_of(p uuid, u uuid) returns rm.member_role
language sql stable security definer set search_path = rm, pg_temp as $$
  select case
      when x.cargo is null then x.role
      when x.cargo = 'administrador' then
        case when x.role is not null or (exists (select 1 from rm.projects where id = p) and not exists (select 1 from rm.personal_projects where project_id = p)) then 'dono'::rm.member_role end
      -- quem deixou de ser coordenador continua nos projetos que criou, mas já não os gere
      when x.cargo = 'utilizador' and x.role = 'dono' and not exists (select 1 from rm.personal_projects where project_id = p) then 'editor'::rm.member_role
      else x.role end
  from (select rm.cargo_of(u) as cargo, (select role from rm.project_members where project_id = p and user_id = u) as role) x
$$;

-- As funções de sempre passam a contar com o cargo; can_read, can_write e is_owner usam esta.
create or replace function rm.role_in(p uuid) returns rm.member_role
language sql stable security definer set search_path = rm, pg_temp as $$
  select rm.role_of(p, auth.uid())
$$;

-- Gere as pessoas e as definições do projeto.
create or replace function rm.manages(p uuid, u uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(r = 'dono' or (r = 'editor' and rm.cargo_of(u) = 'coordenador'), false) from (select rm.role_of(p, u) as r) x
$$;

create or replace function rm.check_owner(p_project uuid) returns void
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null or not rm.manages(p_project, auth.uid()) then
    if rm.cargo_of(auth.uid()) is null then raise exception 'Só o dono do projeto pode gerir os membros.' using errcode = '42501'; end if;
    raise exception 'Só um administrador ou um coordenador deste projeto o pode fazer.' using errcode = '42501';
  end if;
end $$;

-- Os colegas de projeto; o administrador vê o nome de todos.
create or replace function rm.shares_project(other uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select exists (
    select 1 from rm.project_members a join rm.project_members b using (project_id)
    where a.user_id = auth.uid() and b.user_id = other
  ) or coalesce(rm.cargo_of(auth.uid()) = 'administrador', false)
$$;

-- ─────────────────────────────── criar e partilhar projetos ───────────────────────────────
-- Em gatilhos, para valer seja qual for o caminho (sincronização ou API direta).
create or replace function rm.tg_project_cargo() returns trigger
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  if tg_when = 'BEFORE' then
    if new.nome <> 'Projeto local' and rm.cargo_of(auth.uid()) = 'utilizador' then
      raise exception 'O seu cargo (Utilizador) não permite criar projetos. Peça a um administrador ou coordenador que o crie e o junte a ele.' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.nome = 'Projeto local' then insert into rm.personal_projects (project_id) values (new.id) on conflict do nothing; end if;
  return null;
end $$;
drop trigger if exists projeto_cargo on rm.projects;
create trigger projeto_cargo before insert on rm.projects for each row execute function rm.tg_project_cargo();
drop trigger if exists projeto_pessoal on rm.projects;
create trigger projeto_pessoal after insert on rm.projects for each row execute function rm.tg_project_cargo();

create or replace function rm.tg_member_cargo() returns trigger
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  if new.role <> 'dono' then
    if rm.cargo_of(auth.uid()) = 'utilizador' then
      raise exception 'O seu cargo (Utilizador) não permite juntar pessoas a projetos.' using errcode = '42501';
    end if;
    -- partilhado: deixa de ser só de quem o criou
    delete from rm.personal_projects where project_id = new.project_id;
  end if;
  return null;
end $$;
drop trigger if exists membro_cargo on rm.project_members;
create trigger membro_cargo after insert on rm.project_members for each row execute function rm.tg_member_cargo();

-- ─────────────────────────────── listas de projetos e de membros ───────────────────────────────
create or replace function rm.my_projects() returns jsonb
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.nome, 'description', p.descricao, 'survey', p.levantamento, 'ownerId', p.owner_id, 'role', x.role,
      'mine', p.owner_id = auth.uid(), 'manage', rm.manages(p.id, auth.uid()), 'prices', rm.sees_prices(p.id, auth.uid()),
      'rev', p.rev, 'addedAt', coalesce(m.added_at, p.created_at), 'deletedAt', p.deleted_at) order by p.nome), '[]'::jsonb)
  from rm.projects p
  left join rm.project_members m on m.project_id = p.id and m.user_id = auth.uid()
  cross join lateral (select case when m.user_id is not null or rm.cargo_of(auth.uid()) = 'administrador' then rm.role_in(p.id) end as role) x
  where x.role is not null
$$;

create or replace function rm.project_members_list(p_project uuid) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null or not rm.can_read(p_project) then
    raise exception 'Sem acesso a este projeto.' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', pr.nome, 'email', u.email, 'role', m.role, 'cargo', rm.cargo_of(m.user_id), 'addedAt', m.added_at)
      order by (m.role = 'dono') desc, pr.nome), '[]'::jsonb)
    from rm.project_members m
    join rm.profiles pr on pr.id = m.user_id
    left join auth.users u on u.id = m.user_id
    where m.project_id = p_project);
end $$;

-- ─────────────────────────────── gerir os cargos ───────────────────────────────
create or replace function rm.my_company() returns jsonb
language sql stable security definer set search_path = rm, pg_temp as $$
  select jsonb_build_object('cargo', rm.cargo_of(auth.uid()))
$$;

-- Contas da empresa: o administrador define os cargos; o coordenador escolhe quem junta aos projetos.
create or replace function rm.company_people() returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if coalesce(rm.cargo_of(auth.uid()), 'utilizador') = 'utilizador' then
    raise exception 'Só um administrador ou coordenador pode ver as contas da empresa.' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('userId', u.id, 'name', coalesce(pr.nome, u.email), 'email', u.email, 'cargo', rm.cargo_of(u.id),
      'projects', (select count(*) from rm.project_members m join rm.projects p on p.id = m.project_id
                   where m.user_id = u.id and p.deleted_at is null and not exists (select 1 from rm.personal_projects x where x.project_id = p.id)))
      order by lower(coalesce(pr.nome, u.email))), '[]'::jsonb)
    from auth.users u left join rm.profiles pr on pr.id = u.id);
end $$;

create or replace function rm.put_cargo(p_user uuid, p_cargo text) returns void
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  before text;
begin
  perform pg_advisory_xact_lock(hashtext('rm.company_roles'));
  if p_cargo is null or p_cargo not in ('administrador', 'coordenador', 'utilizador') then raise exception 'Cargo desconhecido.' using errcode = 'RM400'; end if;
  -- perfil (normalmente criado pelo gatilho rm_novo_utilizador)
  insert into rm.profiles (id, nome) select id, coalesce(email, 'utilizador') from auth.users where id = p_user on conflict (id) do nothing;
  if not exists (select 1 from rm.profiles where id = p_user) then raise exception 'Esta conta não existe.' using errcode = 'RM404'; end if;
  select cargo into before from rm.company_roles where user_id = p_user;
  if before is not distinct from p_cargo then return; end if;
  if before = 'administrador' and not exists (select 1 from rm.company_roles where cargo = 'administrador' and user_id <> p_user) then
    raise exception 'Tem de haver pelo menos um administrador. Escolha primeiro outro.' using errcode = 'RM400';
  end if;
  insert into rm.company_roles (user_id, cargo, updated_by) values (p_user, p_cargo, auth.uid())
    on conflict (user_id) do update set cargo = excluded.cargo, updated_at = now(), updated_by = excluded.updated_by;
  insert into rm.company_role_log (user_id, from_cargo, to_cargo, by_user) values (p_user, before, p_cargo, auth.uid());
end $$;

create or replace function rm.company_set_cargo(p_user uuid, p_cargo text) returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  if rm.cargo_of(auth.uid()) is distinct from 'administrador' then raise exception 'Só um administrador pode mudar os cargos.' using errcode = '42501'; end if;
  perform rm.put_cargo(p_user, p_cargo);
  return case when rm.cargo_of(auth.uid()) = 'administrador' then rm.company_people() else '[]'::jsonb end;
end $$;

-- Só no SQL Editor: o primeiro administrador (a partir daí os cargos estão em uso) ou mais um.
create or replace function rm.set_admin(p_email text) returns text
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  target uuid;
  first boolean := not exists (select 1 from rm.company_roles where cargo = 'administrador');
  o uuid;
  n int := 0;
begin
  select id into target from auth.users where lower(email) = lower(trim(coalesce(p_email, ''))) limit 1;
  if target is null then raise exception 'Não existe nenhuma conta com o e-mail "%".', trim(coalesce(p_email, '')) using errcode = 'RM404'; end if;
  if first then
    -- quem já é dono de projetos continua a poder geri-los
    for o in select distinct p.owner_id from rm.projects p
             where p.deleted_at is null and p.owner_id <> target and not exists (select 1 from rm.personal_projects x where x.project_id = p.id)
               and not exists (select 1 from rm.company_roles c where c.user_id = p.owner_id) loop
      perform rm.put_cargo(o, 'coordenador');
      n := n + 1;
    end loop;
  end if;
  perform rm.put_cargo(target, 'administrador');
  return 'Administrador definido.' || case when n > 0 then ' Contas que já tinham projetos e ficaram coordenadoras: ' || n || '.' else '' end;
end $$;

-- ─────────────────────────────── funções nos registos ───────────────────────────────
-- Administradores e coordenadores validam: ficam com as funções de escritório sem ser preciso atribuí-las.
-- O passo da fiscalização só é deles se ninguém o tiver.
create or replace function rm.validates(p_project uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(rm.cargo_of(p_user) in ('administrador', 'coordenador') and rm.role_of(p_project, p_user) in ('dono', 'editor'), false)
$$;

create or replace function rm.prod_funcs(p_project uuid, p_user uuid) returns text[]
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(array_agg(y.func order by y.o, y.func), '{}') from (
    select z.func, min(z.o) as o from (
      select f.func, 0 as o
        from rm.prod_functions f join rm.project_members m on m.project_id = f.project_id and m.user_id = f.user_id
        where f.project_id = p_project and f.user_id = p_user
      union all
      select e.func, e.o::int from unnest(array['responsavel_obra', 'direcao_producao', 'administrativo', 'encarregado', 'fiscalizacao']) with ordinality e(func, o)
        where rm.validates(p_project, p_user) and (e.func <> 'fiscalizacao' or not exists (
          select 1 from rm.prod_functions f join rm.project_members m on m.project_id = f.project_id and m.user_id = f.user_id
          where f.project_id = p_project and f.func = 'fiscalizacao'))
    ) z group by z.func
  ) y
$$;

-- Quem é avisado de um registo à espera: quem tem a função do passo; se ninguém a tiver, o dono ou os
-- coordenadores do projeto; se também não houver, os administradores.
create or replace function rm.prod_waiting_for(p_project uuid, p_func text) returns setof uuid
language sql stable security definer set search_path = rm, pg_temp as $$
  with assigned as (
    select m.user_id from rm.project_members m
      join rm.prod_functions f on f.project_id = m.project_id and f.user_id = m.user_id and f.func = p_func
      where m.project_id = p_project
  ), here as (
    select m.user_id from rm.project_members m
      where m.project_id = p_project and case when rm.cargo_of(m.user_id) is null then m.role = 'dono' else rm.validates(p_project, m.user_id) end
  )
  select user_id from assigned
  union select user_id from here where not exists (select 1 from assigned)
  union select c.user_id from rm.company_roles c
    where c.cargo = 'administrador' and rm.validates(p_project, c.user_id) and not exists (select 1 from assigned) and not exists (select 1 from here)
$$;

create or replace function rm.prod_settings_get(p_project uuid) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
declare
  s rm.prod_settings;
begin
  if auth.uid() is null or not rm.can_read(p_project) then raise exception 'Sem acesso a este projeto.' using errcode = '42501'; end if;
  select * into s from rm.prod_settings where project_id = p_project;
  return jsonb_build_object(
    'workflow', coalesce(s.workflow, '["encarregado", "responsavel_obra", "direcao_producao"]'::jsonb),
    'cliente', coalesce(s.cliente, ''), 'local', coalesce(s.local, ''), 'centroCusto', coalesce(s.centro_custo, ''),
    'me', auth.uid(), 'mine', to_jsonb(rm.prod_funcs(p_project, auth.uid())), 'manage', rm.manages(p_project, auth.uid()),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', p.nome, 'role', m.role, 'cargo', rm.cargo_of(m.user_id), 'funcs', rm.prod_funcs(p_project, m.user_id)) order by p.nome), '[]'::jsonb)
               from rm.project_members m join rm.profiles p on p.id = m.user_id where m.project_id = p_project));
end $$;

-- O catálogo: os gestores de sempre e os administradores.
create or replace function rm.is_catalog_manager() returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select exists (select 1 from rm.catalog_managers where user_id = auth.uid()) or coalesce(rm.cargo_of(auth.uid()) = 'administrador', false)
$$;

-- ─────────────────────────────── preços ───────────────────────────────
-- Com cargos: administradores e coordenadores. Sem cargos: a regra da 0022.
create or replace function rm.sees_prices(p_project uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select case when rm.cargo_of(p_user) is null then exists (
      select 1 from rm.project_members m
      where m.project_id = p_project and m.user_id = p_user
        and (m.role = 'dono' or rm.prod_funcs(p_project, p_user) && array['administrativo', 'responsavel_obra', 'direcao_producao']))
    else rm.cargo_of(p_user) in ('administrador', 'coordenador') and rm.role_of(p_project, p_user) is not null end
$$;

create or replace function rm.check_prices(p_project uuid, p_write boolean) returns void
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  if not rm.sees_prices(p_project, auth.uid()) then
    if rm.cargo_of(auth.uid()) is null then raise exception 'Os preços deste projeto só são vistos pelo dono e pela gestão.' using errcode = '42501'; end if;
    raise exception 'Os preços deste projeto só são vistos pelos administradores e coordenadores.' using errcode = '42501';
  end if;
  if p_write and not rm.can_write(p_project) then raise exception 'Só tem acesso de leitura a este projeto.' using errcode = '42501'; end if;
end $$;

-- A lista sem preços: só passam os campos indicados, para nada de novo escapar por engano.
create or replace function rm.lpu_without_prices(d jsonb) returns jsonb
language sql immutable set search_path = rm, pg_temp as $$
  select jsonb_build_object('v', d -> 'v', 'file', d -> 'file', 'importedAt', d -> 'importedAt', 'importedBy', d -> 'importedBy',
    'links', d -> 'links', 'ignored', d -> 'ignored', 'entries', d -> 'entries',
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i -> 'id', 'kind', i -> 'kind', 'code', i -> 'code', 'text', i -> 'text', 'unit', i -> 'unit', 'qty', i -> 'qty', 'price', null) order by n), '[]'::jsonb)
              from jsonb_array_elements(d -> 'items') with ordinality x(i, n)))
$$;

-- projects: onde vê os preços. readers: onde vê a lista sem preços.
-- p_have: {"projeto|chave": revisão}; negativa se a cópia que tem é sem preços (mudar de cargo troca a cópia).
create or replace function rm.project_docs_pull(p_have jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
declare
  me uuid := auth.uid();
  full_ids uuid[];
  plain_ids uuid[];
begin
  if me is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  select coalesce(array_agg(x.id) filter (where x.prices), '{}'), coalesce(array_agg(x.id) filter (where not x.prices), '{}') into full_ids, plain_ids
    from (select p.id, rm.sees_prices(p.id, me) as prices from rm.projects p
          where (exists (select 1 from rm.project_members m where m.project_id = p.id and m.user_id = me) or rm.cargo_of(me) = 'administrador') and rm.can_read(p.id)) x;
  return jsonb_build_object(
    'projects', to_jsonb(full_ids),
    'readers', to_jsonb(plain_ids),
    'docs', (select coalesce(jsonb_agg(case when d.project_id = any (full_ids) then rm.project_doc_json(d)
                else rm.project_doc_json(d) || jsonb_build_object('prices', false, 'data', rm.lpu_without_prices(d.data)) end order by d.updated_at), '[]'::jsonb)
             from rm.project_docs d
             where (d.project_id = any (full_ids) and (p_have ->> (d.project_id || '|' || d.key))::int is distinct from d.rev)
                or (d.project_id = any (plain_ids) and d.kind = 'lpu' and (p_have ->> (d.project_id || '|' || d.key))::int is distinct from -d.rev)));
end $$;

-- ─────────────────────────────── quem pode chamar ───────────────────────────────
revoke all on function rm.cargo_of(uuid), rm.role_of(uuid, uuid), rm.manages(uuid, uuid), rm.tg_project_cargo(), rm.tg_member_cargo(), rm.my_company(), rm.company_people(),
  rm.put_cargo(uuid, text), rm.company_set_cargo(uuid, text), rm.set_admin(text), rm.validates(uuid, uuid), rm.lpu_without_prices(jsonb) from public, anon, authenticated;
grant execute on function rm.my_company(), rm.company_people(), rm.company_set_cargo(uuid, text) to authenticated;
