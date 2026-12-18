-- RoadMeasure — 0014: partilhar conjuntos de eixos e PK com os membros de um projeto
--
-- Não é destrutiva e pode ser aplicada mais do que uma vez. Só acrescenta; nada existente é alterado.
-- Não depende da 0012 nem da 0013.
--   * nada é partilhado sozinho: quem importou escolhe o conjunto e o projeto;
--   * contentor PRIVADO "conjuntos-pk": <projeto>/<conjunto>.json.gz, até 20 MB;
--   * só os membros ATUAIS do projeto leem; partilhar exige ser dono ou editor;
--   * enquanto está partilhado, o ficheiro não pode ser substituído nem apagado;
--   * deixar de partilhar: quem partilhou ou o dono do projeto; o ficheiro pode então ser apagado.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('conjuntos-pk', 'conjuntos-pk', false, 20971520, array['application/gzip'])
on conflict (id) do nothing;

create table if not exists rm.shared_datasets (
  project_id  uuid not null references rm.projects (id),
  dataset_id  uuid not null,
  meta        jsonb not null check (jsonb_typeof(meta) = 'object' and length(meta::text) <= 4000),
  shared_by   uuid not null references rm.profiles (id),
  shared_at   timestamptz not null default now(),
  removed_at  timestamptz,
  removed_by  uuid references rm.profiles (id),
  primary key (project_id, dataset_id)
);
alter table rm.shared_datasets enable row level security;
-- só pelas funções abaixo
revoke all on rm.shared_datasets from public, anon, authenticated;

-- Acesso ao ficheiro. Partilhado: os membros leem e ninguém o muda. Não partilhado (antes de partilhar,
-- ou depois de deixar de o ser): só quem o pode pôr ou retirar.
create or replace function rm.dataset_file_ok(p_path text, p_read boolean) returns boolean
language plpgsql stable security definer set search_path = rm, pg_temp as $$
declare
  p uuid;
  s rm.shared_datasets;
begin
  if p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json\.gz$' then return false; end if;
  p := substr(p_path, 1, 36)::uuid;
  select * into s from rm.shared_datasets where project_id = p and dataset_id = substr(p_path, 38, 36)::uuid;
  if not found then return rm.can_write(p); end if;
  if s.removed_at is null then return p_read and rm.can_read(p); end if;
  return s.shared_by = auth.uid() or rm.is_owner(p);
end $$;

drop policy if exists "conjuntos-pk: ler" on storage.objects;
drop policy if exists "conjuntos-pk: criar" on storage.objects;
drop policy if exists "conjuntos-pk: substituir" on storage.objects;
drop policy if exists "conjuntos-pk: apagar" on storage.objects;
create policy "conjuntos-pk: ler" on storage.objects for select to authenticated
  using (bucket_id = 'conjuntos-pk' and rm.dataset_file_ok(name, true));
create policy "conjuntos-pk: criar" on storage.objects for insert to authenticated
  with check (bucket_id = 'conjuntos-pk' and rm.can_write(rm.storage_project(name)) and rm.dataset_file_ok(name, false));
create policy "conjuntos-pk: substituir" on storage.objects for update to authenticated
  using (bucket_id = 'conjuntos-pk' and rm.can_write(rm.storage_project(name)) and rm.dataset_file_ok(name, false))
  with check (bucket_id = 'conjuntos-pk' and rm.can_write(rm.storage_project(name)) and rm.dataset_file_ok(name, false));
create policy "conjuntos-pk: apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'conjuntos-pk' and rm.dataset_file_ok(name, false));

-- Regista a partilha (o ficheiro já foi enviado). Repetir não muda nada.
create or replace function rm.share_dataset(p_project uuid, p_dataset uuid, p_meta jsonb) returns void
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  s rm.shared_datasets;
begin
  if not rm.can_write(p_project) or not exists (select 1 from rm.projects where id = p_project and deleted_at is null) then
    raise exception 'Só o dono ou um editor do projeto pode partilhar conjuntos.' using errcode = '42501';
  end if;
  select * into s from rm.shared_datasets where project_id = p_project and dataset_id = p_dataset for update;
  if found then
    if s.shared_by <> auth.uid() and not rm.is_owner(p_project) then
      raise exception 'Este conjunto foi partilhado por outra pessoa.' using errcode = '42501';
    end if;
    if s.removed_at is null then return; end if;
    update rm.shared_datasets set meta = p_meta, shared_by = auth.uid(), shared_at = now(), removed_at = null, removed_by = null
      where project_id = p_project and dataset_id = p_dataset;
  else
    insert into rm.shared_datasets (project_id, dataset_id, meta, shared_by) values (p_project, p_dataset, p_meta, auth.uid());
  end if;
end $$;

-- Deixa de partilhar. O registo fica (quem e quando); o ficheiro é apagado a seguir pela aplicação.
create or replace function rm.unshare_dataset(p_project uuid, p_dataset uuid) returns void
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  update rm.shared_datasets set removed_at = now(), removed_by = auth.uid()
    where project_id = p_project and dataset_id = p_dataset and removed_at is null and (shared_by = auth.uid() or rm.is_owner(p_project));
  if not found and exists (select 1 from rm.shared_datasets where project_id = p_project and dataset_id = p_dataset and removed_at is null) then
    raise exception 'Só quem partilhou ou o dono do projeto pode deixar de partilhar.' using errcode = '42501';
  end if;
end $$;

-- Conjuntos partilhados nos projetos de que a pessoa é membro agora.
create or replace function rm.my_shared_datasets() returns jsonb
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('datasetId', s.dataset_id, 'projectId', s.project_id, 'projectName', p.nome, 'sharedBy', u.nome,
      'mine', s.shared_by = auth.uid(), 'canRemove', s.shared_by = auth.uid() or rm.is_owner(s.project_id), 'sharedAt', s.shared_at, 'meta', s.meta)
      order by s.shared_at), '[]'::jsonb)
    from rm.shared_datasets s
    join rm.projects p on p.id = s.project_id
    join rm.profiles u on u.id = s.shared_by
    where s.removed_at is null and p.deleted_at is null and rm.can_read(s.project_id)
$$;

revoke all on function rm.dataset_file_ok(text, boolean), rm.share_dataset(uuid, uuid, jsonb), rm.unshare_dataset(uuid, uuid), rm.my_shared_datasets()
  from public, anon, authenticated;
grant execute on function rm.dataset_file_ok(text, boolean), rm.share_dataset(uuid, uuid, jsonb), rm.unshare_dataset(uuid, uuid), rm.my_shared_datasets() to authenticated;
