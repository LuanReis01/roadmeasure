-- RoadMeasure — 0010: elementos visíveis nos levantamentos ligados (E9)
--
-- NÃO destrutiva (nada é apagado; só se acrescenta uma coluna, uma função e regras de leitura):
--   * Até aqui um elemento só era lido pelos membros do levantamento onde foi criado. A lista
--     "Também nos levantamentos" (surveys) servia só a quem era membro de ambos.
--   * Agora os membros de um levantamento ligado também LEEM o elemento (nunca o alteram: escrever
--     continua a exigir dono/editor do levantamento de origem).
--   * Segurança — uma ligação só dá leitura se for "confirmada": quem a acrescentou tinha de ser dono ou
--     editor do levantamento ligado. Assim ninguém consegue empurrar elementos para um levantamento
--     alheio. A coluna surveys_verified é sempre recalculada pelo servidor (o valor enviado é ignorado);
--     as ligações não confirmadas continuam guardadas em surveys (nada se perde), só não dão leitura.
--   * Ligações que já existiam: ficam confirmadas se o autor do elemento for dono/editor do levantamento
--     ligado. Esses elementos voltam a ser anunciados no registo de alterações (mesma revisão), para que
--     os aparelhos dos colegas os recebam sem nada mudar para quem já os tem.
--   * rm.sync_pull ao receber um levantamento inteiro (projeto partilhado entretanto) inclui também os
--     elementos de outros levantamentos ligados a ele.
-- Pode ser aplicada mais de uma vez sem efeitos adicionais.

alter table rm.elements add column if not exists surveys_verified uuid[] not null default '{}';
create index if not exists elements_surveys_verified_idx on rm.elements using gin (surveys_verified);

-- —— ligações que já existiam (antes do gatilho, para o cálculo não depender de quem aplica a migração) ——
drop trigger if exists surveys_check on rm.elements;
alter table rm.elements disable trigger guard;
alter table rm.elements disable trigger audit;
with calc as (
  select e.id, e.project_id, e.rev,
    array(select distinct s from unnest(e.surveys) s
          where s <> e.project_id
            and (s = any(e.surveys_verified)
                 or exists (select 1 from rm.project_members m
                            where m.project_id = s and m.user_id = e.created_by and m.role in ('dono', 'editor')))
          order by s) as ok
  from rm.elements e
), upd as (
  update rm.elements e set surveys_verified = c.ok
  from calc c
  where e.id = c.id and not (c.ok @> e.surveys_verified and e.surveys_verified @> c.ok)
  returning e.id, e.project_id, e.rev
)
insert into rm.change_log (entity, entity_id, project_id, rev)
select 'element', id, project_id, rev from upd;
alter table rm.elements enable trigger guard;
alter table rm.elements enable trigger audit;

-- —— a partir de agora: o servidor decide que ligações dão leitura ——
create or replace function rm.tg_element_surveys() returns trigger
language plpgsql set search_path = rm, pg_temp as $$
declare
  kept uuid[] := case when tg_op = 'UPDATE' then old.surveys_verified else '{}'::uuid[] end;
begin
  new.surveys_verified := array(
    select distinct s from unnest(coalesce(new.surveys, '{}')) s
    where s <> new.project_id and (s = any(kept) or rm.can_write(s))
    order by s);
  return new;
end $$;
revoke all on function rm.tg_element_surveys() from public, anon, authenticated;

create trigger surveys_check before insert or update on rm.elements for each row execute function rm.tg_element_surveys();

-- leitura por ligação confirmada (security definer: não depende das regras da própria tabela)
create or replace function rm.can_read_linked_element(eid uuid) returns boolean
language sql stable security definer set search_path = rm, pg_temp as $$
  select exists (
    select 1 from rm.elements e, unnest(e.surveys_verified) s
    where e.id = eid and rm.can_read(s))
$$;
revoke all on function rm.can_read_linked_element(uuid) from public, anon;
grant execute on function rm.can_read_linked_element(uuid) to authenticated;

drop policy if exists ele_ler on rm.elements;
create policy ele_ler on rm.elements for select to authenticated
  using (rm.can_read(project_id) or exists (select 1 from unnest(surveys_verified) s where rm.can_read(s)));

drop policy if exists log_ler on rm.change_log;
create policy log_ler on rm.change_log for select to authenticated
  using (project_id is null or rm.can_read(project_id) or (entity = 'element' and rm.can_read_linked_element(entity_id)));

create or replace function rm.sync_pull(since text default '0', p_project uuid default null) returns jsonb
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
         or (p_project is not null and entity = 'element'
             and entity_id in (select e.id from rm.elements e where p_project = any(e.surveys_verified)))
      order by entity, entity_id, seq desc
    ) l
  ) c
  where c.data is not null;
  return jsonb_build_object('cursor', upto::text, 'changes', changes);
end $$;
revoke all on function rm.sync_pull(text, uuid) from public, anon;
grant execute on function rm.sync_pull(text, uuid) to authenticated;
