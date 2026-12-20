-- 0020: passadeira contada por barras de 0,50 × 3,00 m (decisão do utilizador, 2026-12-20).
--
-- Cada barra são 1,50 m² e a área é a soma das barras. A área envolvente não serve: muda conforme a passadeira
-- começa e acaba numa barra ou num intervalo. A outra passadeira continua × 1 e passa a dizer "Área realmente pintada".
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

  if not exists (select 1 from rm.paint_catalog where id = 'man-passadeiras-barra') then
    d := jsonb_build_object('type', 'manual', 'code', 'M11', 'group', 'Passadeiras', 'name', 'Passadeira por barras de 0,50 × 3,00 m (contar as barras pintadas)',
      'width', null, 'ratio', '', 'factor', 0.5 * 3, 'unit', 'un', 'source', 'Decisão da empresa (2026-12-20): 0,50 × 3,00 m por barra',
      'active', true, 'images', '[{"label": "", "hash": null}]'::jsonb, 'order', 59.5);
    insert into rm.paint_catalog (id, version, seq, data) values ('man-passadeiras-barra', 1, nextval('rm.prod_seq'), d);
    insert into rm.paint_catalog_versions (id, version, data, reason) values ('man-passadeiras-barra', 1, d, 'Passadeira contada por barras (migração 0020)');
  end if;

  select * into cur from rm.paint_catalog where id = 'man-passadeiras' for update;
  if found and cur.data ->> 'name' = 'Passadeiras (passagem para peões)' then
    d := jsonb_set(cur.data, '{name}', '"Passadeiras (passagem para peões) — Área realmente pintada"');
    update rm.paint_catalog set version = cur.version + 1, seq = nextval('rm.prod_seq'), data = d, updated_at = now(), updated_by = null where id = cur.id;
    insert into rm.paint_catalog_versions (id, version, data, reason) values (cur.id, cur.version + 1, d, 'Designação mais clara (migração 0020)');
  end if;
end $$;
