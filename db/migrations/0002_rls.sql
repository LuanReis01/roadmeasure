-- RoadMeasure — 0002: permissões (Row Level Security)
--
-- * anon (sem sessão): sem acesso nenhum.
-- * authenticated: só vê os projetos de que é membro; escreve se for dono/editor; leitor só lê.
-- * Estradas, referências PK e dados PK importados: leitura para toda a equipa (decisão D2).
--   Uma referência só é alterada pelo autor ou por um validador.
-- * Não há eliminação física de dados (nenhum privilégio/política de DELETE, exceto remover
--   um membro de um projeto, que não apaga dados).
-- * auth.uid() é a função do Supabase (id do utilizador do JWT). Num PostgreSQL próprio criar uma
--   função equivalente que leia o JWT (ver db/test/supabase-shim.sql).

-- ─────────────────────────────── funções auxiliares ───────────────────────────────
-- security definer: leem project_members sem recursão de políticas; search_path fixo.
create function rm.role_in(p uuid) returns rm.member_role
language sql stable security definer set search_path = rm, pg_temp as $$
  select role from rm.project_members where project_id = p and user_id = auth.uid()
$$;

create function rm.can_read(p uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select rm.role_in(p) is not null
$$;

create function rm.can_write(p uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(rm.role_in(p) in ('dono', 'editor'), false)
$$;

create function rm.is_owner(p uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(rm.role_in(p) = 'dono', false)
$$;

create function rm.is_validator() returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce((select validador from rm.profiles where id = auth.uid()), false)
$$;

create function rm.shares_project(other uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select exists (
    select 1 from rm.project_members a join rm.project_members b using (project_id)
    where a.user_id = auth.uid() and b.user_id = other
  )
$$;

-- ─────────────────────────────── ativar RLS em todas as tabelas ───────────────────────────────
alter table rm.profiles        enable row level security;
alter table rm.projects        enable row level security;
alter table rm.project_members enable row level security;
alter table rm.roads           enable row level security;
alter table rm.road_axes       enable row level security;
alter table rm.pk_refs         enable row level security;
alter table rm.pk_datasets     enable row level security;
alter table rm.pk_markers      enable row level security;
alter table rm.pk_axes         enable row level security;
alter table rm.sign_catalog    enable row level security;
alter table rm.measurements    enable row level security;
alter table rm.gps_tracks      enable row level security;
alter table rm.files           enable row level security;
alter table rm.reports         enable row level security;
alter table rm.history         enable row level security;
alter table rm.change_log      enable row level security;
alter table rm.sync_ops        enable row level security;

-- ─────────────────────────────── políticas ───────────────────────────────
-- perfis: o próprio e os colegas de projeto
create policy perfis_ler on rm.profiles for select to authenticated
  using (id = auth.uid() or rm.shares_project(id));
create policy perfis_alterar on rm.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- projetos
create policy projetos_ler on rm.projects for select to authenticated using (rm.can_read(id));
create policy projetos_criar on rm.projects for insert to authenticated with check (owner_id = auth.uid());
create policy projetos_alterar on rm.projects for update to authenticated using (rm.is_owner(id)) with check (rm.is_owner(id));

-- membros
create policy membros_ler on rm.project_members for select to authenticated using (rm.can_read(project_id));
create policy membros_criar on rm.project_members for insert to authenticated with check (rm.is_owner(project_id));
create policy membros_alterar on rm.project_members for update to authenticated using (rm.is_owner(project_id)) with check (rm.is_owner(project_id));
create policy membros_remover on rm.project_members for delete to authenticated using (rm.is_owner(project_id) and user_id <> auth.uid());

-- estradas, catálogo: leitura para todos os autenticados; escrita só pela administração (sem política)
create policy estradas_ler on rm.roads for select to authenticated using (true);
create policy eixos_ler on rm.road_axes for select to authenticated using (true);
create policy catalogo_ler on rm.sign_catalog for select to authenticated using (true);

-- referências PK (partilhadas pela equipa)
create policy refs_ler on rm.pk_refs for select to authenticated using (true);
create policy refs_criar on rm.pk_refs for insert to authenticated with check (user_id = auth.uid());
create policy refs_alterar on rm.pk_refs for update to authenticated
  using (user_id = auth.uid() or rm.is_validator()) with check (user_id = auth.uid() or rm.is_validator());

-- dados PK importados
create policy ds_ler on rm.pk_datasets for select to authenticated using (true);
create policy ds_criar on rm.pk_datasets for insert to authenticated with check (imported_by = auth.uid());
create policy mk_ler on rm.pk_markers for select to authenticated using (true);
create policy mk_criar on rm.pk_markers for insert to authenticated
  with check (exists (select 1 from rm.pk_datasets d where d.id = dataset_id and d.imported_by = auth.uid()));
create policy ax_ler on rm.pk_axes for select to authenticated using (true);
create policy ax_criar on rm.pk_axes for insert to authenticated
  with check (exists (select 1 from rm.pk_datasets d where d.id = dataset_id and d.imported_by = auth.uid()));

-- medições, percursos, ficheiros: por projeto
create policy med_ler on rm.measurements for select to authenticated using (rm.can_read(project_id));
create policy med_criar on rm.measurements for insert to authenticated with check (rm.can_write(project_id) and created_by = auth.uid());
create policy med_alterar on rm.measurements for update to authenticated using (rm.can_write(project_id)) with check (rm.can_write(project_id));

create policy trk_ler on rm.gps_tracks for select to authenticated using (rm.can_read(project_id));
create policy trk_criar on rm.gps_tracks for insert to authenticated with check (rm.can_write(project_id) and created_by = auth.uid());
create policy trk_alterar on rm.gps_tracks for update to authenticated using (rm.can_write(project_id)) with check (rm.can_write(project_id));

create policy fic_ler on rm.files for select to authenticated using (rm.can_read(project_id));
create policy fic_criar on rm.files for insert to authenticated with check (rm.can_write(project_id) and created_by = auth.uid());
create policy fic_alterar on rm.files for update to authenticated using (rm.can_write(project_id)) with check (rm.can_write(project_id));

-- relatórios: qualquer membro (incluindo leitor) pode gerar
create policy rel_ler on rm.reports for select to authenticated using (rm.can_read(project_id));
create policy rel_criar on rm.reports for insert to authenticated with check (rm.can_read(project_id) and user_id = auth.uid());

-- histórico e registo de alterações: leitura do que o utilizador pode ver; escrita só por gatilhos
create policy hist_ler on rm.history for select to authenticated using (project_id is null or rm.can_read(project_id));
create policy log_ler on rm.change_log for select to authenticated using (project_id is null or rm.can_read(project_id));

-- operações de sincronização: cada utilizador só as suas
create policy ops_ler on rm.sync_ops for select to authenticated using (user_id = auth.uid());
create policy ops_criar on rm.sync_ops for insert to authenticated with check (user_id = auth.uid());

-- ─────────────────────────────── privilégios ───────────────────────────────
revoke all on all tables in schema rm from public;
revoke all on all functions in schema rm from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema rm from anon';
  end if;
end $$;

grant usage on schema rm to authenticated;
grant select on all tables in schema rm to authenticated;
grant usage on all sequences in schema rm to authenticated;
grant execute on function rm.role_in(uuid), rm.can_read(uuid), rm.can_write(uuid), rm.is_owner(uuid), rm.is_validator(), rm.shares_project(uuid) to authenticated;

grant update (nome) on rm.profiles to authenticated;           -- não pode promover-se a validador
grant insert, update on rm.projects to authenticated;
grant insert, update, delete on rm.project_members to authenticated;
grant insert, update on rm.pk_refs to authenticated;
grant insert on rm.pk_datasets, rm.pk_markers, rm.pk_axes to authenticated;
grant insert, update on rm.measurements to authenticated;
grant insert, update on rm.gps_tracks to authenticated;
grant insert, update on rm.files to authenticated;
grant insert on rm.reports to authenticated;
grant insert on rm.sync_ops to authenticated;
-- history e change_log: sem escrita direta (só os gatilhos de 0003)
