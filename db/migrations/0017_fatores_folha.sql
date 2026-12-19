-- 0017: fatores do catálogo iguais aos da folha de medições da empresa (Excel "FOLHA DE MEDIÇÕES", 2026-12-19).
--
-- Precisa da 0015 (e pode aplicar-se antes ou depois da 0016).
--   * Raias oblíquas (área envolvente) e Yellow Box: a folha DIVIDE a área envolvente por 4,5 ou 2,67; o catálogo multiplicava.
--   * Tracejadas: a folha usa o valor sem arredondar (0,10 m 2,5/1 = 0,0714286); o catálogo tinha-o a 3 casas (0,071).
--   * O triângulo de 3,22 m² é, na folha, o de H = 6,00 m.
-- Cada elemento fica com uma versão nova; as medições já feitas mantêm a versão e o fator que tinham.
-- Um elemento cujo fator já tenha sido mudado por quem gere o catálogo não é alterado. Pode repetir-se.

do $$
declare
  r record;
  cur record;
  d jsonb;
begin
  if to_regclass('rm.paint_catalog') is null then
    raise exception 'Aplique primeiro a migração 0015_producao.sql.';
  end if;
  perform pg_advisory_xact_lock(hashtext('rm.prod'));
  for r in
    select * from (values
      ('lbt-010-2.5-1', 0.071, 0.1*2.5/3.5, '', ''), ('lbt-010-2-5', 0.029, 0.1*2/7, '', ''), ('lbt-010-4-10', 0.029, 0.1*4/14, '', ''),
      ('lbt-010-5-2', 0.071, 0.1*5/7, '', ''), ('lbt-010-3-4', 0.043, 0.1*3/7, '', ''), ('lbt-010-1.5-2', 0.043, 0.1*1.5/3.5, '', ''),
      ('lbt-012-5-2', 0.086, 0.12*5/7, '', ''), ('lbt-012-4-10', 0.034, 0.12*4/14, '', ''), ('lbt-012-3-4', 0.051, 0.12*3/7, '', ''),
      ('lbt-012-1.5-2', 0.051, 0.12*1.5/3.5, '', ''), ('lbt-012-2.5-1', 0.086, 0.12*2.5/3.5, '', ''), ('lbt-012-2-5', 0.034, 0.12*2/7, '', ''),
      ('lbt-012-10-4', 0.086, 0.12*10/14, '', ''),
      ('lbt-015-10-4', 0.107, 0.15*10/14, '', ''), ('lbt-015-4-10', 0.043, 0.15*4/14, '', ''), ('lbt-015-5-2', 0.107, 0.15*5/7, '', ''),
      ('lbt-015-1.5-2', 0.064, 0.15*1.5/3.5, '', ''),
      ('lbt-020-1.5-2', 0.086, 0.2*1.5/3.5, '', ''), ('lbt-020-40-30cm', 0.114, 0.2*40/70, '', ''), ('lbt-020-5-2', 0.143, 0.2*5/7, '', ''),
      ('lbt-025-1.5-2', 0.107, 0.25*1.5/3.5, '', ''), ('lbt-025-5-2', 0.179, 0.25*5/7, '', ''), ('lbt-025-10-4', 0.179, 0.25*10/14, '', ''),
      ('lbt-025-40-30cm', 0.143, 0.25*40/70, '', ''),
      ('lbt-030-1.5-2', 0.129, 0.3*1.5/3.5, '', ''), ('lbt-030-3-4', 0.129, 0.3*3/7, '', ''), ('lbt-030-40-30cm', 0.171, 0.3*40/70, '', ''),
      ('man-raias-030', 4.5, 1/4.5, 'Raias oblíquas — Área envolvente (0,30 m)', 'Raias oblíquas — Área envolvente (0,30 m), dividida por 4,5'),
      ('man-raias-050', 2.67, 1/2.67, 'Raias oblíquas — Área envolvente (0,50 m)', 'Raias oblíquas — Área envolvente (0,50 m), dividida por 2,67'),
      ('man-yellow-box', 2.67, 1/2.67, 'Yellow Box (traço c/ largura 0,15 m)', 'Yellow Box (traço c/ largura 0,15 m), área envolvente dividida por 2,67'),
      ('man-triangulo-322', 3.22, 3.22, 'Triângulo de cedência (outro formato — 3,22 m²)', 'Triângulo de cedência — H = 6,00 m')
    ) x(id, de, para, nome, novo)
  loop
    select * into cur from rm.paint_catalog where id = r.id for update;
    continue when not found or (cur.data ->> 'factor')::numeric is distinct from r.de;
    d := jsonb_set(cur.data, '{factor}', to_jsonb(trim_scale(round(r.para, 10))));
    if r.nome <> '' and d ->> 'name' = r.nome then
      d := jsonb_set(d, '{name}', to_jsonb(r.novo));
    end if;
    continue when d = cur.data;
    update rm.paint_catalog set version = cur.version + 1, seq = nextval('rm.prod_seq'), data = d, updated_at = now(), updated_by = null where id = r.id;
    insert into rm.paint_catalog_versions (id, version, data, reason) values (r.id, cur.version + 1, d, 'Cálculo igual ao da folha de medições da empresa (migração 0017)');
  end loop;
end $$;
