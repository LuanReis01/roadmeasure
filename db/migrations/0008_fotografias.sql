-- RoadMeasure — 0008: cópias reduzidas das fotografias no Supabase Storage (E7, decisão D3)
--
-- Só acrescenta (nenhuma tabela do RoadMeasure é alterada, nenhum dado é apagado).
--   * contentor PRIVADO "fotografias": por fotografia, <projeto>/<fotografia>.jpg (cópia reduzida,
--     lado maior ≤ 1600 px) e <projeto>/<fotografia>.json (dados: hora, posição, precisão, ligações);
--   * o ORIGINAL nunca é enviado: fica no dispositivo (decisão D3);
--   * limite de 3 MB por ficheiro e só JPEG/JSON — protege a quota gratuita (1 GB);
--   * permissões pelas mesmas regras dos projetos (rm.storage_project, da 0005): membros leem,
--     dono/editor escrevem; ninguém apaga pela API (não há política de DELETE).
-- Pode ser aplicada mais de uma vez sem efeitos adicionais.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotografias', 'fotografias', false, 3145728, array['image/jpeg', 'application/json'])
on conflict (id) do nothing;

drop policy if exists "fotografias: membros leem" on storage.objects;
drop policy if exists "fotografias: dono/editor criam" on storage.objects;
drop policy if exists "fotografias: dono/editor substituem" on storage.objects;

create policy "fotografias: membros leem" on storage.objects for select to authenticated
  using (bucket_id = 'fotografias' and rm.can_read(rm.storage_project(name)));
create policy "fotografias: dono/editor criam" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotografias' and rm.can_write(rm.storage_project(name)) and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|json)$');
create policy "fotografias: dono/editor substituem" on storage.objects for update to authenticated
  using (bucket_id = 'fotografias' and rm.can_write(rm.storage_project(name)))
  with check (bucket_id = 'fotografias' and rm.can_write(rm.storage_project(name)) and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|json)$');
