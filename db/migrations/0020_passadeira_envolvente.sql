-- 0020: passadeira medida pela área envolvente, dividida por 2 (decisão do utilizador, 2026-12-20).
--
-- Barras de 0,50 m afastadas 0,50 m (marca M11): metade da área contornada é pintada. A outra passadeira continua × 1
-- e passa a dizer "Área realmente pintada", para não se confundirem.
-- Precisa da 0015 (a ordem em relação às seguintes é indiferente). Não destrutiva, pode repetir-se; as medições já feitas não mudam.

do $$
declare
  cur record;
  d jsonb;
begin
  if to_regclass('rm.paint_catalog') is null then
    raise exception 'Aplique primeiro a migração 0015_producao.sql.';
  end if;
  perform pg_advisory_xact_lock(hashtext('rm.prod'));

  if not exists (select 1 from rm.paint_catalog where id = 'man-passadeiras-env') then
    d := jsonb_build_object('type', 'manual', 'code', 'M11', 'group', 'Passadeiras', 'name', 'Passadeiras — Área envolvente, dividida por 2 (contornar a passadeira inteira)',
      'width', null, 'ratio', '', 'factor', 0.5, 'unit', 'm²', 'source', 'Decisão da empresa (2026-12-20): barras de 0,50 m afastadas 0,50 m',
      'active', true, 'images', '[{"label": "", "hash": null}]'::jsonb, 'order', 60.1);
    insert into rm.paint_catalog (id, version, seq, data) values ('man-passadeiras-env', 1, nextval('rm.prod_seq'), d);
    insert into rm.paint_catalog_versions (id, version, data, reason) values ('man-passadeiras-env', 1, d, 'Passadeira pela área envolvente (migração 0020)');
  end if;

  select * into cur from rm.paint_catalog where id = 'man-passadeiras' for update;
  if found and cur.data ->> 'name' = 'Passadeiras (passagem para peões)' then
    d := jsonb_set(cur.data, '{name}', '"Passadeiras (passagem para peões) — Área realmente pintada"');
    update rm.paint_catalog set version = cur.version + 1, seq = nextval('rm.prod_seq'), data = d, updated_at = now(), updated_by = null where id = cur.id;
    insert into rm.paint_catalog_versions (id, version, data, reason) values (cur.id, cur.version + 1, d, 'Designação mais clara (migração 0020)');
  end if;
end $$;
