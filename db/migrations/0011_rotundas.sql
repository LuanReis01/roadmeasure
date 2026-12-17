-- RoadMeasure — 0011: medições de rotundas sobre a ortofoto (v0.24.0)
--
-- NÃO destrutiva:
--   * o tipo rm.measure_kind passa a aceitar também 'rotunda' e 'meia-rotunda' (os valores existentes
--     não mudam);
--   * a regra da geometria (geom_conforme_tipo) aceita estes dois tipos como LINESTRING com pelo
--     menos 3 pontos (os pontos marcados no contorno, pela ordem em que foram marcados); as regras
--     dos tipos existentes ficam exatamente iguais;
--   * os metadados da estimativa (imagem, ano, resolução, zoom, incerteza) vão na coluna jsonb `route`
--     que já existe (0006) — rm.entity_json e rm.apply_op não mudam;
--   * nenhuma linha é alterada.
-- Pode ser aplicada mais de uma vez sem efeitos adicionais.
--
-- Nota: o novo valor do tipo não pode ser usado na mesma transação em que é criado; por isso a regra
-- compara `kind::text` (texto), e não o valor do tipo.

alter type rm.measure_kind add value if not exists 'rotunda';
alter type rm.measure_kind add value if not exists 'meia-rotunda';

alter table rm.measurements drop constraint if exists geom_conforme_tipo;
alter table rm.measurements add constraint geom_conforme_tipo check (
  (kind::text in ('linha', 'percurso') and extensions.GeometryType(geom) = 'LINESTRING' and extensions.ST_NPoints(geom) >= 2)
  or (kind::text = 'distancia' and extensions.GeometryType(geom) = 'LINESTRING' and extensions.ST_NPoints(geom) = 2)
  or (kind::text = 'area' and extensions.GeometryType(geom) = 'POLYGON')
  or (kind::text = 'pontos' and extensions.GeometryType(geom) = 'MULTIPOINT')
  or (kind::text in ('rotunda', 'meia-rotunda') and extensions.GeometryType(geom) = 'LINESTRING' and extensions.ST_NPoints(geom) >= 3)
);
