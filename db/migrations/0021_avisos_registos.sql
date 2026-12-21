-- RoadMeasure — 0021: aviso quando um registo de produção fica à espera de validação
--
-- Não é destrutiva e pode ser aplicada mais do que uma vez. Precisa da 0012 (avisos) e da 0015 (produção).
-- Só acrescenta: uma coluna opcional em rm.notifications, um tipo de aviso, funções e um gatilho.
--   * quando um registo chega a um passo de validação, o SERVIDOR avisa quem o pode decidir: os membros com
--     a função desse passo ou, se ninguém a tiver, o dono da empreitada (que decide como dono, v0.43.0);
--   * é o mesmo aviso da 0012: central (sino), tempo real e push, com as mesmas regras de acesso;
--   * quem acabou de validar não é avisado do passo seguinte (está a ver o registo); quem submete, sim,
--     se também for quem decide;
--   * um aviso não dá acesso a nada: ao abrir, o registo vem do servidor e só o vê quem é membro;
--   * o aviso é acessório: nunca impede submeter, validar, devolver ou corrigir.

alter table rm.notifications add column if not exists doc_id uuid references rm.prod_docs (id) on delete set null;
-- o tipo novo (a regra antiga só aceitava 'projeto-partilhado'; nenhum aviso existente muda)
alter table rm.notifications drop constraint if exists notifications_kind_check;
alter table rm.notifications add constraint notifications_kind_check check (kind in ('projeto-partilhado', 'registo-para-validar'));

-- "Registo diário DP-0007" / "Folha de medições FM-0003" (o número escrito no registo, se houver)
create or replace function rm.prod_doc_label(d rm.prod_docs) returns text
language sql immutable set search_path = rm, pg_temp as $$
  select (case d.kind when 'folha' then 'Folha de medições ' else 'Registo diário ' end)
    || coalesce(nullif(btrim(d.data ->> 'number'), ''), (case d.kind when 'folha' then 'FM-' else 'DP-' end) || lpad(d.no::text, 4, '0'))
$$;

-- Quem pode decidir o passo: quem tem a função (e é membro); se ninguém a tiver, o dono.
create or replace function rm.prod_waiting_for(p_project uuid, p_func text) returns setof uuid
language sql stable security definer set search_path = rm, pg_temp as $$
  select m.user_id from rm.project_members m
    join rm.prod_functions f on f.project_id = m.project_id and f.user_id = m.user_id and f.func = p_func
    where m.project_id = p_project
  union
  select m.user_id from rm.project_members m
    where m.project_id = p_project and m.role = 'dono'
      and not exists (
        select 1 from rm.prod_functions f join rm.project_members x on x.project_id = f.project_id and x.user_id = f.user_id
        where f.project_id = p_project and f.func = p_func)
$$;

create or replace function rm.tg_prod_notify() returns trigger
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  actor uuid := auth.uid();
  decided boolean;
  need text;
  pname text;
  label text;
  who uuid;
  nid uuid;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.step is not distinct from old.step and new.version = old.version then
    return null;
  end if;
  -- o passo anterior ficou decidido (ou o registo saiu da validação): esses avisos deixam de estar por ler
  update rm.notifications set read_at = now() where kind = 'registo-para-validar' and doc_id = new.id and read_at is null;
  if new.status not in ('submetido', 'em-validacao', 'validado') or new.step is null or new.workflow is null or new.deleted_at is not null then
    return null;
  end if;
  need := new.workflow ->> new.step;
  select nome into pname from rm.projects where id = new.project_id and deleted_at is null;
  if need is null or pname is null then return null; end if;
  decided := tg_op = 'UPDATE' and old.status in ('submetido', 'em-validacao', 'validado');
  label := rm.prod_doc_label(new);
  for who in select * from rm.prod_waiting_for(new.project_id, need) loop
    continue when decided and who = actor;
    -- no máximo um aviso destes por ler, por pessoa e empreitada (regra da 0012): fica o mais recente;
    -- a lista "À minha espera", em Pinturas, mostra todos os registos à espera
    update rm.notifications set read_at = now() where user_id = who and project_id = new.project_id and kind = 'registo-para-validar' and read_at is null;
    insert into rm.notifications (user_id, kind, project_id, actor_id, doc_id)
      values (who, 'registo-para-validar', new.project_id, (select id from rm.profiles where id = actor), new.id)
      returning id into nid;
    perform rm.push_send(who, jsonb_build_object('id', nid, 'projectId', new.project_id,
      'title', 'Registo à espera da sua validação',
      'body', left(label, 80) || ' · ' || left(pname, 120)));
  end loop;
  return null;
exception when others then
  raise warning 'aviso de registo: %', sqlerrm;
  return null;
end $$;
drop trigger if exists registo_notificar on rm.prod_docs;
create trigger registo_notificar after insert or update of status, step, version on rm.prod_docs for each row execute function rm.tg_prod_notify();

-- Histórico de avisos (como na 0012), agora com o registo. Sem acesso ao projeto, não devolve nada dele.
create or replace function rm.my_notifications() returns jsonb
language sql stable security definer set search_path = rm, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x."createdAt" desc), '[]'::jsonb) from (
    select n.id, n.kind, case when a.ok then n.project_id end as "projectId", case when a.ok then p.nome end as "projectName",
      case when a.ok then pr.nome end as "actorName", case when a.ok then n.role end as role,
      case when a.ok then n.doc_id end as "docId", case when a.ok and d.id is not null then rm.prod_doc_label(d) end as "docLabel",
      n.created_at as "createdAt", n.read_at as "readAt"
    from rm.notifications n
    join rm.projects p on p.id = n.project_id
    left join rm.profiles pr on pr.id = n.actor_id
    left join rm.prod_docs d on d.id = n.doc_id
    cross join lateral (select rm.can_read(n.project_id) and p.deleted_at is null as ok) a
    where n.user_id = auth.uid()
    order by n.created_at desc limit 100) x
$$;

revoke all on function rm.prod_doc_label(rm.prod_docs), rm.prod_waiting_for(uuid, text), rm.tg_prod_notify(), rm.my_notifications() from public, anon, authenticated;
grant execute on function rm.my_notifications() to authenticated;
