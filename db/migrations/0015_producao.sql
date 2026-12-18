-- RoadMeasure — 0015: sinalização horizontal, folhas de medições, diário de produção e validação
--
-- Não é destrutiva e pode ser aplicada mais do que uma vez. Só acrescenta tabelas e funções;
-- nenhuma tabela, regra ou função existente é alterada e nenhum dado é apagado.
--   * catálogo de pintura versionado: cada alteração cria uma versão; as antigas nunca mudam;
--   * folhas e diários (rm.prod_docs) com a mesma estrutura de linhas; uma folha associa-se a diários
--     por uma ligação (rm.prod_links), sem copiar linhas;
--   * área efetiva = fator configurado × quantidade, com o fator da versão do catálogo da linha;
--   * funções por empreitada e passos de validação configuráveis pelo dono do projeto;
--   * submeter, validar, aprovar, devolver… só aqui no servidor, com registo de quem, quando e porquê;
--   * tudo fechado à API direta: só se lê e escreve pelas funções, que verificam as permissões.

create sequence if not exists rm.prod_seq;

-- ─────────────────────────────── catálogo ───────────────────────────────
create table if not exists rm.catalog_managers (
  user_id   uuid primary key references rm.profiles (id) on delete cascade,
  added_at  timestamptz not null default now(),
  added_by  uuid references rm.profiles (id)
);

-- ficheiros das imagens, pelo conteúdo (SHA-256): substituir uma imagem cria outra linha
create table if not exists rm.paint_images (
  hash        text primary key check (hash ~ '^[0-9a-f]{64}$'),
  mime        text not null check (mime in ('image/svg+xml', 'image/png')),
  data        text not null check (length(data) <= 800000),  -- base64 do ficheiro original
  png         text not null check (length(png) <= 800000),   -- base64 da versão PNG (Excel e PDF)
  width       int not null check (width between 1 and 4000),
  height      int not null check (height between 1 and 4000),
  origin      text not null check (origin in ('oficial', 'empresa')),
  source      text not null check (length(trim(source)) between 3 and 300),
  created_by  uuid references rm.profiles (id),
  created_at  timestamptz not null default now()
);

create table if not exists rm.paint_catalog (
  id          text primary key check (id ~ '^[a-z0-9][a-z0-9.-]{1,59}$'),
  version     int not null check (version >= 1),
  seq         bigint not null,
  data        jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references rm.profiles (id)
);

create table if not exists rm.paint_catalog_versions (
  id          text not null references rm.paint_catalog (id),
  version     int not null,
  data        jsonb not null,
  reason      text not null default '',
  created_at  timestamptz not null default now(),
  created_by  uuid references rm.profiles (id),
  primary key (id, version)
);

-- ─────────────────────────────── empreitadas ───────────────────────────────
create table if not exists rm.prod_settings (
  project_id    uuid primary key references rm.projects (id),
  workflow      jsonb not null default '["encarregado", "responsavel_obra", "direcao_producao"]',
  cliente       text not null default '' check (length(cliente) <= 200),
  local         text not null default '' check (length(local) <= 200),
  centro_custo  text not null default '' check (length(centro_custo) <= 100),
  updated_at    timestamptz not null default now(),
  updated_by    uuid references rm.profiles (id)
);

create table if not exists rm.prod_functions (
  project_id  uuid not null references rm.projects (id),
  user_id     uuid not null references rm.profiles (id) on delete cascade,
  func        text not null check (func in ('operador', 'chefe_equipa', 'encarregado', 'administrativo', 'responsavel_obra', 'direcao_producao', 'fiscalizacao')),
  added_at    timestamptz not null default now(),
  added_by    uuid references rm.profiles (id),
  primary key (project_id, user_id, func)
);

-- ─────────────────────────────── registos ───────────────────────────────
create table if not exists rm.prod_docs (
  id          uuid primary key,
  project_id  uuid not null references rm.projects (id),
  kind        text not null check (kind in ('folha', 'diario')),
  no          int not null,                         -- número atribuído pelo servidor, por empreitada e tipo
  doc_date    date not null,
  status      text not null default 'rascunho' check (status in ('rascunho', 'submetido', 'em-validacao', 'devolvido', 'validado', 'aprovado', 'rejeitado', 'cancelado')),
  version     int not null default 1,               -- sobe em cada revisão de um registo já fechado
  workflow    jsonb,                                -- passos em vigor quando foi submetido
  step        int,                                  -- passo à espera de decisão (0 = primeiro)
  rev         int not null default 1,
  seq         bigint not null,
  data        jsonb not null check (jsonb_typeof(data) = 'object' and length(data::text) <= 900000),
  created_by  uuid not null references rm.profiles (id),
  created_at  timestamptz not null default now(),
  updated_by  uuid not null references rm.profiles (id),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  unique (project_id, kind, no)
);
create index if not exists prod_docs_seq on rm.prod_docs (project_id, seq);

create table if not exists rm.prod_lines (
  id               uuid primary key,                -- uma linha pertence a um só registo
  doc_id           uuid not null references rm.prod_docs (id),
  element_id       text not null,
  catalog_version  int not null,
  mark_type        text not null check (mark_type in ('spray', 'manual')),
  unit             text not null check (unit in ('ml', 'm²', 'un')),
  factor           numeric check (factor > 0),      -- null = por confirmar (não se pode submeter)
  qty              numeric not null check (qty > 0),
  area_m2          numeric generated always as (factor * qty) stored,
  zone             text not null default '',
  foreign key (element_id, catalog_version) references rm.paint_catalog_versions (id, version)
);
create index if not exists prod_lines_doc on rm.prod_lines (doc_id);

create table if not exists rm.prod_links (
  diario_id  uuid not null references rm.prod_docs (id),
  folha_id   uuid not null references rm.prod_docs (id),
  primary key (diario_id, folha_id)
);
create index if not exists prod_links_folha on rm.prod_links (folha_id);

-- histórico: cada gravação e cada transição; só se acrescenta
create table if not exists rm.prod_revisions (
  doc_id   uuid not null references rm.prod_docs (id),
  rev      int not null,
  version  int not null,
  op_id    uuid not null unique,
  data     jsonb not null,
  user_id  uuid not null references rm.profiles (id),
  at       timestamptz not null default now(),
  reason   text not null default '',
  primary key (doc_id, rev)
);
create table if not exists rm.prod_events (
  id           uuid primary key default gen_random_uuid(),
  n            bigint generated always as identity,
  doc_id       uuid not null references rm.prod_docs (id),
  version      int not null,
  action       text not null,
  from_status  text,
  to_status    text not null,
  user_id      uuid not null references rm.profiles (id),
  func         text not null default '',
  at           timestamptz not null default now(),
  notes        text not null default '' check (length(notes) <= 2000),
  reason       text not null default '' check (length(reason) <= 2000)
);
create index if not exists prod_events_doc on rm.prod_events (doc_id, n);
-- cópia fechada do que foi aprovado (no diário, com as folhas associadas)
create table if not exists rm.prod_approvals (
  doc_id    uuid not null references rm.prod_docs (id),
  version   int not null,
  snapshot  jsonb not null,
  at        timestamptz not null default now(),
  user_id   uuid not null references rm.profiles (id),
  primary key (doc_id, version)
);

create or replace function rm.tg_prod_append_only() returns trigger
language plpgsql set search_path = rm, pg_temp as $$
begin
  raise exception 'O histórico não se altera nem se apaga.' using errcode = '42501';
end $$;
do $$
declare t text;
begin
  foreach t in array array['paint_catalog_versions', 'paint_images', 'prod_revisions', 'prod_events', 'prod_approvals'] loop
    execute format('drop trigger if exists append_only on rm.%I', t);
    execute format('create trigger append_only before update or delete on rm.%I for each row execute function rm.tg_prod_append_only()', t);
  end loop;
  foreach t in array array['catalog_managers', 'paint_images', 'paint_catalog', 'paint_catalog_versions', 'prod_settings', 'prod_functions', 'prod_docs', 'prod_lines', 'prod_links', 'prod_revisions', 'prod_events', 'prod_approvals'] loop
    execute format('alter table rm.%I enable row level security', t);
    execute format('revoke all on rm.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ─────────────────────────────── permissões ───────────────────────────────
create or replace function rm.is_catalog_manager() returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select exists (select 1 from rm.catalog_managers where user_id = auth.uid())
$$;

-- Dá ou retira a permissão de gerir o catálogo. Primeira vez: no SQL Editor; depois, também um gestor.
create or replace function rm.set_catalog_manager(p_email text, p_on boolean default true) returns text
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  target uuid;
begin
  if auth.uid() is not null and not rm.is_catalog_manager() then
    raise exception 'Só um gestor do catálogo pode dar esta permissão.' using errcode = '42501';
  end if;
  select id into target from auth.users where lower(email) = lower(trim(p_email));
  if target is null or not exists (select 1 from rm.profiles where id = target) then
    raise exception 'Não há conta com esse e-mail.' using errcode = 'RM404';
  end if;
  if p_on then insert into rm.catalog_managers (user_id, added_by) values (target, auth.uid()) on conflict do nothing;
  else delete from rm.catalog_managers where user_id = target;
  end if;
  return case when p_on then 'Permissão dada.' else 'Permissão retirada.' end;
end $$;

-- Funções da pessoa na empreitada; quem deixou de ser membro não tem nenhuma.
create or replace function rm.prod_funcs(p_project uuid, p_user uuid) returns text[]
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(array_agg(f.func order by f.func), '{}')
  from rm.prod_functions f join rm.project_members m on m.project_id = f.project_id and m.user_id = f.user_id
  where f.project_id = p_project and f.user_id = p_user
$$;

-- ─────────────────────────────── funções do catálogo ───────────────────────────────
create or replace function rm.paint_catalog_pull(p_since bigint default 0) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  return (
    select jsonb_build_object(
      'cursor', coalesce(max(c.seq), p_since),
      'manager', rm.is_catalog_manager(),
      'items', coalesce(jsonb_agg(c.data || jsonb_build_object('id', c.id, 'version', c.version, 'updatedAt', c.updated_at, 'updatedBy', coalesce(p.nome, '')) order by c.seq), '[]'::jsonb))
    from rm.paint_catalog c left join rm.profiles p on p.id = c.updated_by
    where c.seq > p_since);
end $$;

create or replace function rm.paint_catalog_history(p_id text) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  return (
    select coalesce(jsonb_agg(v.data || jsonb_build_object('id', v.id, 'version', v.version, 'updatedAt', v.created_at, 'updatedBy', coalesce(p.nome, ''), 'reason', v.reason) order by v.version desc), '[]'::jsonb)
    from rm.paint_catalog_versions v left join rm.profiles p on p.id = v.created_by where v.id = p_id);
end $$;

create or replace function rm.paint_image_put(p_hash text, p_mime text, p_data text, p_png text, p_width int, p_height int, p_origin text, p_source text) returns text
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  raw bytea;
  svg text;
begin
  if auth.uid() is null or not rm.is_catalog_manager() then raise exception 'Não tem permissão para alterar o catálogo.' using errcode = '42501'; end if;
  raw := decode(p_data, 'base64');
  if encode(sha256(raw), 'hex') <> p_hash then raise exception 'A imagem chegou incompleta.' using errcode = 'RM400'; end if;
  if encode(substring(decode(p_png, 'base64') from 1 for 8), 'hex') <> '89504e470d0a1a0a' then raise exception 'A versão PNG não é válida.' using errcode = 'RM400'; end if;
  if p_mime = 'image/png' then
    if encode(substring(raw from 1 for 8), 'hex') <> '89504e470d0a1a0a' then raise exception 'O ficheiro não é um PNG.' using errcode = 'RM400'; end if;
  else
    svg := convert_from(raw, 'UTF8');
    if svg !~* '<svg' or svg ~* '<script|<foreignobject|\son[a-z]+\s*=|(href|src)\s*=\s*["'']\s*(https?:|//|javascript:)' then
      raise exception 'O SVG tem de ser um desenho simples, sem programas nem ligações externas.' using errcode = 'RM400';
    end if;
  end if;
  insert into rm.paint_images (hash, mime, data, png, width, height, origin, source, created_by)
    values (p_hash, p_mime, p_data, p_png, p_width, p_height, p_origin, p_source, auth.uid()) on conflict (hash) do nothing;
  return p_hash;
end $$;

create or replace function rm.paint_image_get(p_hash text) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  return (select jsonb_build_object('hash', hash, 'mime', mime, 'data', data, 'png', png, 'width', width, 'height', height, 'origin', origin, 'source', source, 'at', created_at)
    from rm.paint_images where hash = p_hash);
end $$;

-- Cria (p_base null) ou altera um elemento: fica sempre uma versão nova; as medições antigas não mudam.
create or replace function rm.paint_catalog_save(p_item jsonb, p_base int, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  cur rm.paint_catalog;
  v int;
  d jsonb;
  img jsonb;
  k text := p_item ->> 'id';
begin
  if auth.uid() is null or not rm.is_catalog_manager() then raise exception 'Não tem permissão para alterar o catálogo.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('rm.prod'));
  d := jsonb_build_object(
    'type', p_item ->> 'type', 'code', trim(coalesce(p_item ->> 'code', '')), 'group', trim(coalesce(p_item ->> 'group', '')), 'name', trim(coalesce(p_item ->> 'name', '')),
    'width', p_item -> 'width', 'ratio', trim(coalesce(p_item ->> 'ratio', '')), 'factor', p_item -> 'factor', 'unit', p_item ->> 'unit',
    'source', trim(coalesce(p_item ->> 'source', '')), 'active', coalesce((p_item ->> 'active')::boolean, true), 'images', coalesce(p_item -> 'images', '[]'), 'order', coalesce(p_item -> 'order', '9999'));
  if coalesce(d ->> 'type', '') not in ('spray', 'manual') or coalesce(d ->> 'unit', '') not in ('ml', 'm²', 'un') or d ->> 'name' = '' or d ->> 'group' = '' or d ->> 'source' = ''
     or length(d ->> 'name') > 200 or length(d ->> 'group') > 60 or length(d ->> 'code') > 40 or length(d ->> 'source') > 300 then
    raise exception 'Preencha o tipo, o grupo, a designação, a unidade e a fonte.' using errcode = 'RM400';
  end if;
  if jsonb_typeof(d -> 'factor') not in ('number', 'null') or (d ->> 'factor')::numeric <= 0 or (d ->> 'factor')::numeric > 1000 then
    raise exception 'O fator tem de ser um número maior do que zero (ou ficar por confirmar).' using errcode = 'RM400';
  end if;
  if jsonb_typeof(d -> 'images') <> 'array' or jsonb_array_length(d -> 'images') not between 1 and 12 then raise exception 'Imagens inválidas.' using errcode = 'RM400'; end if;
  for img in select * from jsonb_array_elements(d -> 'images') loop
    if img ->> 'hash' is not null and not exists (select 1 from rm.paint_images where hash = img ->> 'hash') then
      raise exception 'Falta enviar uma das imagens.' using errcode = 'RM400';
    end if;
  end loop;
  select * into cur from rm.paint_catalog where id = k;
  if cur.version is distinct from p_base then
    raise exception 'O elemento foi alterado entretanto por outra pessoa. Sincronize e repita.' using errcode = 'RM409';
  end if;
  if cur.id is not null and (cur.data ->> 'factor')::numeric is distinct from (d ->> 'factor')::numeric and length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Indique o motivo da alteração do fator.' using errcode = 'RM400';
  end if;
  v := coalesce(cur.version, 0) + 1;
  insert into rm.paint_catalog (id, version, seq, data, updated_by) values (k, v, nextval('rm.prod_seq'), d, auth.uid())
    on conflict (id) do update set version = excluded.version, seq = excluded.seq, data = excluded.data, updated_at = now(), updated_by = excluded.updated_by;
  insert into rm.paint_catalog_versions (id, version, data, reason, created_by) values (k, v, d, trim(coalesce(p_reason, '')), auth.uid());
  return jsonb_build_object('id', k, 'version', v);
end $$;

-- ─────────────────────────────── empreitada: dados, funções e passos ───────────────────────────────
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
    'me', auth.uid(), 'mine', to_jsonb(rm.prod_funcs(p_project, auth.uid())),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', p.nome, 'role', m.role, 'funcs', rm.prod_funcs(p_project, m.user_id)) order by p.nome), '[]'::jsonb)
               from rm.project_members m join rm.profiles p on p.id = m.user_id where m.project_id = p_project));
end $$;

create or replace function rm.prod_settings_save(p_project uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  w jsonb := p_data -> 'workflow';
  norm jsonb;
begin
  perform rm.check_owner(p_project);
  select jsonb_agg(x.s order by x.o) into norm from (values ('encarregado', 1), ('responsavel_obra', 2), ('direcao_producao', 3), ('fiscalizacao', 4)) x(s, o) where w ? x.s;
  if norm is null then raise exception 'Escolha pelo menos um passo de validação.' using errcode = 'RM400'; end if;
  insert into rm.prod_settings (project_id, workflow, cliente, local, centro_custo, updated_by)
    values (p_project, norm, trim(coalesce(p_data ->> 'cliente', '')), trim(coalesce(p_data ->> 'local', '')), trim(coalesce(p_data ->> 'centroCusto', '')), auth.uid())
    on conflict (project_id) do update set workflow = excluded.workflow, cliente = excluded.cliente, local = excluded.local, centro_custo = excluded.centro_custo,
      updated_at = now(), updated_by = excluded.updated_by;
  insert into rm.history (entity, entity_id, project_id, rev, user_id, device_id, action, changes)
    select 'project', p.id, p.id, p.rev, auth.uid(), '', 'produção: definições', p_data from rm.projects p where p.id = p_project;
  return rm.prod_settings_get(p_project);
end $$;

create or replace function rm.prod_set_functions(p_project uuid, p_user uuid, p_funcs text[]) returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  before text[] := rm.prod_funcs(p_project, p_user);
begin
  perform rm.check_owner(p_project);
  if not exists (select 1 from rm.project_members where project_id = p_project and user_id = p_user) then
    raise exception 'A pessoa não é membro deste projeto.' using errcode = 'RM404';
  end if;
  delete from rm.prod_functions where project_id = p_project and user_id = p_user and func <> all (p_funcs);
  insert into rm.prod_functions (project_id, user_id, func, added_by) select p_project, p_user, f, auth.uid() from unnest(p_funcs) f on conflict do nothing;
  insert into rm.history (entity, entity_id, project_id, rev, user_id, device_id, action, changes)
    select 'project', p.id, p.id, p.rev, auth.uid(), '', 'produção: funções', jsonb_build_object('membro', p_user, 'funções', jsonb_build_object('from', before, 'to', p_funcs))
    from rm.projects p where p.id = p_project;
  return rm.prod_settings_get(p_project);
end $$;

-- ─────────────────────────────── registos: leitura ───────────────────────────────
create or replace function rm.prod_json(d rm.prod_docs) returns jsonb
language sql stable security definer set search_path = rm, pg_temp as $$
  select jsonb_build_object(
    'id', d.id, 'projectId', d.project_id, 'kind', d.kind, 'no', d.no, 'status', d.status, 'version', d.version, 'workflow', d.workflow, 'step', d.step,
    'rev', d.rev, 'op', (select op_id from rm.prod_revisions where doc_id = d.id and rev = d.rev), 'data', d.data, 'deletedAt', d.deleted_at, 'createdAt', d.created_at, 'updatedAt', d.updated_at, 'createdById', d.created_by,
    'createdBy', (select nome from rm.profiles where id = d.created_by), 'updatedBy', (select nome from rm.profiles where id = d.updated_by),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'action', e.action, 'from', e.from_status, 'to', e.to_status, 'userId', e.user_id, 'user', p.nome,
                 'func', e.func, 'notes', e.notes, 'reason', e.reason, 'version', e.version) order by e.n), '[]'::jsonb)
               from rm.prod_events e join rm.profiles p on p.id = e.user_id where e.doc_id = d.id))
$$;

-- Registos da empreitada alterados depois de p_since (cursor por empreitada).
create or replace function rm.prod_pull(p_project uuid, p_since bigint default 0, p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null or not rm.can_read(p_project) then raise exception 'Sem acesso a este projeto.' using errcode = '42501'; end if;
  return (
    select jsonb_build_object('cursor', coalesce(max(x.seq), p_since), 'docs', coalesce(jsonb_agg(rm.prod_json(x) order by x.seq), '[]'::jsonb), 'settings', rm.prod_settings_get(p_project))
    from (select * from rm.prod_docs where project_id = p_project and seq > p_since order by seq limit least(greatest(p_limit, 1), 200)) x);
end $$;

-- Histórico completo de um registo: gravações e versões aprovadas.
create or replace function rm.prod_history(p_doc uuid) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
declare
  proj uuid;
begin
  select project_id into proj from rm.prod_docs where id = p_doc;
  if auth.uid() is null or proj is null or not rm.can_read(proj) then raise exception 'Sem acesso a este registo.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'revisions', (select coalesce(jsonb_agg(jsonb_build_object('rev', r.rev, 'version', r.version, 'at', r.at, 'user', p.nome, 'reason', r.reason, 'data', r.data) order by r.rev desc), '[]'::jsonb)
                  from rm.prod_revisions r join rm.profiles p on p.id = r.user_id where r.doc_id = p_doc),
    'approvals', (select coalesce(jsonb_agg(jsonb_build_object('version', a.version, 'at', a.at, 'user', p.nome, 'snapshot', a.snapshot) order by a.version desc), '[]'::jsonb)
                  from rm.prod_approvals a join rm.profiles p on p.id = a.user_id where a.doc_id = p_doc));
end $$;

-- ─────────────────────────────── registos: gravar ───────────────────────────────
-- Grava o registo inteiro. Repetir a mesma operação (p_op) não repete nada. Se alguém o alterou
-- entretanto, responde "conflito" com a versão do servidor e não sobrepõe.
create or replace function rm.prod_save(p_doc jsonb, p_base int, p_op uuid, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  me uuid := auth.uid();
  did uuid := (p_doc ->> 'id')::uuid;
  proj uuid := (p_doc ->> 'projectId')::uuid;
  knd text := p_doc ->> 'kind';
  d jsonb := p_doc -> 'data';
  del timestamptz := (p_doc ->> 'deletedAt')::timestamptz;
  cur rm.prod_docs;
  was text;
  funcs text[];
  l jsonb;
  ver jsonb;
  fixing boolean := false;
  why text := trim(coalesce(p_reason, ''));
begin
  if me is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('rm.prod'));
  select * into cur from rm.prod_docs where id = did;
  if cur.id is not null then
    if not rm.can_read(cur.project_id) then raise exception 'Sem acesso a este registo.' using errcode = '42501'; end if;
    if cur.project_id <> proj or cur.kind <> knd then raise exception 'O registo pertence a outra empreitada.' using errcode = 'RM400'; end if;
  end if;
  if not rm.can_write(proj) then raise exception 'Só tem acesso de leitura a esta empreitada.' using errcode = '42501'; end if;
  if cur.id is not null and exists (select 1 from rm.prod_revisions where op_id = p_op and doc_id = did) then
    return jsonb_build_object('status', 'aplicada', 'duplicada', true, 'doc', rm.prod_json(cur));
  end if;
  if cur.rev is distinct from p_base then
    if cur.id is null then raise exception 'O registo não existe na base central.' using errcode = 'RM404'; end if;
    return jsonb_build_object('status', 'conflito', 'doc', rm.prod_json(cur));
  end if;

  funcs := rm.prod_funcs(proj, me);
  was := cur.status;
  if was is not null and was not in ('rascunho', 'devolvido') then
    if was not in ('submetido', 'em-validacao', 'validado') then
      raise exception 'O registo está % e não pode ser alterado. Abra uma revisão.', was using errcode = 'RM423';
    end if;
    -- o escritório (ou quem tem de decidir este passo) pode corrigir, com motivo
    if not (funcs && array['administrativo', 'responsavel_obra', 'direcao_producao', cur.workflow ->> cur.step]) then
      raise exception 'O registo já foi submetido. Para o corrigir, peça que o devolvam.' using errcode = 'RM423';
    end if;
    if length(why) < 3 then raise exception 'Indique o motivo da correção.' using errcode = 'RM400'; end if;
    fixing := true;
  end if;
  if del is not null and exists (select 1 from rm.prod_events where doc_id = did and action = 'submeter') then
    raise exception 'Um registo já submetido não se elimina: cancele-o, com o motivo.' using errcode = 'RM423';
  end if;
  if jsonb_typeof(d -> 'lines') is distinct from 'array' or jsonb_typeof(d -> 'folhas') is distinct from 'array' or jsonb_array_length(d -> 'lines') > 3000 then
    raise exception 'Registo inválido.' using errcode = 'RM400';
  end if;

  if cur.id is null then
    insert into rm.prod_docs (id, project_id, kind, no, doc_date, seq, data, created_by, updated_by, deleted_at)
      values (did, proj, knd, (select coalesce(max(no), 0) + 1 from rm.prod_docs where project_id = proj and kind = knd), (d ->> 'date')::date, nextval('rm.prod_seq'), d, me, me, del)
      returning * into cur;
    insert into rm.prod_events (doc_id, version, action, to_status, user_id, func) values (did, 1, 'criar', 'rascunho', me, coalesce(funcs[1], ''));
  else
    update rm.prod_docs set doc_date = (d ->> 'date')::date, data = d, rev = rev + 1, seq = nextval('rm.prod_seq'), updated_by = me, updated_at = now(), deleted_at = del,
      -- o que já estava validado deixou de ser o que lá está: volta ao primeiro passo
      status = case when fixing then 'submetido' else status end, step = case when fixing then 0 else step end
      where id = did returning * into cur;
  end if;

  delete from rm.prod_lines where doc_id = did;
  for l in select * from jsonb_array_elements(d -> 'lines') loop
    select v.data into ver from rm.paint_catalog_versions v where v.id = l ->> 'elementId' and v.version = (l ->> 'catalogVersion')::int;
    if ver is null then raise exception 'O elemento "%" não existe no catálogo.', l ->> 'name' using errcode = 'RM400'; end if;
    if (ver ->> 'factor')::numeric is distinct from (l ->> 'factor')::numeric or ver ->> 'unit' is distinct from l ->> 'unit' or ver ->> 'type' is distinct from l ->> 'type'
       or ver ->> 'name' is distinct from l ->> 'name' or ver ->> 'code' is distinct from l ->> 'code' or ver ->> 'group' is distinct from l ->> 'group' then
      raise exception 'A medição de "%" não corresponde à versão % do catálogo.', l ->> 'name', l ->> 'catalogVersion' using errcode = 'RM400';
    end if;
    if l ->> 'imageHash' is not null and not exists (
      select 1 from jsonb_array_elements(ver -> 'images') i where i ->> 'hash' = l ->> 'imageHash' and coalesce(i ->> 'label', '') = coalesce(l ->> 'variant', '')) then
      raise exception 'A imagem de "%" não é a do catálogo.', l ->> 'name' using errcode = 'RM400';
    end if;
    begin
      insert into rm.prod_lines (id, doc_id, element_id, catalog_version, mark_type, unit, factor, qty, zone)
        values ((l ->> 'id')::uuid, did, l ->> 'elementId', (l ->> 'catalogVersion')::int, l ->> 'type', l ->> 'unit', (l ->> 'factor')::numeric, (l ->> 'qty')::numeric, left(coalesce(l ->> 'zone', ''), 200));
    exception when unique_violation then
      raise exception 'A medição de "%" já pertence a outro registo.', l ->> 'name' using errcode = 'RM409';
    end;
  end loop;

  delete from rm.prod_links where diario_id = did;
  if knd = 'diario' then
    if exists (select 1 from jsonb_array_elements_text(d -> 'folhas') f
               where not exists (select 1 from rm.prod_docs x where x.id = f::uuid and x.project_id = proj and x.kind = 'folha')) then
      raise exception 'Uma das folhas associadas ainda não está na base central.' using errcode = 'RM404';
    end if;
    insert into rm.prod_links select distinct did, f::uuid from jsonb_array_elements_text(d -> 'folhas') f;
  elsif jsonb_array_length(d -> 'folhas') > 0 then
    raise exception 'Só um diário pode ter folhas associadas.' using errcode = 'RM400';
  end if;

  insert into rm.prod_revisions (doc_id, rev, version, op_id, data, user_id, reason) values (did, cur.rev, cur.version, p_op, d, me, why);
  if fixing then
    insert into rm.prod_events (doc_id, version, action, from_status, to_status, user_id, func, reason)
      values (did, cur.version, 'corrigir', was, 'submetido', me, coalesce((select f from unnest(funcs) f where f not in ('operador', 'chefe_equipa') limit 1), ''), why);
  end if;
  return jsonb_build_object('status', 'aplicada', 'doc', rm.prod_json(cur));
end $$;

-- ─────────────────────────────── registos: estados ───────────────────────────────
-- submeter · validar · devolver · rejeitar · cancelar · revisao
create or replace function rm.prod_transition(p_doc uuid, p_action text, p_rev int, p_notes text default '', p_reason text default '') returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  me uuid := auth.uid();
  d rm.prod_docs;
  funcs text[];
  need text;      -- função do passo pendente
  used text;      -- função com que atuou
  next_status text;
  next_step int;
  act text := p_action;
  why text := trim(coalesce(p_reason, ''));
  n int;
begin
  if me is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('rm.prod'));
  select * into d from rm.prod_docs where id = p_doc;
  if d.id is null or not rm.can_read(d.project_id) then raise exception 'Sem acesso a este registo.' using errcode = '42501'; end if;
  if d.deleted_at is not null then raise exception 'O registo foi eliminado.' using errcode = 'RM423'; end if;
  if d.rev is distinct from p_rev then raise exception 'O registo foi alterado entretanto. Sincronize e veja a versão atual antes de decidir.' using errcode = 'RM409'; end if;
  funcs := rm.prod_funcs(d.project_id, me);
  need := d.workflow ->> d.step;

  if p_action in ('devolver', 'rejeitar', 'cancelar', 'revisao') and length(why) < 3 then raise exception 'Indique o motivo.' using errcode = 'RM400'; end if;

  if p_action = 'submeter' then
    if d.status not in ('rascunho', 'devolvido') then raise exception 'Só se submete um rascunho ou um registo devolvido.' using errcode = 'RM423'; end if;
    if not rm.can_write(d.project_id) or not (d.created_by = me or funcs && array['chefe_equipa', 'encarregado', 'administrativo', 'responsavel_obra']) then
      raise exception 'Não tem permissão para submeter este registo.' using errcode = '42501';
    end if;
    if trim(coalesce(d.data ->> 'chefe', '')) = '' then raise exception 'Falta indicar o chefe de equipa.' using errcode = 'RM400'; end if;
    if d.kind = 'folha' and not exists (select 1 from rm.prod_lines where doc_id = d.id) then raise exception 'A folha ainda não tem medições.' using errcode = 'RM400'; end if;
    if exists (select 1 from rm.prod_lines where doc_id = d.id and factor is null) then raise exception 'Há medições com o fator por confirmar no catálogo.' using errcode = 'RM400'; end if;
    d.workflow := rm.prod_settings_get(d.project_id) -> 'workflow';
    next_status := 'submetido';
    next_step := 0;
    used := coalesce((select f from unnest(array['chefe_equipa', 'encarregado', 'administrativo', 'responsavel_obra', 'operador']) f where f = any (funcs) limit 1), '');

  elsif p_action in ('validar', 'devolver', 'rejeitar') then
    if d.status not in ('submetido', 'em-validacao', 'validado') then raise exception 'O registo não está à espera de validação.' using errcode = 'RM423'; end if;
    if need is null or not (need = any (funcs)) then raise exception 'Este passo só pode ser decidido por quem tem a função respetiva nesta empreitada.' using errcode = '42501'; end if;
    used := need;
    if p_action = 'validar' then
      n := jsonb_array_length(d.workflow);
      next_step := d.step + 1;
      if next_step = n then
        if exists (select 1 from rm.prod_links k join rm.prod_docs f on f.id = k.folha_id where k.diario_id = d.id and f.status <> 'aprovado') then
          raise exception 'Há folhas de medições associadas por aprovar. Aprove-as primeiro.' using errcode = 'RM423';
        end if;
        next_status := 'aprovado';
        next_step := null;
        act := 'aprovar';
      elsif next_step = n - 1 then next_status := 'validado';
      else next_status := 'em-validacao';
      end if;
    else
      next_status := case p_action when 'devolver' then 'devolvido' else 'rejeitado' end;
    end if;

  elsif p_action = 'cancelar' then
    if d.status in ('aprovado', 'rejeitado', 'cancelado') then raise exception 'Um registo fechado não se cancela.' using errcode = 'RM423'; end if;
    if not (d.created_by = me and d.status in ('rascunho', 'devolvido') and rm.can_write(d.project_id)) and not (funcs && array['responsavel_obra', 'direcao_producao']) then
      raise exception 'Não tem permissão para cancelar este registo.' using errcode = '42501';
    end if;
    next_status := 'cancelado';
    used := coalesce((select f from unnest(array['responsavel_obra', 'direcao_producao', 'chefe_equipa', 'encarregado', 'operador']) f where f = any (funcs) limit 1), '');

  elsif p_action = 'revisao' then
    if d.status not in ('aprovado', 'rejeitado') then raise exception 'Só se abre uma revisão de um registo aprovado ou rejeitado.' using errcode = 'RM423'; end if;
    if not (funcs && array['responsavel_obra', 'direcao_producao']) then raise exception 'Só o responsável de obra ou a direção de produção podem abrir uma revisão.' using errcode = '42501'; end if;
    next_status := 'rascunho';
    d.version := d.version + 1;
    used := (select f from unnest(array['responsavel_obra', 'direcao_producao']) f where f = any (funcs) limit 1);
  else
    raise exception 'Ação desconhecida.' using errcode = 'RM400';
  end if;

  insert into rm.prod_events (doc_id, version, action, from_status, to_status, user_id, func, notes, reason)
    values (d.id, d.version, act, d.status, next_status, me, used, trim(coalesce(p_notes, '')), why);
  update rm.prod_docs set status = next_status, step = next_step, workflow = d.workflow, version = d.version,
    rev = rev + 1, seq = nextval('rm.prod_seq'), updated_by = me, updated_at = now() where id = d.id returning * into d;
  insert into rm.prod_revisions (doc_id, rev, version, op_id, data, user_id, reason)
    values (d.id, d.rev, d.version, gen_random_uuid(), d.data, me, act || case when why <> '' then ': ' || why else '' end);
  if next_status = 'aprovado' then
    insert into rm.prod_approvals (doc_id, version, snapshot, user_id)
      values (d.id, d.version, rm.prod_json(d) || jsonb_build_object('linked', (select coalesce(jsonb_agg(rm.prod_json(f) order by f.no), '[]'::jsonb)
        from rm.prod_links k join rm.prod_docs f on f.id = k.folha_id where k.diario_id = d.id)), me);
  end if;
  return jsonb_build_object('status', 'aplicada', 'doc', rm.prod_json(d));
end $$;

-- ─────────────────────────────── quem pode chamar ───────────────────────────────
revoke all on sequence rm.prod_seq from public, anon, authenticated;
revoke all on function rm.tg_prod_append_only(), rm.is_catalog_manager(), rm.set_catalog_manager(text, boolean), rm.prod_funcs(uuid, uuid), rm.paint_catalog_pull(bigint), rm.paint_catalog_history(text),
  rm.paint_image_put(text, text, text, text, int, int, text, text), rm.paint_image_get(text), rm.paint_catalog_save(jsonb, int, text), rm.prod_settings_get(uuid), rm.prod_settings_save(uuid, jsonb),
  rm.prod_set_functions(uuid, uuid, text[]), rm.prod_json(rm.prod_docs), rm.prod_pull(uuid, bigint, int), rm.prod_history(uuid), rm.prod_save(jsonb, int, uuid, text), rm.prod_transition(uuid, text, int, text, text)
  from public, anon, authenticated;
grant execute on function rm.set_catalog_manager(text, boolean), rm.paint_catalog_pull(bigint), rm.paint_catalog_history(text), rm.paint_image_put(text, text, text, text, int, int, text, text), rm.paint_image_get(text),
  rm.paint_catalog_save(jsonb, int, text), rm.prod_settings_get(uuid), rm.prod_settings_save(uuid, jsonb), rm.prod_set_functions(uuid, uuid, text[]), rm.prod_pull(uuid, bigint, int), rm.prod_history(uuid),
  rm.prod_save(jsonb, int, uuid, text), rm.prod_transition(uuid, text, int, text, text) to authenticated;

-- ─────────────────────────────── catálogo inicial (tabela da empresa) ───────────────────────────────
-- Gerado de apps/web/src/features/producao/catalogSeed.ts por scripts/catalogo-para-sql.mjs.
-- Só cria o que ainda não existe: repetir a migração não desfaz alterações feitas ao catálogo.
insert into rm.paint_catalog (id, version, seq, data)
  select s.id, 1, nextval('rm.prod_seq'), s.data::jsonb from (values
  ('lbc-010', '{"type":"spray","code":"M1","group":"LBC","name":"Linha branca contínua 0,10 m","width":0.1,"ratio":"","factor":0.1,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":1}'),
  ('lbc-012', '{"type":"spray","code":"M1","group":"LBC","name":"Linha branca contínua 0,12 m","width":0.12,"ratio":"","factor":0.12,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":2}'),
  ('lbc-015', '{"type":"spray","code":"M1","group":"LBC","name":"Linha branca contínua 0,15 m","width":0.15,"ratio":"","factor":0.15,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":3}'),
  ('lbc-020', '{"type":"spray","code":"M1","group":"LBC","name":"Linha branca contínua 0,20 m","width":0.2,"ratio":"","factor":0.2,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":4}'),
  ('lbc-025', '{"type":"spray","code":"M1","group":"LBC","name":"Linha branca contínua 0,25 m","width":0.25,"ratio":"","factor":0.25,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":5}'),
  ('lbc-030', '{"type":"spray","code":"M1","group":"LBC","name":"Linha branca contínua 0,30 m","width":0.3,"ratio":"","factor":0.3,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":6}'),
  ('lbt-010-2.5-1', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,10 m — 2,5/1","width":0.1,"ratio":"2,5/1","factor":0.071,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":7}'),
  ('lbt-010-1-1', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,10 m — 1/1","width":0.1,"ratio":"1/1","factor":0.05,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":8}'),
  ('lbt-010-2-5', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,10 m — 2/5","width":0.1,"ratio":"2/5","factor":0.029,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":9}'),
  ('lbt-010-4-10', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,10 m — 4/10","width":0.1,"ratio":"4/10","factor":0.029,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":10}'),
  ('lbt-010-5-2', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,10 m — 5/2","width":0.1,"ratio":"5/2","factor":0.071,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":11}'),
  ('lbt-010-3-4', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,10 m — 3/4","width":0.1,"ratio":"3/4","factor":0.043,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":12}'),
  ('lbt-010-2-2', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,10 m — 2/2","width":0.1,"ratio":"2/2","factor":0.05,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":13}'),
  ('lbt-010-1.5-2', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,10 m — 1,5/2","width":0.1,"ratio":"1,5/2","factor":0.043,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":14}'),
  ('lbt-012-5-2', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,12 m — 5/2","width":0.12,"ratio":"5/2","factor":0.086,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":15}'),
  ('lbt-012-1-1', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,12 m — 1/1","width":0.12,"ratio":"1/1","factor":0.06,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":16}'),
  ('lbt-012-4-10', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,12 m — 4/10","width":0.12,"ratio":"4/10","factor":0.034,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":17}'),
  ('lbt-012-3-4', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,12 m — 3/4","width":0.12,"ratio":"3/4","factor":0.051,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":18}'),
  ('lbt-012-0.5-0.5', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,12 m — 0,5/0,5","width":0.12,"ratio":"0,5/0,5","factor":0.06,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":19}'),
  ('lbt-012-3-3', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,12 m — 3/3","width":0.12,"ratio":"3/3","factor":0.06,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":20}'),
  ('lbt-012-1.5-2', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,12 m — 1,5/2","width":0.12,"ratio":"1,5/2","factor":0.051,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":21}'),
  ('lbt-012-2.5-1', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,12 m — 2,5/1","width":0.12,"ratio":"2,5/1","factor":0.086,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":22}'),
  ('lbt-012-2-5', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,12 m — 2/5","width":0.12,"ratio":"2/5","factor":0.034,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":23}'),
  ('lbt-012-10-4', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,12 m — 10/4","width":0.12,"ratio":"10/4","factor":0.086,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":24}'),
  ('lbt-015-1-1', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,15 m — 1/1","width":0.15,"ratio":"1/1","factor":0.075,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":25}'),
  ('lbt-015-10-4', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,15 m — 10/4","width":0.15,"ratio":"10/4","factor":0.107,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":26}'),
  ('lbt-015-4-10', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,15 m — 4/10","width":0.15,"ratio":"4/10","factor":0.043,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":27}'),
  ('lbt-015-5-2', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,15 m — 5/2","width":0.15,"ratio":"5/2","factor":0.107,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":28}'),
  ('lbt-015-1.5-2', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,15 m — 1,5/2","width":0.15,"ratio":"1,5/2","factor":0.064,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":29}'),
  ('lbt-020-1.5-2', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,20 m — 1,5/2","width":0.2,"ratio":"1,5/2","factor":0.086,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":30}'),
  ('lbt-020-1.5-1.5', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,20 m — 1,5/1,5","width":0.2,"ratio":"1,5/1,5","factor":0.1,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":31}'),
  ('lbt-020-40-30cm', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,20 m — 40/30 cm","width":0.2,"ratio":"40/30 cm","factor":0.114,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":32}'),
  ('lbt-020-5-2', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,20 m — 5/2","width":0.2,"ratio":"5/2","factor":0.143,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":33}'),
  ('lbt-025-1.5-2', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,25 m — 1,5/2","width":0.25,"ratio":"1,5/2","factor":0.107,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":34}'),
  ('lbt-025-5-2', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,25 m — 5/2","width":0.25,"ratio":"5/2","factor":0.179,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":35}'),
  ('lbt-025-10-4', '{"type":"spray","code":"","group":"LBT/LBTA","name":"Linha branca tracejada 0,25 m — 10/4","width":0.25,"ratio":"10/4","factor":0.179,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":36}'),
  ('lbt-025-40-30cm', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,25 m — 40/30 cm","width":0.25,"ratio":"40/30 cm","factor":0.143,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":37}'),
  ('lbt-030-1.5-2', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,30 m — 1,5/2","width":0.3,"ratio":"1,5/2","factor":0.129,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":38}'),
  ('lbt-030-3-4', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,30 m — 3/4","width":0.3,"ratio":"3/4","factor":0.129,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":39}'),
  ('lbt-030-40-30cm', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,30 m — 40/30 cm","width":0.3,"ratio":"40/30 cm","factor":0.171,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":40}'),
  ('lbt-040-40-40cm', '{"type":"spray","code":"","group":"LBT","name":"Linha branca tracejada 0,40 m — 40/40 cm","width":0.4,"ratio":"40/40 cm","factor":0.2,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":41}'),
  ('guia-cont-010', '{"type":"spray","code":"M6","group":"Guia contínua","name":"Guia contínua 0,10 m","width":0.1,"ratio":"","factor":0.1,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":42}'),
  ('guia-cont-012', '{"type":"spray","code":"M6","group":"Guia contínua","name":"Guia contínua 0,12 m","width":0.12,"ratio":"","factor":0.12,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":43}'),
  ('guia-cont-015', '{"type":"spray","code":"M6","group":"Guia contínua","name":"Guia contínua 0,15 m","width":0.15,"ratio":"","factor":0.15,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":44}'),
  ('guia-cont-020', '{"type":"spray","code":"M6","group":"Guia contínua","name":"Guia contínua 0,20 m","width":0.2,"ratio":"","factor":0.2,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":45}'),
  ('guia-cont-025', '{"type":"spray","code":"M6","group":"Guia contínua","name":"Guia contínua 0,25 m","width":0.25,"ratio":"","factor":0.25,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":46}'),
  ('guia-dent-010', '{"type":"spray","code":"M6a","group":"Guia dentada","name":"Guia dentada 0,10 m","width":0.1,"ratio":"","factor":0.2,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":47}'),
  ('guia-dent-012', '{"type":"spray","code":"M6a","group":"Guia dentada","name":"Guia dentada 0,12 m","width":0.12,"ratio":"","factor":0.24,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":48}'),
  ('guia-dent-015', '{"type":"spray","code":"M6a","group":"Guia dentada","name":"Guia dentada 0,15 m","width":0.15,"ratio":"","factor":0.3,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":49}'),
  ('guia-dent-020', '{"type":"spray","code":"M6a","group":"Guia dentada","name":"Guia dentada 0,20 m","width":0.2,"ratio":"","factor":0.4,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":50}'),
  ('guia-dent-025', '{"type":"spray","code":"M6a","group":"Guia dentada","name":"Guia dentada 0,25 m","width":0.25,"ratio":"","factor":0.5,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":51}'),
  ('lbm', '{"type":"spray","code":"M3","group":"LBM","name":"Linha branca mista 0,10 / 0,12 / 0,15 m (contínua + descontínua)","width":null,"ratio":"","factor":0.15,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":52}'),
  ('lbtd', '{"type":"spray","code":"M4","group":"LBTd","name":"Linha descontínua sentido reversível 0,12 / 0,15 m (dupla)","width":null,"ratio":"","factor":0.12,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":53}'),
  ('lbta', '{"type":"spray","code":"M5","group":"LBTa","name":"Linha abrandamento / aceleração 0,20 / 0,25 / 0,30 m","width":null,"ratio":"","factor":0.15,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":54}'),
  ('bus', '{"type":"spray","code":"M7 / M7a","group":"BUS","name":"Corredor de circulação 0,20 / 0,25 / 0,30 m (contínua / descontínua)","width":null,"ratio":"","factor":0.2,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":55}'),
  ('man-parques', '{"type":"manual","code":"","group":"Manual","name":"Linha contínua em parques (0,10 m)","width":null,"ratio":"","factor":1,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":56}'),
  ('man-transversais', '{"type":"manual","code":"","group":"Manual","name":"Marcas transversais e outras marcas manual","width":null,"ratio":"","factor":1,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":57}'),
  ('man-stop-barra', '{"type":"manual","code":"M8 / M8a","group":"Paragem","name":"Barras de paragem (STOP) — 0,40 a 0,60 m","width":null,"ratio":"","factor":1,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":58}'),
  ('man-cedencia', '{"type":"manual","code":"M9 / M9a","group":"Cedência","name":"Linha de cedência de passagem (0,40 a 0,50 m — 0,50/0,50)","width":null,"ratio":"","factor":1,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":59}'),
  ('man-passadeiras', '{"type":"manual","code":"M11 / M11a","group":"Passadeiras","name":"Passadeiras (passagem para peões)","width":null,"ratio":"","factor":1,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":60}'),
  ('man-ciclistas', '{"type":"manual","code":"M10 / M10a","group":"Ciclistas","name":"Sequência de quadrados (passagem para ciclistas)","width":null,"ratio":"","factor":1,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":61}'),
  ('man-bandas', '{"type":"manual","code":"M19","group":"Bandas Cromáticas","name":"Bandas cromáticas","width":null,"ratio":"","factor":1,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":62}'),
  ('man-outras-inscricoes', '{"type":"manual","code":"","group":"Manual","name":"Outras inscrições (área efetiva)","width":null,"ratio":"","factor":1,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":63}'),
  ('man-raias-030', '{"type":"manual","code":"M17 / M17a","group":"Raias Oblíquas","name":"Raias oblíquas — Área envolvente (0,30 m)","width":null,"ratio":"","factor":4.5,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":64}'),
  ('man-raias-050', '{"type":"manual","code":"M17 / M17a","group":"Raias Oblíquas","name":"Raias oblíquas — Área envolvente (0,50 m)","width":null,"ratio":"","factor":2.67,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":65}'),
  ('man-raias-real', '{"type":"manual","code":"M17 / M17a","group":"Raias Oblíquas","name":"Raias oblíquas — Realmente pintada","width":null,"ratio":"","factor":1,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":66}'),
  ('man-yellow-box', '{"type":"manual","code":"","group":"Yellow Box","name":"Yellow Box (traço c/ largura 0,15 m)","width":null,"ratio":"","factor":2.67,"unit":"m²","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":67}'),
  ('man-triangulo-2', '{"type":"manual","code":"M9a / M20","group":"Triângulos","name":"Triângulo de cedência — 2,00 m","width":null,"ratio":"","factor":0.81,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":68}'),
  ('man-triangulo-4', '{"type":"manual","code":"M9a / M20","group":"Triângulos","name":"Triângulo de cedência — H = 4,00 m","width":null,"ratio":"","factor":2.58,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":69}'),
  ('man-triangulo-322', '{"type":"manual","code":"M9a / M20","group":"Triângulos","name":"Triângulo de cedência (outro formato — 3,22 m²)","width":null,"ratio":"","factor":3.22,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":70}'),
  ('man-stop-160', '{"type":"manual","code":"M20","group":"Inscrições STOP","name":"Inscrição STOP — H = 1,60 m","width":null,"ratio":"","factor":1.32,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":71}'),
  ('man-bus', '{"type":"manual","code":"M20","group":"Inscrições BUS","name":"Inscrição BUS","width":null,"ratio":"","factor":0.99,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":72}'),
  ('man-inscricao-160', '{"type":"manual","code":"M20","group":"Outras Inscrições","name":"Outras inscrições — H = 1,60 m (ex.: METROBUS)","width":null,"ratio":"","factor":1,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":73}'),
  ('man-deficiencia', '{"type":"manual","code":"M21","group":"Símbolos","name":"Símbolo Pessoas Portadoras de Deficiência","width":null,"ratio":"","factor":0.384,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":74}'),
  ('man-simbolos', '{"type":"manual","code":"M21","group":"Símbolos","name":"Símbolo Grávidas / Idosos / Crianças de Colo / Carros Elétricos","width":null,"ratio":"","factor":1.12,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"Grávidas","hash":null},{"label":"Idosos","hash":null},{"label":"Crianças de colo","hash":null},{"label":"Carros elétricos","hash":null}],"order":75}'),
  ('man-numeracao', '{"type":"manual","code":"","group":"Numeração","name":"Numeração 0,60 × 0,60 m","width":null,"ratio":"","factor":0.36,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":76}'),
  ('man-guia-m18', '{"type":"manual","code":"M18","group":"Reg. Diário","name":"Linhas de guia (M18 — 0,10 a 0,15 m)","width":null,"ratio":"","factor":0.15,"unit":"ml","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":77}'),
  ('man-stop-400', '{"type":"manual","code":"M20","group":"Reg. Diário","name":"STOP — H = 4,00 m (fora de localidades)","width":null,"ratio":"","factor":3.22,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":78}'),
  ('man-seta6-simples', '{"type":"manual","code":"M15 / A / B","group":"Setas Sel. 6m","name":"Simples (M15 / A / B)","width":null,"ratio":"","factor":1.4,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":79}'),
  ('man-seta6-dupla', '{"type":"manual","code":"M15C / D","group":"Setas Sel. 6m","name":"Duplas (M15C / D)","width":null,"ratio":"","factor":2.4,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":80}'),
  ('man-seta6-tripla', '{"type":"manual","code":"M15","group":"Setas Sel. 6m","name":"Triplas","width":null,"ratio":"","factor":3.4,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":81}'),
  ('man-seta75-simples', '{"type":"manual","code":"M15 / A / B","group":"Setas Sel. 7,5m","name":"Simples (M15 / A / B)","width":null,"ratio":"","factor":1.63,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":82}'),
  ('man-seta75-dupla', '{"type":"manual","code":"M15C","group":"Setas Sel. 7,5m","name":"Duplas (M15C)","width":null,"ratio":"","factor":2.63,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":83}'),
  ('man-seta75-tripla', '{"type":"manual","code":"M15","group":"Setas Sel. 7,5m","name":"Triplas","width":null,"ratio":"","factor":3.63,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":84}'),
  ('man-desvio-a-300', '{"type":"manual","code":"M16a","group":"Setas Desvio","name":"M16a Tipo I em vias 3,00 m","width":null,"ratio":"","factor":3.77,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":85}'),
  ('man-desvio-a-350', '{"type":"manual","code":"M16a","group":"Setas Desvio","name":"M16a Tipo I em vias 3,50 m","width":null,"ratio":"","factor":4.19,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":86}'),
  ('man-desvio-b-750', '{"type":"manual","code":"M16b","group":"Setas Desvio","name":"M16b Tipo II em vias 7,50 m","width":null,"ratio":"","factor":1.87,"unit":"un","source":"Tabela de medições da empresa (Fase 2)","active":true,"images":[{"label":"","hash":null}],"order":87}')
  ) s(id, data)
  where not exists (select 1 from rm.paint_catalog c where c.id = s.id);
insert into rm.paint_catalog_versions (id, version, data, reason)
  select c.id, 1, c.data, 'Catálogo inicial' from rm.paint_catalog c where c.version = 1 on conflict (id, version) do nothing;
