-- RoadMeasure — 0009: inventário de elementos (E9)
--
-- NÃO destrutiva:
--   * nova tabela rm.elements (sinais, marcas, equipamentos… — categorias genéricas, decisão D4):
--     ponto ou linha, estrada, sentido, PK com proveniência (calculado/manual) e qualidade, estado,
--     notas, precisão, origem da posição, levantamentos ligados (sem duplicar), autor;
--   * "apagar" = arquivar (archived_at): nada é apagado (não há DELETE: gatilho no_delete);
--   * histórico e registo de alterações pelos mesmos gatilhos das outras entidades (0003);
--   * permissões pelas regras dos projetos: membros leem, dono/editor escrevem;
--   * rm.entity_json e rm.apply_op passam a tratar a entidade 'element' (o resto igual a 0007).
-- Pode ser aplicada mais de uma vez sem efeitos adicionais.

create table if not exists rm.elements (
  id               uuid primary key,
  project_id       uuid not null references rm.projects (id),
  category         text not null check (length(category) between 1 and 120),
  type             text not null check (length(type) between 1 and 120),
  geom_kind        text not null check (geom_kind in ('ponto', 'linha')),
  coords           jsonb not null,
  road             text not null default '',
  sentido          text check (sentido in ('crescente', 'decrescente', 'ambos')),
  pk               numeric,
  pk_end           numeric,
  pk_source        text check (pk_source in ('calculado', 'manual')),
  pk_quality       text,
  state            text not null check (state in ('bom', 'razoavel', 'mau', 'em-falta', 'a-verificar')),
  notes            text not null default '' check (length(notes) <= 4000),
  accuracy         double precision check (accuracy is null or accuracy >= 0),
  origin           text not null check (origin in ('gps', 'mapa')),
  surveys          uuid[] not null default '{}',
  created_by       uuid not null references rm.profiles (id),
  created_by_name  text not null default '',
  updated_by_name  text not null default '',
  rev              int not null default 1 check (rev >= 1),
  device_id        text not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  archived_at      timestamptz,
  constraint elements_coords_validas check (
    jsonb_typeof(coords) = 'array'
    and ((geom_kind = 'ponto' and jsonb_array_length(coords) = 1) or (geom_kind = 'linha' and jsonb_array_length(coords) between 2 and 5000))
  )
);
create index if not exists elements_project_idx on rm.elements (project_id);

alter table rm.elements enable row level security;
drop policy if exists ele_ler on rm.elements;
drop policy if exists ele_criar on rm.elements;
drop policy if exists ele_alterar on rm.elements;
create policy ele_ler on rm.elements for select to authenticated using (rm.can_read(project_id));
create policy ele_criar on rm.elements for insert to authenticated with check (rm.can_write(project_id) and created_by = auth.uid());
create policy ele_alterar on rm.elements for update to authenticated using (rm.can_write(project_id)) with check (rm.can_write(project_id));
grant select, insert, update on rm.elements to authenticated;

drop trigger if exists guard on rm.elements;
drop trigger if exists audit on rm.elements;
drop trigger if exists no_delete on rm.elements;
create trigger guard before insert or update on rm.elements for each row execute function rm.tg_guard();
create trigger audit after insert or update on rm.elements for each row execute function rm.tg_audit('element');
create trigger no_delete before delete on rm.elements for each row execute function rm.tg_no_delete();

-- lista de uuid a partir de um array JSON (ignora valores que não são uuid)
create or replace function rm.uuid_list(j jsonb) returns uuid[]
language sql immutable set search_path = rm, pg_temp as $$
  select coalesce(array_agg(distinct x::uuid), '{}')
  from jsonb_array_elements_text(case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end) x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;
revoke all on function rm.uuid_list(jsonb) from public, anon;
grant execute on function rm.uuid_list(jsonb) to authenticated;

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
  elsif entity = 'element' then
    select jsonb_build_object('id', e.id, 'projectId', e.project_id, 'category', e.category, 'type', e.type, 'geomKind', e.geom_kind,
      'coords', e.coords, 'road', e.road, 'sentido', e.sentido, 'pk', e.pk, 'pkEnd', e.pk_end, 'pkSource', e.pk_source,
      'pkQuality', e.pk_quality, 'state', e.state, 'notes', e.notes, 'accuracy', e.accuracy, 'origin', e.origin,
      'surveys', to_jsonb(e.surveys), 'createdBy', e.created_by_name, 'updatedBy', e.updated_by_name, 'rev', e.rev,
      'deviceId', e.device_id, 'createdAt', e.created_at, 'updatedAt', e.updated_at, 'archivedAt', e.archived_at)
    into r from rm.elements e where e.id = eid;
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

  tbl := case entity when 'measurement' then 'measurements' when 'pk_ref' then 'pk_refs' when 'project' then 'projects' when 'track' then 'gps_tracks' when 'element' then 'elements' end;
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
  elsif entity = 'element' then
    if cur is null then
      insert into rm.elements (id, project_id, category, type, geom_kind, coords, road, sentido, pk, pk_end, pk_source, pk_quality,
        state, notes, accuracy, origin, surveys, created_by, created_by_name, updated_by_name, rev, device_id, created_at, updated_at, archived_at)
      values (eid, (d ->> 'projectId')::uuid, d ->> 'category', d ->> 'type', d ->> 'geomKind', d -> 'coords', coalesce(d ->> 'road', ''),
        d ->> 'sentido', (d ->> 'pk')::numeric, (d ->> 'pkEnd')::numeric, d ->> 'pkSource', d ->> 'pkQuality', d ->> 'state',
        coalesce(d ->> 'notes', ''), (d ->> 'accuracy')::double precision, d ->> 'origin', rm.uuid_list(d -> 'surveys'),
        uid, coalesce(d ->> 'createdBy', ''), coalesce(d ->> 'updatedBy', ''), 1, dev, coalesce((d ->> 'createdAt')::timestamptz, now()),
        coalesce((d ->> 'updatedAt')::timestamptz, now()), (d ->> 'archivedAt')::timestamptz);
    else
      update rm.elements set category = d ->> 'category', type = d ->> 'type', geom_kind = d ->> 'geomKind', coords = d -> 'coords',
        road = coalesce(d ->> 'road', ''), sentido = d ->> 'sentido', pk = (d ->> 'pk')::numeric, pk_end = (d ->> 'pkEnd')::numeric,
        pk_source = d ->> 'pkSource', pk_quality = d ->> 'pkQuality', state = d ->> 'state', notes = coalesce(d ->> 'notes', ''),
        accuracy = (d ->> 'accuracy')::double precision, origin = d ->> 'origin', surveys = rm.uuid_list(d -> 'surveys'),
        updated_by_name = coalesce(d ->> 'updatedBy', ''), rev = cur + 1, device_id = dev,
        updated_at = coalesce((d ->> 'updatedAt')::timestamptz, now()), archived_at = (d ->> 'archivedAt')::timestamptz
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
