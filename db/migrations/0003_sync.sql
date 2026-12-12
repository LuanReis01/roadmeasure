-- RoadMeasure — 0003: auditoria, regras de integridade e sincronização
--
-- Gatilhos (aplicam-se a qualquer escrita, pela API ou pelas funções de sincronização):
--   * revisão: cada alteração tem de ter rev = rev anterior + 1 (sem sobreposições silenciosas);
--   * campos imutáveis: id, created_at, autor, projeto;
--   * sem eliminação física (exceto manutenção explícita: set rm.allow_delete = 'on');
--   * referência PK "oficial" só por um validador e com fonte identificada;
--   * histórico (quem, quando, o quê) e registo de alterações escritos pelo servidor.
-- Sincronização:
--   * rm.sync_push(ops): aplica operações do cliente; idempotente por op_id; conflito quando a
--     revisão de base não é a atual (nunca sobrepõe); permissões verificadas pelo RLS;
--   * rm.sync_pull(cursor): devolve o estado atual de tudo o que mudou desde o cursor.

-- ─────────────────────────────── perfis automáticos ───────────────────────────────
create function rm.handle_new_user() returns trigger
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  insert into rm.profiles (id, nome)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data ->> 'nome'), ''), new.email, 'utilizador'))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger rm_novo_utilizador after insert on auth.users for each row execute function rm.handle_new_user();

-- o criador de um projeto fica como dono
create function rm.tg_project_owner() returns trigger
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  insert into rm.project_members (project_id, user_id, role) values (new.id, new.owner_id, 'dono')
  on conflict (project_id, user_id) do update set role = 'dono';
  return new;
end $$;
create trigger projeto_dono after insert on rm.projects for each row execute function rm.tg_project_owner();

-- ─────────────────────────────── regras de integridade ───────────────────────────────
create function rm.tg_guard() returns trigger
language plpgsql set search_path = rm, extensions, pg_temp as $$
declare
  o jsonb;
  n jsonb := to_jsonb(new);
  k text;
begin
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    if new.rev is distinct from old.rev + 1 then
      raise exception 'Revisão inválida (atual %, recebida %): a alteração tem de partir da versão atual.', old.rev, new.rev
        using errcode = 'RM409';
    end if;
    foreach k in array array['id', 'created_at', 'created_by', 'project_id', 'owner_id', 'user_id'] loop
      if o ? k and (o -> k) is distinct from (n -> k) then
        raise exception 'O campo % não pode ser alterado.', k using errcode = 'RM403';
      end if;
    end loop;
  end if;
  if tg_table_name = 'pk_refs' and n ->> 'classification' = 'oficial'
     and (tg_op = 'INSERT' or o ->> 'classification' is distinct from 'oficial') and not rm.is_validator() then
    raise exception 'Só um validador pode classificar uma referência como oficial.' using errcode = 'RM403';
  end if;
  -- hora do servidor (para auditoria), quando a tabela a tem
  if n ? 'server_updated_at' then
    new := jsonb_populate_record(new, jsonb_build_object('server_updated_at', now()));
  end if;
  return new;
end $$;

create function rm.tg_no_delete() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('rm.allow_delete', true), '') <> 'on' then
    raise exception 'Eliminação física não permitida em %: use deleted_at (eliminação lógica).', tg_table_name
      using errcode = 'RM403';
  end if;
  return old;
end $$;

-- ─────────────────────────────── histórico e registo de alterações ───────────────────────────────
create function rm.tg_audit() returns trigger
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  entity text := tg_argv[0];
  n jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  changes jsonb := '{}';
  k text;
  act text := nullif(current_setting('rm.action', true), '');
  proj uuid := case when entity = 'project' then new.id else (n ->> 'project_id')::uuid end;
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if k not in ('rev', 'updated_at', 'server_updated_at', 'device_id', 'updated_by') and (o -> k) is distinct from (n -> k) then
        changes := changes || jsonb_build_object(k, jsonb_build_object('from', o -> k, 'to', n -> k));
      end if;
    end loop;
  end if;
  if act is null then
    act := case
      when tg_op = 'INSERT' then 'criada'
      when (o ->> 'deleted_at') is null and (n ->> 'deleted_at') is not null then 'apagada'
      when (o ->> 'deleted_at') is not null and (n ->> 'deleted_at') is null then 'reposta'
      when entity = 'pk_ref' and (o ->> 'status') is distinct from (n ->> 'status') then
        case n ->> 'status' when 'validada' then 'validada' when 'rejeitada' then 'rejeitada' else 'reposta' end
      else 'editada' end;
  end if;
  insert into rm.history (entity, entity_id, project_id, rev, user_id, device_id, action, changes, reason)
  values (entity, new.id, proj, new.rev, auth.uid(), n ->> 'device_id', act, changes, coalesce(current_setting('rm.reason', true), ''));
  insert into rm.change_log (entity, entity_id, project_id, rev) values (entity, new.id, proj, new.rev);
  return null;
end $$;

do $$
declare
  t record;
begin
  for t in select * from (values ('projects', 'project'), ('measurements', 'measurement'), ('gps_tracks', 'track'), ('pk_refs', 'pk_ref')) v(tbl, ent) loop
    execute format('create trigger guard before insert or update on rm.%I for each row execute function rm.tg_guard()', t.tbl);
    execute format('create trigger audit after insert or update on rm.%I for each row execute function rm.tg_audit(%L)', t.tbl, t.ent);
    execute format('create trigger no_delete before delete on rm.%I for each row execute function rm.tg_no_delete()', t.tbl);
  end loop;
  for t in select * from (values ('history'), ('change_log'), ('files'), ('pk_datasets'), ('pk_markers'), ('pk_axes')) v(tbl) loop
    execute format('create trigger no_delete before delete on rm.%I for each row execute function rm.tg_no_delete()', t.tbl);
  end loop;
end $$;

-- ─────────────────────────────── conversão geometria ↔ cliente ───────────────────────────────
-- coords do cliente ([[lon, lat], …]) → geometria. Área: anel fechado; pontos: MultiPoint.
create function rm.coords_to_geom(kind rm.measure_kind, coords jsonb) returns extensions.geometry
language plpgsql immutable set search_path = rm, extensions, pg_temp as $$
declare
  ring jsonb := coords;
begin
  if kind = 'area' then
    if ring -> 0 is distinct from ring -> (jsonb_array_length(ring) - 1) then
      ring := ring || jsonb_build_array(ring -> 0);
    end if;
    return ST_SetSRID(ST_GeomFromGeoJSON(jsonb_build_object('type', 'Polygon', 'coordinates', jsonb_build_array(ring))), 4326);
  elsif kind = 'pontos' then
    return ST_SetSRID(ST_GeomFromGeoJSON(jsonb_build_object('type', 'MultiPoint', 'coordinates', coords)), 4326);
  end if;
  return ST_SetSRID(ST_GeomFromGeoJSON(jsonb_build_object('type', 'LineString', 'coordinates', coords)), 4326);
end $$;

-- geometria → coords do cliente (área: anel aberto, como a aplicação desenha)
create function rm.geom_to_coords(g extensions.geometry) returns jsonb
language plpgsql immutable set search_path = rm, extensions, pg_temp as $$
declare
  j jsonb := ST_AsGeoJSON(g, 15)::jsonb;
  ring jsonb;
begin
  if j ->> 'type' = 'Polygon' then
    ring := j -> 'coordinates' -> 0;
    return ring - (jsonb_array_length(ring) - 1);
  end if;
  return j -> 'coordinates';
end $$;

-- ─────────────────────────────── representação para o cliente ───────────────────────────────
-- (mesmos nomes de campos que o IndexedDB; security invoker → o RLS decide o que é visível)
create function rm.entity_json(entity text, eid uuid) returns jsonb
language plpgsql stable set search_path = rm, extensions, pg_temp as $$
declare
  r jsonb;
begin
  if entity = 'measurement' then
    select jsonb_build_object(
      'id', m.id, 'projectId', m.project_id, 'name', m.name, 'kind', m.kind, 'coords', rm.geom_to_coords(m.geom),
      'breaks', to_jsonb(m.breaks), 'origin', m.origin, 'width', m.width_m, 'multiplier', m.multiplier, 'notes', m.notes,
      'road', m.road_code, 'pkStart', m.pk_start_m, 'pkEnd', m.pk_end_m, 'pkQuality', m.pk_quality, 'pkSource', m.pk_source,
      'gpsAccuracy', m.gps_accuracy_m, 'trackId', m.track_id, 'calcVersion', m.calc_version,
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
    select jsonb_build_object('id', p.id, 'name', p.nome, 'description', p.descricao, 'ownerId', p.owner_id, 'rev', p.rev,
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

-- ─────────────────────────────── aplicar uma operação ───────────────────────────────
-- Devolve {status: 'aplicada'|'conflito', rev, server?}. Erros (permissão, validação) são exceções.
create function rm.apply_op(op jsonb) returns jsonb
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
        created_by, created_by_name, updated_by, rev, device_id, created_at, updated_at, deleted_at)
      values (eid, (d ->> 'projectId')::uuid, (d ->> 'kind')::rm.measure_kind, coalesce(d ->> 'name', ''),
        rm.coords_to_geom((d ->> 'kind')::rm.measure_kind, d -> 'coords'),
        case when jsonb_typeof(d -> 'breaks') = 'array' then array(select jsonb_array_elements_text(d -> 'breaks')::int) end,
        d ->> 'origin', (d -> 'calc' ->> 'length_m')::float8, (d -> 'calc' ->> 'area_m2')::float8, (d -> 'calc' ->> 'count_un')::int,
        (d -> 'calc' ->> 'quantity')::float8, d -> 'calc' ->> 'unit',
        (d ->> 'width')::numeric, coalesce((d ->> 'multiplier')::numeric, 1), d ->> 'road', (d ->> 'pkStart')::numeric, (d ->> 'pkEnd')::numeric,
        d ->> 'pkQuality', d ->> 'pkSource', (d ->> 'gpsAccuracy')::real, (d ->> 'trackId')::uuid, coalesce((d ->> 'calcVersion')::int, 1),
        coalesce(d ->> 'notes', ''), uid, coalesce(d ->> 'createdBy', ''), uid, 1, dev,
        coalesce((d ->> 'createdAt')::timestamptz, now()), coalesce((d ->> 'updatedAt')::timestamptz, now()), (d ->> 'deletedAt')::timestamptz);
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
        updated_at = coalesce((d ->> 'updatedAt')::timestamptz, now()), deleted_at = (d ->> 'deletedAt')::timestamptz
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
      insert into rm.projects (id, nome, descricao, owner_id, rev, device_id, created_at, updated_at, deleted_at)
      values (eid, d ->> 'name', coalesce(d ->> 'description', ''), uid, 1, dev, coalesce((d ->> 'createdAt')::timestamptz, now()),
        coalesce((d ->> 'updatedAt')::timestamptz, now()), (d ->> 'deletedAt')::timestamptz);
    else
      update rm.projects set nome = d ->> 'name', descricao = coalesce(d ->> 'description', ''), rev = cur + 1, device_id = dev,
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

-- ─────────────────────────────── envio (cliente → servidor) ───────────────────────────────
-- ops: [{op_id, entity: measurement|pk_ref|project|track, id, base_rev (null ao criar), data, reason?, action?}]
-- Resultado por operação: aplicada | conflito (com a versão do servidor) | duplicada (já aplicada antes,
-- devolve o resultado original) | recusada (erro de permissão ou validação; pode ser corrigida e reenviada).
create function rm.sync_push(ops jsonb) returns jsonb
language plpgsql set search_path = rm, extensions, pg_temp as $$
declare
  op jsonb;
  res jsonb;
  prev jsonb;
  out jsonb := '[]';
  opid uuid;
begin
  if jsonb_typeof(ops) <> 'array' then
    raise exception 'ops tem de ser uma lista.' using errcode = 'RM400';
  end if;
  for op in select * from jsonb_array_elements(ops) loop
    opid := (op ->> 'op_id')::uuid;
    select result into prev from rm.sync_ops where op_id = opid;
    if prev is not null then
      out := out || jsonb_build_array(prev || jsonb_build_object('duplicada', true));
      continue;
    end if;
    begin
      perform set_config('rm.reason', coalesce(op ->> 'reason', ''), true);
      perform set_config('rm.action', coalesce(op ->> 'action', ''), true);
      res := jsonb_build_object('op_id', opid, 'entity', op ->> 'entity', 'id', op ->> 'id') || rm.apply_op(op);
      insert into rm.sync_ops (op_id, user_id, result) values (opid, auth.uid(), res);
    exception when others then
      -- a operação é anulada por inteiro (subtransação); não fica registada, pode ser reenviada
      res := jsonb_build_object('op_id', opid, 'entity', op ->> 'entity', 'id', op ->> 'id', 'status', 'recusada',
        'error', sqlerrm, 'code', sqlstate);
    end;
    perform set_config('rm.reason', '', true);
    perform set_config('rm.action', '', true);
    out := out || jsonb_build_array(res);
  end loop;
  return out;
end $$;

-- ─────────────────────────────── receção (servidor → cliente) ───────────────────────────────
-- Cursor = xmin da fotografia da transação (xid8, em texto). Devolve as alterações de transações
-- concluídas desde o cursor anterior: nenhuma alteração confirmada mais tarde é saltada.
-- p_project: receção completa de um projeto (ex.: depois de ser adicionado como membro).
create function rm.sync_pull(since text default '0', p_project uuid default null) returns jsonb
language plpgsql stable set search_path = rm, extensions, pg_temp as $$
declare
  upto xid8 := pg_snapshot_xmin(pg_current_snapshot());
  changes jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('entity', c.entity, 'id', c.entity_id, 'rev', c.rev, 'data', c.data) order by c.seq), '[]')
  into changes
  from (
    select l.seq, l.entity, l.entity_id, l.rev, rm.entity_json(l.entity, l.entity_id) as data
    from (
      select distinct on (entity, entity_id) seq, entity, entity_id, rev
      from rm.change_log
      where (p_project is null and tx >= since::xid8 and tx < upto)
         or (p_project is not null and (project_id = p_project or entity_id = p_project))
      order by entity, entity_id, seq desc
    ) l
  ) c
  where c.data is not null;
  return jsonb_build_object('cursor', upto::text, 'changes', changes);
end $$;

-- ─────────────────────────────── verificação independente ───────────────────────────────
-- Compara o comprimento calculado pelo RoadMeasure com o do PostGIS (geografia, elipsoide WGS84).
create view rm.measurement_checks with (security_invoker = true) as
select m.id, m.kind, m.length_m,
  case when m.kind in ('linha', 'distancia') then extensions.ST_Length(m.geom::extensions.geography)
       when m.kind = 'area' then extensions.ST_Perimeter(m.geom::extensions.geography) end as postgis_length_m,
  m.area_m2,
  case when m.kind = 'area' then extensions.ST_Area(m.geom::extensions.geography) end as postgis_area_m2
from rm.measurements m;

-- funções: nada executável por omissão (PUBLIC); só o necessário para utilizadores autenticados
revoke all on all functions in schema rm from public;
grant execute on function rm.role_in(uuid), rm.can_read(uuid), rm.can_write(uuid), rm.is_owner(uuid), rm.is_validator(), rm.shares_project(uuid) to authenticated;
grant select on rm.measurement_checks to authenticated;
grant execute on function rm.sync_push(jsonb), rm.sync_pull(text, uuid), rm.apply_op(jsonb), rm.entity_json(text, uuid),
  rm.coords_to_geom(rm.measure_kind, jsonb), rm.geom_to_coords(extensions.geometry) to authenticated;
