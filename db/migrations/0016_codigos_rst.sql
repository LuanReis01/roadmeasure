-- 0016: códigos do catálogo iguais aos do Regulamento de Sinalização do Trânsito em vigor
-- (Decreto Regulamentar 22-A/98, com a redação do DR 6/2019 e da Declaração de Retificação 60-A/2019, artigos 60.º a 64.º).
--
-- Precisa da 0015. Só muda códigos (e o "M18" dentro de uma designação): não toca em fatores, unidades nem imagens.
-- Cada elemento fica com uma versão nova; as medições já feitas mantêm a versão e o código que tinham.
-- Um elemento cujo código já tenha sido mudado por quem gere o catálogo não é alterado. Pode repetir-se.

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
      -- guias: M19 (M6 e M6a são linhas de abrandamento e de aceleração; M18 são listras amarelas e pretas)
      ('guia-cont-010', 'M6', 'M19'), ('guia-cont-012', 'M6', 'M19'), ('guia-cont-015', 'M6', 'M19'), ('guia-cont-020', 'M6', 'M19'), ('guia-cont-025', 'M6', 'M19'),
      ('guia-dent-010', 'M6a', 'M19'), ('guia-dent-012', 'M6a', 'M19'), ('guia-dent-015', 'M6a', 'M19'), ('guia-dent-020', 'M6a', 'M19'), ('guia-dent-025', 'M6a', 'M19'),
      ('man-guia-m18', 'M18', 'M19'),
      -- sentido reversível: M5 (M4 é a linha de aviso); abrandamento e aceleração: M6 e M6a
      ('lbtd', 'M4', 'M5'),
      ('lbta', 'M5', 'M6 / M6a'),
      -- bandas cromáticas: M20; cruzamento facilmente congestionável: M17b
      ('man-bandas', 'M19', 'M20'),
      ('man-yellow-box', '', 'M17b'),
      -- a inscrição STOP e o triângulo fazem parte da M8a e da M9a
      ('man-stop-160', 'M20', 'M8a'), ('man-stop-400', 'M20', 'M8a'),
      ('man-triangulo-2', 'M9a / M20', 'M9a'), ('man-triangulo-4', 'M9a / M20', 'M9a'), ('man-triangulo-322', 'M9a / M20', 'M9a'),
      -- o RST não dá código às outras inscrições nem aos símbolos (M21 são as marcas de segurança)
      ('man-bus', 'M20', ''), ('man-inscricao-160', 'M20', ''),
      ('man-deficiencia', 'M21', ''), ('man-simbolos', 'M21', '')
    ) x(id, de, para)
  loop
    select * into cur from rm.paint_catalog where id = r.id for update;
    continue when not found or cur.data ->> 'code' is distinct from r.de;
    d := jsonb_set(cur.data, '{code}', to_jsonb(r.para));
    if r.id = 'man-guia-m18' then
      d := jsonb_set(d, '{name}', to_jsonb(replace(d ->> 'name', 'M18', 'M19')));
    end if;
    update rm.paint_catalog set version = cur.version + 1, seq = nextval('rm.prod_seq'), data = d, updated_at = now(), updated_by = null where id = r.id;
    insert into rm.paint_catalog_versions (id, version, data, reason) values (r.id, cur.version + 1, d, 'Código conforme o RST em vigor (migração 0016)');
  end loop;
end $$;
