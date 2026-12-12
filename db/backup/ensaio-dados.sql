-- SÓ PARA O ENSAIO DE CÓPIA/RESTAURO (base descartável do CI). Dados fictícios, marcados "(teste)".
-- Cria 2 utilizadores, 1 projeto partilhado e 1 medição através do próprio
-- rm.sync_push (o mesmo caminho da aplicação), para gerar também perfis, membros e histórico.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-00000000000a', 'dono.teste@example.invalid', '{"nome": "Dono (teste)"}'),
  ('00000000-0000-4000-8000-00000000000b', 'editor.teste@example.invalid', '{"nome": "Editor (teste)"}');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000000a', false);
set role authenticated;

do $$
declare r jsonb;
begin
  r := rm.sync_push(jsonb_build_array(
    jsonb_build_object('op_id', gen_random_uuid(), 'entity', 'project', 'id', '00000000-0000-4000-8000-0000000000c1', 'base_rev', null,
      'data', jsonb_build_object('name', 'Projeto de ensaio (teste)', 'deviceId', 'ci'))
  ));
  if r -> 0 ->> 'status' <> 'aplicada' then raise exception 'projeto: %', r; end if;

  r := rm.sync_push(jsonb_build_array(
    jsonb_build_object('op_id', gen_random_uuid(), 'entity', 'measurement', 'id', '00000000-0000-4000-8000-0000000000d1', 'base_rev', null,
      'data', jsonb_build_object(
        'projectId', '00000000-0000-4000-8000-0000000000c1', 'name', 'Medição de ensaio (teste)', 'kind', 'distancia',
        'coords', '[[-8.43, 40.2], [-8.42, 40.2]]'::jsonb, 'breaks', null, 'origin', 'desenho', 'width', null, 'multiplier', 1,
        'notes', '', 'road', null, 'pkStart', null, 'pkEnd', null, 'pkQuality', null, 'pkSource', null, 'gpsAccuracy', null,
        'trackId', null, 'calcVersion', 1, 'createdBy', 'Dono (teste)', 'deviceId', 'ci',
        'createdAt', '2026-12-12T09:00:00Z', 'updatedAt', '2026-12-12T09:00:00Z', 'deletedAt', null,
        'calc', jsonb_build_object('length_m', 851.4, 'area_m2', null, 'count_un', null, 'quantity', 851.4, 'unit', 'm')))
  ));
  if r -> 0 ->> 'status' <> 'aplicada' then raise exception 'medição: %', r; end if;
end $$;

select rm.add_member('00000000-0000-4000-8000-0000000000c1', 'editor.teste@example.invalid', 'editor');
reset role;
