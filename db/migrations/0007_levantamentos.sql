-- RoadMeasure — 0007: levantamentos (E8). O projeto é o levantamento (decisão D6).
--
-- NÃO destrutiva:
--   * nova coluna rm.projects.levantamento (jsonb, '{}' por omissão): tipo, estrada, zona, datas de
--     início e fim, responsável, equipa e estado do levantamento; os projetos existentes ficam com '{}';
--   * rm.my_projects, rm.entity_json e rm.apply_op passam a devolver/gravar `survey` (o resto fica igual
--     a 0004/0006);
--   * correção: alterar o nome (ou eliminar/repor) um projeto já não apaga a descrição — a descrição e
--     o levantamento só mudam quando a operação os traz.
-- Pode ser aplicada mais de uma vez sem efeitos adicionais.

alter table rm.projects add column if not exists levantamento jsonb not null default '{}'::jsonb;
alter table rm.projects drop constraint if exists projects_levantamento_valido;
alter table rm.projects add constraint projects_levantamento_valido check (
  jsonb_typeof(levantamento) = 'object'
  and (not (levantamento ? 'estado') or levantamento ->> 'estado' in ('planeado', 'em-curso', 'concluido', 'arquivado'))
);

create or replace function rm.my_projects() returns jsonb
language sql stable set search_path = rm, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.nome, 'description', p.descricao, 'survey', p.levantamento, 'ownerId', p.owner_id, 'role', m.role,
      'rev', p.rev, 'addedAt', m.added_at, 'deletedAt', p.deleted_at) order by p.nome), '[]'::jsonb)
  from rm.project_members m
  join rm.projects p on p.id = m.project_id
  where m.user_id = auth.uid()
$$;
create or replace function rm.entity_json(entity text, eid uuid) returns jsonb
language plpgsql stable set search_path = rm, extensions, pg_temp as $$
declare
  r jsonb;
begin
  if entity = 'measurement' then
    select jsonb_build_object(
      'id', m.id, 'projectId', m.project_id, 'name', m.name, 'kind', m.kind, 'coords', rm.geom_to_coords(m.geom),
      'breaks', to_jsonb(m.breaks), 'origin', m.origin, 'width', m.width_m, 'multiplier', m.multiplier, 'notes', m.notes,
      'road', m.road_code, 'pkStart', m.pk_start_m, 'pkEnd', m.pk_end_m, 'pkQuality', m.pk_quality, 'pkSource', m.pk_source,
      'gpsAccuracy', m.gps_accuracy_m, 'trackId', m.track_id, 'calcVersion', m.calc_version, 'route', m.route,
      'calc', jsonb_build_object('length_m', m.length_m, 'area_m2', m.area_m2, 'count_un', m.count_un, 'quantity', m.quantity, 'unit', m.quantity_unit),
      'createdBy', m.created_by_name, 'createdById', m.created_by, 'updatedById', m.updated_by, 'rev', m.rev, 'deviceId', m.device_id,
      'createdAt', m.created_at, 'updatedAt', m.updated_at, 'deletedAt', m.deleted_at)
    into r from rm.measurements m where m.id = eid;
  elsif entity = 'pk_ref' then
    select jsonb_build_object(
      'id', p.id, 'road', p.road_code, 'pk', p.pk_m, 'lon', ST_X(p.geom), 'lat', ST_Y(p.geom), 'accuracy', p.accuracy_m,
      'direction', p.direction, 'heading', p.heading_deg, 'coordSource', p.coord_source, 'observedIn', p.observed_in,
      'classification', p.classification, 'sourceEntity', p.source_entity, 'sourceReference', p.source_reference,
      'user', p.user_name, 'userId', p.user_id, 'notes', p.notes, 'status', p.status, 'observedAt', p.observed_at,
      'createdAt', p.created_at, 'updatedAt', p.updated_at, 'rev', p.rev, 'deviceId', p.device_id, 'deletedAt', p.deleted_at)
    into r from rm.pk_refs p where p.id = eid;
  elsif entity = 'project' then
    select jsonb_build_object('id', p.id, 'name', p.nome, 'description', p.descricao, 'survey', p.levantamento, 'ownerId', p.owner_id, 'rev', p.rev,
      'deviceId', p.device_id, 'createdAt', p.created_at, 'updatedAt', p.updated_at, 'deletedAt', p.deleted_at)
    into r from rm.projects p where p.id = eid;
  elsif entity = 'track' then
    select jsonb_build_object('id', t.id, 'projectId', t.project_id, 'measurementId', t.measurement_id, 'name', t.name,
      'mode', t.mode, 'status', t.status, 'opts', t.settings, 'includeGaps', t.include_gaps, 'startedAt', t.started_at,
      'endedAt', t.ended_at, 'pointsTotal', t.points_total, 'pointsUsed', t.points_used, 'rejected', t.rejected,
      'rawFile', t.raw_file, 'rev', t.rev, 'deviceId', t.device_id, 'createdAt', t.created_at, 'updatedAt', t.updated_at,
      'deletedAt', t.deleted_at)
    into r from rm.gps_tracks t where t.id = eid;
  else
    raise exception 'Entidade desconhecida: %', entity using errcode = 'RM400';
  end if;
  return r;
end $$;

create or replace function rm.apply_op(op jsonb) returns jsonb
language plpgsql set search_path = rm, extensions, pg_temp as $$
declare
  entity text := op ->> 'entity';
  eid uuid := (op ->> 'id')::uuid;
  base int := (op ->> 'base_rev')::int;
  d jsonb := op -> 'data';
  cur int;
  n int;
  uid uuid := auth.uid();
  dev text := coalesce(d ->> 'deviceId', '');
  tbl text;
begin
  if uid is null then
    raise exception 'Sessão inválida.' using errcode = '42501';
  end if;
  if d is null then
    raise exception 'Operação sem dados.' using errcode = 'RM400';
  end if;

  tbl := case entity when 'measurement' then 'measurements' when 'pk_ref' then 'pk_refs' when 'project' then 'projects' when 'track' then 'gps_tracks' end;
  if tbl is null then
    raise exception 'Entidade desconhecida: %', entity using errcode = 'RM400';
  end if;
  -- revisão atual (o que o utilizador pode ver)…
  execute format('select rev from rm.%I where id = $1', tbl) into cur using eid;
  -- …e bloqueio da linha até ao fim da operação (FOR UPDATE só devolve linhas que o utilizador pode alterar)
  if cur is not null then
    execute format('select rev from rm.%I where id = $1 for update', tbl) into cur using eid;
    if cur is null then
      raise exception 'Sem permissão para alterar este registo.' using errcode = '42501';
    end if;
  end if;

  if cur is not null and base is distinct from cur then
    return jsonb_build_object('status', 'conflito', 'rev', cur, 'server', rm.entity_json(entity, eid));
  end if;

  if entity = 'measurement' then
    if cur is null then
      insert into rm.measurements (id, project_id, kind, name, geom, breaks, origin, length_m, area_m2, count_un, quantity, quantity_unit,
        width_m, multiplier, road_code, pk_start_m, pk_end_m, pk_quality, pk_source, gps_accuracy_m, track_id, calc_version, notes,
        created_by, created_by_name, updated_by, rev, device_id, created_at, updated_at, deleted_at, route)
      values (eid, (d ->> 'projectId')::uuid, (d ->> 'kind')::rm.measure_kind, coalesce(d ->> 'name', ''),
        rm.coords_to_geom((d ->> 'kind')::rm.measure_kind, d -> 'coords'),
        case when jsonb_typeof(d -> 'breaks') = 'array' then array(select jsonb_array_elements_text(d -> 'breaks')::int) end,
        d ->> 'origin', (d -> 'calc' ->> 'length_m')::float8, (d -> 'calc' ->> 'area_m2')::float8, (d -> 'calc' ->> 'count_un')::int,
        (d -> 'calc' ->> 'quantity')::float8, d -> 'calc' ->> 'unit',
        (d ->> 'width')::numeric, coalesce((d ->> 'multiplier')::numeric, 1), d ->> 'road', (d ->> 'pkStart')::numeric, (d ->> 'pkEnd')::numeric,
        d ->> 'pkQuality', d ->> 'pkSource', (d ->> 'gpsAccuracy')::real, (d ->> 'trackId')::uuid, coalesce((d ->> 'calcVersion')::int, 1),
        coalesce(d ->> 'notes', ''), uid, coalesce(d ->> 'createdBy', ''), uid, 1, dev,
        coalesce((d ->> 'createdAt')::timestamptz, now()), coalesce((d ->> 'updatedAt')::timestamptz, now()), (d ->> 'deletedAt')::timestamptz,
        case when jsonb_typeof(d -> 'route') = 'object' then d -> 'route' end);
    else
      update rm.measurements set
        name = coalesce(d ->> 'name', ''), geom = rm.coords_to_geom(kind, d -> 'coords'),
        breaks = case when jsonb_typeof(d -> 'breaks') = 'array' then array(select jsonb_array_elements_text(d -> 'breaks')::int) end,
        origin = d ->> 'origin', length_m = (d -> 'calc' ->> 'length_m')::float8, area_m2 = (d -> 'calc' ->> 'area_m2')::float8,
        count_un = (d -> 'calc' ->> 'count_un')::int, quantity = (d -> 'calc' ->> 'quantity')::float8, quantity_unit = d -> 'calc' ->> 'unit',
        width_m = (d ->> 'width')::numeric, multiplier = coalesce((d ->> 'multiplier')::numeric, 1), road_code = d ->> 'road',
        pk_start_m = (d ->> 'pkStart')::numeric, pk_end_m = (d ->> 'pkEnd')::numeric, pk_quality = d ->> 'pkQuality', pk_source = d ->> 'pkSource',
        gps_accuracy_m = (d ->> 'gpsAccuracy')::real, track_id = (d ->> 'trackId')::uuid, calc_version = coalesce((d ->> 'calcVersion')::int, calc_version),
        notes = coalesce(d ->> 'notes', ''), updated_by = uid, rev = cur + 1, device_id = dev,
        updated_at = coalesce((d ->> 'updatedAt')::timestamptz, now()), deleted_at = (d ->> 'deletedAt')::timestamptz,
        route = case when jsonb_typeof(d -> 'route') = 'object' then d -> 'route' end
      where id = eid;
    end if;

  elsif entity = 'pk_ref' then
    if cur is null then
      insert into rm.pk_refs (id, road_code, pk_m, geom, accuracy_m, direction, heading_deg, coord_source, observed_in, classification,
        source_entity, source_reference, status, observed_at, user_id, user_name, notes, rev, device_id, created_at, updated_at, deleted_at)
      values (eid, d ->> 'road', (d ->> 'pk')::numeric, ST_SetSRID(ST_MakePoint((d ->> 'lon')::float8, (d ->> 'lat')::float8), 4326),
        (d ->> 'accuracy')::real, d ->> 'direction', (d ->> 'heading')::real, d ->> 'coordSource', d ->> 'observedIn',
        coalesce(d ->> 'classification', 'observado')::rm.pk_class, d ->> 'sourceEntity', d ->> 'sourceReference',
        coalesce(d ->> 'status', 'por-validar')::rm.ref_status, (d ->> 'observedAt')::timestamptz, uid, coalesce(d ->> 'user', ''),
        coalesce(d ->> 'notes', ''), 1, dev, coalesce((d ->> 'createdAt')::timestamptz, now()), coalesce((d ->> 'updatedAt')::timestamptz, now()),
        (d ->> 'deletedAt')::timestamptz);
    else
      update rm.pk_refs set
        road_code = d ->> 'road', pk_m = (d ->> 'pk')::numeric, geom = ST_SetSRID(ST_MakePoint((d ->> 'lon')::float8, (d ->> 'lat')::float8), 4326),
        accuracy_m = (d ->> 'accuracy')::real, direction = d ->> 'direction', heading_deg = (d ->> 'heading')::real,
        coord_source = d ->> 'coordSource', observed_in = d ->> 'observedIn',
        classification = coalesce(d ->> 'classification', 'observado')::rm.pk_class, source_entity = d ->> 'sourceEntity',
        source_reference = d ->> 'sourceReference', status = coalesce(d ->> 'status', 'por-validar')::rm.ref_status,
        observed_at = (d ->> 'observedAt')::timestamptz, notes = coalesce(d ->> 'notes', ''), rev = cur + 1, device_id = dev,
        updated_at = coalesce((d ->> 'updatedAt')::timestamptz, now()), deleted_at = (d ->> 'deletedAt')::timestamptz
      where id = eid;
    end if;

  elsif entity = 'project' then
    if cur is null then
      insert into rm.projects (id, nome, descricao, levantamento, owner_id, rev, device_id, created_at, updated_at, deleted_at)
      values (eid, d ->> 'name', coalesce(d ->> 'description', ''),
        coalesce(case when jsonb_typeof(d -> 'survey') = 'object' then d -> 'survey' end, '{}'::jsonb),
        uid, 1, dev, coalesce((d ->> 'createdAt')::timestamptz, now()),
        coalesce((d ->> 'updatedAt')::timestamptz, now()), (d ->> 'deletedAt')::timestamptz);
    else
      -- 0007: a descrição e o levantamento só mudam quando vêm na operação (um cliente antigo que só
      -- muda o nome ou elimina/repõe o projeto já não os apaga)
      update rm.projects set nome = d ->> 'name',
        descricao = case when d ? 'description' then coalesce(d ->> 'description', '') else descricao end,
        levantamento = case when jsonb_typeof(d -> 'survey') = 'object' then d -> 'survey' else levantamento end,
        rev = cur + 1, device_id = dev,
        updated_at = coalesce((d ->> 'updatedAt')::timestamptz, now()), deleted_at = (d ->> 'deletedAt')::timestamptz
      where id = eid;
    end if;

  elsif entity = 'track' then
    if cur is null then
      insert into rm.gps_tracks (id, project_id, measurement_id, name, mode, status, settings, include_gaps, started_at, ended_at,
        points_total, points_used, rejected, raw_file, created_by, rev, device_id, created_at, updated_at, deleted_at)
      values (eid, (d ->> 'projectId')::uuid, (d ->> 'measurementId')::uuid, coalesce(d ->> 'name', ''), d ->> 'mode', d ->> 'status',
        coalesce(d -> 'opts', '{}'), coalesce((d ->> 'includeGaps')::boolean, false), (d ->> 'startedAt')::timestamptz, (d ->> 'endedAt')::timestamptz,
        coalesce((d ->> 'pointsTotal')::int, 0), coalesce((d ->> 'pointsUsed')::int, 0), coalesce(d -> 'rejected', '{}'), d ->> 'rawFile',
        uid, 1, dev, coalesce((d ->> 'createdAt')::timestamptz, (d ->> 'startedAt')::timestamptz, now()),
        coalesce((d ->> 'updatedAt')::timestamptz, now()), (d ->> 'deletedAt')::timestamptz);
    else
      update rm.gps_tracks set measurement_id = (d ->> 'measurementId')::uuid, name = coalesce(d ->> 'name', ''), mode = d ->> 'mode',
        status = d ->> 'status', settings = coalesce(d -> 'opts', '{}'), include_gaps = coalesce((d ->> 'includeGaps')::boolean, false),
        ended_at = (d ->> 'endedAt')::timestamptz, points_total = coalesce((d ->> 'pointsTotal')::int, 0),
        points_used = coalesce((d ->> 'pointsUsed')::int, 0), rejected = coalesce(d -> 'rejected', '{}'), raw_file = d ->> 'rawFile',
        rev = cur + 1, device_id = dev, updated_at = coalesce((d ->> 'updatedAt')::timestamptz, now()), deleted_at = (d ->> 'deletedAt')::timestamptz
      where id = eid;
    end if;
  end if;

  get diagnostics n = row_count;
  if n = 0 then
    -- a linha existe mas o RLS não permite alterá-la (ex.: leitor)
    raise exception 'Sem permissão para alterar este registo.' using errcode = '42501';
  end if;
  return jsonb_build_object('status', 'aplicada', 'rev', coalesce(cur, 0) + 1);
end $$;
