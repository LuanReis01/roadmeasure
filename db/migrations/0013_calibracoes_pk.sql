-- RoadMeasure — 0013: histórico das calibrações de PK
--
-- Não é destrutiva e pode ser aplicada mais do que uma vez. Só acrescenta uma tabela e duas funções;
-- nenhuma tabela, regra ou função existente é alterada. Não depende da 0012.
--   * cada registo descreve uma alteração já feita (PK anterior, PK confirmado, troço, método, autor);
--   * só se acrescenta: não há função nem permissão para alterar ou apagar um registo;
--   * os PK confirmados continuam em rm.pk_refs; os dados originais importados nunca mudam.

create table if not exists rm.pk_calibrations (
  id          uuid primary key,
  seq         bigint generated always as identity unique,  -- ordem de chegada (cursor da receção)
  ref_id      uuid not null references rm.pk_refs (id),
  road_code   text not null check (length(road_code) between 1 and 40),
  kind        text not null check (kind in ('confirmacao', 'correcao', 'validacao', 'reversao', 'reposicao')),
  result      text not null check (result in ('aplicada', 'pendente-validacao', 'sem-efeito', 'revertida')),
  pk_m        numeric(10, 3) not null check (pk_m >= 0),
  at          timestamptz not null,
  user_id     uuid not null references rm.profiles (id),
  data        jsonb not null check (jsonb_typeof(data) = 'object' and length(data::text) <= 8000),
  created_at  timestamptz not null default now()
);
create index if not exists pk_calibrations_road on rm.pk_calibrations (road_code, at);
create index if not exists pk_calibrations_ref on rm.pk_calibrations (ref_id);

alter table rm.pk_calibrations enable row level security;
-- só pelas funções abaixo
revoke all on rm.pk_calibrations from public, anon, authenticated;

-- nem o dono da tabela altera ou apaga por engano
create or replace function rm.tg_calib_append_only() returns trigger
language plpgsql set search_path = rm, pg_temp as $$
begin
  raise exception 'O histórico de calibrações não se altera nem se apaga.' using errcode = '42501';
end $$;
drop trigger if exists calib_append_only on rm.pk_calibrations;
create trigger calib_append_only before update or delete on rm.pk_calibrations for each row execute function rm.tg_calib_append_only();

-- Acrescenta registos. Repetir o envio não duplica. Devolve [{id, status, error?}], um por registo.
create or replace function rm.pk_calib_push(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  me uuid := auth.uid();
  it jsonb;
  out jsonb := '[]';
  owner uuid;
begin
  if me is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then
    raise exception 'Pedido inválido.' using errcode = 'RM400';
  end if;
  -- um envio de cada vez: assim quem recebe por "seq" nunca salta um registo ainda por confirmar
  perform pg_advisory_xact_lock(hashtext('rm.pk_calibrations'));
  for it in select * from jsonb_array_elements(p_items) loop
    begin
      insert into rm.pk_calibrations (id, ref_id, road_code, kind, result, pk_m, at, user_id, data)
        values ((it ->> 'id')::uuid, (it ->> 'refId')::uuid, it ->> 'road', it ->> 'kind', it ->> 'result', (it ->> 'pkConfirmed')::numeric,
          (it ->> 'at')::timestamptz, me, it - 'syncedAt')
        on conflict (id) do nothing;
      select user_id into owner from rm.pk_calibrations where id = (it ->> 'id')::uuid;
      if owner = me then
        out := out || jsonb_build_object('id', it ->> 'id', 'status', 'aplicada');
      else
        out := out || jsonb_build_object('id', it ->> 'id', 'status', 'recusada', 'error', 'Este registo já existe, criado por outra pessoa.');
      end if;
    exception when data_exception or integrity_constraint_violation then
      out := out || jsonb_build_object('id', it ->> 'id', 'status', 'recusada', 'error', sqlerrm);
    end;
  end loop;
  return out;
end $$;

-- Registos chegados depois de p_since, por ordem de chegada.
create or replace function rm.pk_calib_pull(p_since bigint default 0, p_limit int default 500) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
declare
  r jsonb;
begin
  if auth.uid() is null then raise exception 'Sem sessão.' using errcode = '42501'; end if;
  select jsonb_build_object('cursor', coalesce(max(x.seq), p_since), 'items', coalesce(jsonb_agg(x.data order by x.seq), '[]'::jsonb)) into r
    from (select seq, data from rm.pk_calibrations where seq > p_since order by seq limit least(greatest(p_limit, 1), 500)) x;
  return r;
end $$;

revoke all on function rm.tg_calib_append_only(), rm.pk_calib_push(jsonb), rm.pk_calib_pull(bigint, int) from public, anon, authenticated;
grant execute on function rm.pk_calib_push(jsonb), rm.pk_calib_pull(bigint, int) to authenticated;
