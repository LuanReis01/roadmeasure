-- 0018: bandas cromáticas contam a dobrar (decisão do utilizador, 2026-12-19; é o que faz a fórmula da folha de medições da empresa).
--
-- Precisa da 0015 (a ordem em relação à 0016 e à 0017 é indiferente). Cria uma versão nova de um elemento;
-- as medições já feitas mantêm o fator que tinham. Se o fator já tiver sido mudado à mão, não altera nada. Pode repetir-se.

do $$
declare
  cur record;
  d jsonb;
begin
  if to_regclass('rm.paint_catalog') is null then
    raise exception 'Aplique primeiro a migração 0015_producao.sql.';
  end if;
  perform pg_advisory_xact_lock(hashtext('rm.prod'));
  select * into cur from rm.paint_catalog where id = 'man-bandas' for update;
  if not found or (cur.data ->> 'factor')::numeric is distinct from 1 then
    return;
  end if;
  d := jsonb_set(cur.data, '{factor}', '2');
  if d ->> 'name' = 'Bandas cromáticas' then
    d := jsonb_set(d, '{name}', '"Bandas cromáticas (contam a dobrar)"');
  end if;
  update rm.paint_catalog set version = cur.version + 1, seq = nextval('rm.prod_seq'), data = d, updated_at = now(), updated_by = null where id = cur.id;
  insert into rm.paint_catalog_versions (id, version, data, reason) values (cur.id, cur.version + 1, d, 'Bandas cromáticas contam a dobrar (migração 0018)');
end $$;
