-- RoadMeasure — 0022: documentos do projeto (lista de preços unitários e auto de medições)
--
-- Não é destrutiva e pode ser aplicada mais do que uma vez. Precisa da 0015 (produção). Só acrescenta três
-- tabelas e as suas funções; nada do que existe muda.
--   * há uma lista de preços (LPU) por projeto; a chave `key` deixa lugar para outros documentos;
--   * o auto de medições NÃO se guarda: é a lista + as medições das folhas, calculado na aplicação. Aqui fica
--     a lista, as marcações que preenchem cada artigo e as quantidades escritas à mão;
--   * preços: só os recebem o dono do projeto e quem tem a função Administrativo, Responsável de obra ou
--     Direção de produção. Os outros membros não recebem nada, nem sabem que o documento existe;
--   * as tabelas estão fechadas à API direta: só se chega a elas pelas funções, que verificam a permissão;
--   * cada gravação leva a revisão em que se baseia: se alguém alterou entretanto, responde 'conflito' e
--     nada é sobreposto; repetir um envio não duplica; todas as revisões ficam guardadas.

create table if not exists rm.project_docs (
  project_id  uuid not null references rm.projects (id),
  key         text not null check (key ~ '^[a-z0-9-]{1,60}$'),
  kind        text not null check (kind ~ '^[a-z-]{2,30}$'),
  rev         int not null default 1,
  data        jsonb not null check (jsonb_typeof(data) = 'object' and length(data::text) <= 3000000),
  deleted_at  timestamptz,
  created_at  timestamptz not null default now(),
  created_by  uuid not null references rm.profiles (id),
  updated_at  timestamptz not null default now(),
  updated_by  uuid not null references rm.profiles (id),
  primary key (project_id, key)
);

-- cada gravação; só se acrescenta
create table if not exists rm.project_doc_revisions (
  project_id  uuid not null,
  key         text not null,
  rev         int not null,
  op_id       uuid not null unique,
  data        jsonb not null,
  deleted_at  timestamptz,
  user_id     uuid not null references rm.profiles (id),
  at          timestamptz not null default now(),
  primary key (project_id, key, rev),
  foreign key (project_id, key) references rm.project_docs (project_id, key)
);

-- ficheiro original, tal como foi escolhido (base64; até 5 MB)
create table if not exists rm.project_files (
  project_id  uuid not null references rm.projects (id),
  hash        text not null check (hash ~ '^[0-9a-f]{64}$'),
  name        text not null check (length(name) between 1 and 300),
  mime        text not null default '' check (length(mime) <= 200),
  data        text not null check (length(data) <= 7000000),
  size        int not null,
  created_at  timestamptz not null default now(),
  created_by  uuid not null references rm.profiles (id),
  primary key (project_id, hash)
);

do $$
declare t text;
begin
  foreach t in array array['project_doc_revisions', 'project_files'] loop
    execute format('drop trigger if exists append_only on rm.%I', t);
    execute format('create trigger append_only before update or delete on rm.%I for each row execute function rm.tg_prod_append_only()', t);
  end loop;
  foreach t in array array['project_docs', 'project_doc_revisions', 'project_files'] loop
    execute format('alter table rm.%I enable row level security', t);
    execute format('revoke all on rm.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ─────────────────────────────── permissões ───────────────────────────────
-- As mesmas funções da aplicação (features/documentos/access.ts).
create or replace function rm.sees_prices(p_project uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select exists (
    select 1 from rm.project_members m
    where m.project_id = p_project and m.user_id = p_user
      and (m.role = 'dono' or rm.prod_funcs(p_project, p_user) && array['administrativo', 'responsavel_obra', 'direcao_producao']))
$$;

create or replace function rm.check_prices(p_project uuid, p_write boolean) returns void
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  if not rm.sees_prices(p_project, auth.uid()) then
    raise exception 'Os preços deste projeto só são vistos pelo dono e pela gestão.' using errcode = '42501';
  end if;
  if p_write and not rm.can_write(p_project) then raise exception 'Só tem acesso de leitura a este projeto.' using errcode = '42501'; end if;
end $$;

-- ─────────────────────────────── documentos ───────────────────────────────
create or replace function rm.project_doc_json(d rm.project_docs) returns jsonb
language sql stable security definer set search_path = rm, pg_temp as $$
  select jsonb_build_object(
    'projectId', d.project_id, 'key', d.key, 'kind', d.kind, 'rev', d.rev,
    'op', (select op_id from rm.project_doc_revisions r where r.project_id = d.project_id and r.key = d.key and r.rev = d.rev),
    'data', d.data, 'deletedAt', d.deleted_at, 'createdAt', d.created_at, 'updatedAt', d.updated_at,
    'createdBy', (select nome from rm.profiles where id = d.created_by), 'updatedBy', (select nome from rm.profiles where id = d.updated_by))
$$;

-- Projetos em que a pessoa vê os preços e os documentos que ainda não tem (ou que mudaram).
-- p_have: {"projeto|chave": revisão}.
create or replace function rm.project_docs_pull(p_have jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
declare
  me uuid := auth.uid();
  mine uuid[];
begin
  if me is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  select coalesce(array_agg(m.project_id), '{}') into mine from rm.project_members m where m.user_id = me and rm.sees_prices(m.project_id, me);
  return jsonb_build_object(
    'projects', to_jsonb(mine),
    'docs', (select coalesce(jsonb_agg(rm.project_doc_json(d) order by d.updated_at), '[]'::jsonb) from rm.project_docs d
             where d.project_id = any (mine) and (p_have ->> (d.project_id || '|' || d.key))::int is distinct from d.rev));
end $$;

create or replace function rm.project_doc_save(p_doc jsonb, p_base int, p_op uuid) returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  me uuid := auth.uid();
  proj uuid := (p_doc ->> 'projectId')::uuid;
  k text := p_doc ->> 'key';
  knd text := p_doc ->> 'kind';
  d jsonb := p_doc -> 'data';
  del timestamptz := (p_doc ->> 'deletedAt')::timestamptz;
  cur rm.project_docs;
begin
  perform rm.check_prices(proj, true);
  perform pg_advisory_xact_lock(hashtext('rm.project_docs|' || proj || '|' || k));
  select * into cur from rm.project_docs where project_id = proj and key = k;
  if cur.rev is not null and exists (select 1 from rm.project_doc_revisions where op_id = p_op and project_id = proj and key = k) then
    return jsonb_build_object('status', 'aplicada', 'duplicada', true, 'doc', rm.project_doc_json(cur));
  end if;
  if cur.rev is distinct from p_base then
    if cur.rev is null then raise exception 'O documento não existe na base central.' using errcode = 'RM404'; end if;
    return jsonb_build_object('status', 'conflito', 'doc', rm.project_doc_json(cur));
  end if;
  if cur.rev is not null and cur.kind <> knd then raise exception 'O documento é de outro tipo.' using errcode = 'RM400'; end if;
  if knd = 'lpu' and (jsonb_typeof(d -> 'items') is distinct from 'array' or jsonb_typeof(d -> 'links') is distinct from 'object'
      or jsonb_typeof(d -> 'entries') is distinct from 'array' or jsonb_array_length(d -> 'items') not between 1 and 10000) then
    raise exception 'A lista de preços não é válida.' using errcode = 'RM400';
  end if;

  if cur.rev is null then
    insert into rm.project_docs (project_id, key, kind, data, deleted_at, created_by, updated_by) values (proj, k, knd, d, del, me, me) returning * into cur;
  else
    update rm.project_docs set data = d, deleted_at = del, rev = rev + 1, updated_at = now(), updated_by = me where project_id = proj and key = k returning * into cur;
  end if;
  insert into rm.project_doc_revisions (project_id, key, rev, op_id, data, deleted_at, user_id) values (proj, k, cur.rev, p_op, d, del, me);
  return jsonb_build_object('status', 'aplicada', 'doc', rm.project_doc_json(cur));
end $$;

-- ─────────────────────────────── ficheiros originais ───────────────────────────────
create or replace function rm.project_file_put(p_project uuid, p_hash text, p_name text, p_mime text, p_data text) returns text
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  raw bytea;
begin
  perform rm.check_prices(p_project, true);
  if length(p_data) > 7000000 then raise exception 'O ficheiro tem mais de 5 MB.' using errcode = 'RM400'; end if;
  raw := decode(p_data, 'base64');
  if encode(sha256(raw), 'hex') <> p_hash then raise exception 'O ficheiro chegou incompleto.' using errcode = 'RM400'; end if;
  insert into rm.project_files (project_id, hash, name, mime, data, size, created_by)
    values (p_project, p_hash, left(coalesce(nullif(trim(p_name), ''), 'documento'), 300), left(coalesce(p_mime, ''), 200), p_data, length(raw), auth.uid())
    on conflict (project_id, hash) do nothing;
  return p_hash;
end $$;

create or replace function rm.project_file_get(p_project uuid, p_hash text) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  perform rm.check_prices(p_project, false);
  return (select jsonb_build_object('hash', hash, 'name', name, 'mime', mime, 'size', size, 'data', data) from rm.project_files where project_id = p_project and hash = p_hash);
end $$;

-- ─────────────────────────────── quem pode chamar ───────────────────────────────
revoke all on function rm.sees_prices(uuid, uuid), rm.check_prices(uuid, boolean), rm.project_doc_json(rm.project_docs), rm.project_docs_pull(jsonb),
  rm.project_doc_save(jsonb, int, uuid), rm.project_file_put(uuid, text, text, text, text), rm.project_file_get(uuid, text) from public, anon, authenticated;
grant execute on function rm.project_docs_pull(jsonb), rm.project_doc_save(jsonb, int, uuid), rm.project_file_put(uuid, text, text, text, text), rm.project_file_get(uuid, text) to authenticated;
