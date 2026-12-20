-- 0019: fatores dos tipos que a folha de medições da empresa não tem, calculados com as fórmulas dessa folha
-- (pedido do utilizador, 2026-12-20).
--
-- Regras da folha: linha = largura × traço ÷ (traço + espaço), somando as linhas paralelas; inscrição = área de cada letra
-- (STOP 1,32 = 4 × 0,33; BUS = STOP × 0,75 = 3 × 0,33). Traço/espaço: InIR, Marcas Rodoviárias, quadro 2.1.
--
-- Precisa da 0015. Não destrutiva, pode repetir-se. Os elementos que juntavam várias larguras num só fator ficam inativos
-- (já não aparecem ao medir) e dão lugar a um por largura e traço/espaço. As medições já feitas mantêm o que tinham.
-- Um elemento cujo fator já tenha sido mudado por quem gere o catálogo não é alterado.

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
      ('lbm-010-2-5',     'spray', 'M3', 'LBM', 'Linha branca mista 0,10 m — contínua + 2/5',   0.10, '2/5',   0.10 + 0.10*2/7, 52.01),
      ('lbm-010-3-4',     'spray', 'M3', 'LBM', 'Linha branca mista 0,10 m — contínua + 3/4',   0.10, '3/4',   0.10 + 0.10*3/7, 52.02),
      ('lbm-010-2.5-1',   'spray', 'M3', 'LBM', 'Linha branca mista 0,10 m — contínua + 2,5/1', 0.10, '2,5/1', 0.10 + 0.10*2.5/3.5, 52.03),
      ('lbm-010-1-1',     'spray', 'M3', 'LBM', 'Linha branca mista 0,10 m — contínua + 1/1',   0.10, '1/1',   0.10 + 0.10*1/2, 52.04),
      ('lbm-012-4-10',    'spray', 'M3', 'LBM', 'Linha branca mista 0,12 m — contínua + 4/10',  0.12, '4/10',  0.12 + 0.12*4/14, 52.05),
      ('lbm-012-5-2',     'spray', 'M3', 'LBM', 'Linha branca mista 0,12 m — contínua + 5/2',   0.12, '5/2',   0.12 + 0.12*5/7, 52.06),
      ('lbm-012-1.5-2',   'spray', 'M3', 'LBM', 'Linha branca mista 0,12 m — contínua + 1,5/2', 0.12, '1,5/2', 0.12 + 0.12*1.5/3.5, 52.07),
      ('lbm-015-4-10',    'spray', 'M3', 'LBM', 'Linha branca mista 0,15 m — contínua + 4/10',  0.15, '4/10',  0.15 + 0.15*4/14, 52.08),
      ('lbm-015-10-4',    'spray', 'M3', 'LBM', 'Linha branca mista 0,15 m — contínua + 10/4',  0.15, '10/4',  0.15 + 0.15*10/14, 52.09),
      ('lbtd-010-2.5-1',  'spray', 'M5', 'LBTd', 'Linha de sentido reversível (dupla) 0,10 m — 2 × 2,5/1', 0.10, '2,5/1', 2*0.10*2.5/3.5, 53.11),
      ('lbtd-012-5-2',    'spray', 'M5', 'LBTd', 'Linha de sentido reversível (dupla) 0,12 m — 2 × 5/2',   0.12, '5/2',   2*0.12*5/7, 53.12),
      ('lbtd-015-5-2',    'spray', 'M5', 'LBTd', 'Linha de sentido reversível (dupla) 0,15 m — 2 × 5/2',   0.15, '5/2',   2*0.15*5/7, 53.13),
      ('lbta-020-1.5-2',  'spray', 'M6 / M6a', 'LBTa', 'Linha de abrandamento / aceleração 0,20 m — 1,5/2', 0.20, '1,5/2', 0.20*1.5/3.5, 54.21),
      ('lbta-025-1.5-2',  'spray', 'M6 / M6a', 'LBTa', 'Linha de abrandamento / aceleração 0,25 m — 1,5/2', 0.25, '1,5/2', 0.25*1.5/3.5, 54.22),
      ('lbta-030-3-4',    'spray', 'M6 / M6a', 'LBTa', 'Linha de abrandamento / aceleração 0,30 m — 3/4',   0.30, '3/4',   0.30*3/7, 54.23),
      ('bus-020',         'spray', 'M7',  'BUS', 'Corredor de circulação 0,20 m — contínua', 0.20, '',      0.20, 55.31),
      ('bus-025',         'spray', 'M7',  'BUS', 'Corredor de circulação 0,25 m — contínua', 0.25, '',      0.25, 55.32),
      ('bus-030',         'spray', 'M7',  'BUS', 'Corredor de circulação 0,30 m — contínua', 0.30, '',      0.30, 55.33),
      ('bus-020-1.5-2',   'spray', 'M7a', 'BUS', 'Corredor de circulação 0,20 m — 1,5/2',    0.20, '1,5/2', 0.20*1.5/3.5, 55.34),
      ('bus-025-1.5-2',   'spray', 'M7a', 'BUS', 'Corredor de circulação 0,25 m — 1,5/2',    0.25, '1,5/2', 0.25*1.5/3.5, 55.35),
      ('bus-030-3-4',     'spray', 'M7a', 'BUS', 'Corredor de circulação 0,30 m — 3/4',      0.30, '3/4',   0.30*3/7, 55.36),
      ('lbt-050-50-50cm', 'spray', 'M9',  'LBT', 'Linha branca tracejada 0,50 m — 50/50 cm', 0.50, '50/50 cm', 0.50*50/100, 41.41),
      ('man-guia-010',       'manual', 'M19', 'Reg. Diário', 'Linhas de guia (M19) 0,10 m — contínua', 0.10, '',      0.10, 77.01),
      ('man-guia-012',       'manual', 'M19', 'Reg. Diário', 'Linhas de guia (M19) 0,12 m — contínua', 0.12, '',      0.12, 77.02),
      ('man-guia-015',       'manual', 'M19', 'Reg. Diário', 'Linhas de guia (M19) 0,15 m — contínua', 0.15, '',      0.15, 77.03),
      ('man-guia-010-1.5-2', 'manual', 'M19', 'Reg. Diário', 'Linhas de guia (M19) 0,10 m — 1,5/2',    0.10, '1,5/2', 0.10*1.5/3.5, 77.04),
      ('man-guia-012-1.5-2', 'manual', 'M19', 'Reg. Diário', 'Linhas de guia (M19) 0,12 m — 1,5/2',    0.12, '1,5/2', 0.12*1.5/3.5, 77.05),
      ('man-guia-015-1.5-2', 'manual', 'M19', 'Reg. Diário', 'Linhas de guia (M19) 0,15 m — 1,5/2',    0.15, '1,5/2', 0.15*1.5/3.5, 77.06)
    ) x(id, tipo, codigo, grupo, nome, largura, relacao, fator, ordem)
  loop
    continue when exists (select 1 from rm.paint_catalog where id = r.id);
    d := jsonb_build_object('type', r.tipo, 'code', r.codigo, 'group', r.grupo, 'name', r.nome, 'width', trim_scale(r.largura), 'ratio', r.relacao,
      'factor', trim_scale(round(r.fator, 10)), 'unit', 'ml', 'source', 'Fórmula da folha de medições da empresa; traço/espaço: InIR, quadro 2.1',
      'active', true, 'images', '[{"label": "", "hash": null}]'::jsonb, 'order', r.ordem);
    insert into rm.paint_catalog (id, version, seq, data) values (r.id, 1, nextval('rm.prod_seq'), d);
    insert into rm.paint_catalog_versions (id, version, data, reason) values (r.id, 1, d, 'Fator por largura e traço/espaço (migração 0019)');
  end loop;

  for r in
    select * from (values
      ('lbm', 0.15, 0.15, false, ''), ('lbtd', 0.12, 0.12, false, ''), ('lbta', 0.15, 0.15, false, ''), ('bus', 0.2, 0.2, false, ''),
      ('man-guia-m18', 0.15, 0.15, false, ''),
      -- 0,33 m² por letra, como no STOP e no BUS da folha
      ('man-inscricao-160', 1, 0.33, true, 'Outras inscrições — H = 1,60 m, por letra (quantidade = n.º de letras)'),
      -- área das letras de 4,00 m do RST, quadro L (3,22 é o triângulo de 6,00 m)
      ('man-stop-400', 3.22, 3.67, true, '')
    ) x(id, de, para, ativo, novo)
  loop
    select * into cur from rm.paint_catalog where id = r.id for update;
    continue when not found or (cur.data ->> 'factor')::numeric is distinct from r.de;
    d := cur.data || jsonb_build_object('factor', r.para);
    if not r.ativo then d := d || '{"active": false}'; end if;
    if r.novo <> '' then d := d || jsonb_build_object('name', r.novo); end if;
    continue when d = cur.data;
    update rm.paint_catalog set version = cur.version + 1, seq = nextval('rm.prod_seq'), data = d, updated_at = now(), updated_by = null where id = r.id;
    insert into rm.paint_catalog_versions (id, version, data, reason) values (r.id, cur.version + 1, d, 'Fatores com as fórmulas da folha de medições (migração 0019)');
  end loop;
end $$;
