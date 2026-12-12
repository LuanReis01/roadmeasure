-- RoadMeasure — 0005: posições GPS brutas dos percursos no Supabase Storage (decisão D3)
--
-- Só acrescenta (nenhuma tabela do RoadMeasure é alterada, nenhum dado é apagado).
--   * contentor PRIVADO "gps-percursos": um ficheiro por percurso, <projeto>/<percurso>.json.gz
--     (todas as posições recebidas, aceites e rejeitadas, com as decisões da revisão);
--   * limite de 10 MB por ficheiro e só JSON comprimido (gzip) — protege a quota gratuita (1 GB);
--   * permissões pelas mesmas regras dos projetos: membros leem, dono/editor escrevem;
--     ninguém apaga pela API (não há política de DELETE).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gps-percursos', 'gps-percursos', false, 10485760, array['application/gzip'])
on conflict (id) do nothing;

-- projeto (1.ª pasta do caminho) sem erro se o caminho não for válido
create function rm.storage_project(path text) returns uuid
language plpgsql immutable set search_path = rm, pg_temp as $$
declare
  folder text := (storage.foldername(path))[1];
begin
  if folder ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return folder::uuid;
  end if;
  return null;
end $$;
revoke all on function rm.storage_project(text) from public, anon;
grant execute on function rm.storage_project(text) to authenticated;

create policy "gps-percursos: membros leem" on storage.objects for select to authenticated
  using (bucket_id = 'gps-percursos' and rm.can_read(rm.storage_project(name)));
create policy "gps-percursos: dono/editor criam" on storage.objects for insert to authenticated
  with check (bucket_id = 'gps-percursos' and rm.can_write(rm.storage_project(name)) and name ~ '\.json\.gz$');
create policy "gps-percursos: dono/editor substituem" on storage.objects for update to authenticated
  using (bucket_id = 'gps-percursos' and rm.can_write(rm.storage_project(name)))
  with check (bucket_id = 'gps-percursos' and rm.can_write(rm.storage_project(name)) and name ~ '\.json\.gz$');
