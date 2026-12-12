-- RoadMeasure — 0004: partilha de projetos
--
-- Só acrescenta funções (nenhuma tabela é alterada, nenhum dado é apagado).
--   * rm.my_projects(): projetos de que o utilizador é membro, com o seu papel;
--   * rm.project_members_list(projeto): membros (nome, email, papel) — só para membros do projeto;
--   * rm.add_member(projeto, email, papel): o DONO adiciona uma conta existente como editor ou leitor
--     (as contas continuam a ser criadas só pelo administrador; nada é criado aqui);
--   * rm.set_member_role(projeto, utilizador, papel) e rm.remove_member(projeto, utilizador): só o dono.
-- Remover um membro não apaga nenhum dado que ele tenha criado. Cada alteração fica no histórico.

create function rm.my_projects() returns jsonb
language sql stable set search_path = rm, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.nome, 'description', p.descricao, 'ownerId', p.owner_id, 'role', m.role,
      'rev', p.rev, 'addedAt', m.added_at, 'deletedAt', p.deleted_at) order by p.nome), '[]'::jsonb)
  from rm.project_members m
  join rm.projects p on p.id = m.project_id
  where m.user_id = auth.uid()
$$;

create function rm.project_members_list(p_project uuid) returns jsonb
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null or not rm.can_read(p_project) then
    raise exception 'Sem acesso a este projeto.' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', pr.nome, 'email', u.email, 'role', m.role, 'addedAt', m.added_at)
      order by (m.role = 'dono') desc, pr.nome), '[]'::jsonb)
    from rm.project_members m
    join rm.profiles pr on pr.id = m.user_id
    left join auth.users u on u.id = m.user_id
    where m.project_id = p_project);
end $$;

-- registo no histórico do projeto (quem, quando, o quê)
create function rm.log_member(p_project uuid, p_user uuid, p_action text, p_from rm.member_role, p_to rm.member_role) returns void
language plpgsql security definer set search_path = rm, pg_temp as $$
begin
  insert into rm.history (entity, entity_id, project_id, rev, user_id, device_id, action, changes, reason)
  select 'project', p.id, p.id, p.rev, auth.uid(), '', p_action,
    jsonb_build_object('membro', jsonb_build_object('from', null, 'to', p_user),
                       'papel', jsonb_build_object('from', p_from, 'to', p_to)), ''
  from rm.projects p where p.id = p_project;
end $$;

create function rm.check_owner(p_project uuid) returns void
language plpgsql stable security definer set search_path = rm, pg_temp as $$
begin
  if auth.uid() is null or not rm.is_owner(p_project) then
    raise exception 'Só o dono do projeto pode gerir os membros.' using errcode = '42501';
  end if;
end $$;

create function rm.add_member(p_project uuid, p_email text, p_role rm.member_role) returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  target uuid;
  target_email text;
  prev rm.member_role;
begin
  perform rm.check_owner(p_project);
  if p_role is null or p_role = 'dono' then
    raise exception 'Papel inválido: escolha editor ou leitor.' using errcode = 'RM400';
  end if;
  select id, email into target, target_email from auth.users where lower(email) = lower(trim(coalesce(p_email, ''))) limit 1;
  if target is null then
    raise exception 'Não existe nenhuma conta com o email "%". As contas são criadas pelo administrador.', trim(coalesce(p_email, ''))
      using errcode = 'RM404';
  end if;
  -- perfil (normalmente criado pelo gatilho rm_novo_utilizador)
  insert into rm.profiles (id, nome) values (target, coalesce(target_email, 'utilizador')) on conflict (id) do nothing;
  select role into prev from rm.project_members where project_id = p_project and user_id = target;
  if prev = 'dono' then
    raise exception 'Esta conta é a dona do projeto.' using errcode = 'RM400';
  end if;
  if prev is not distinct from p_role then
    return jsonb_build_object('userId', target, 'role', p_role, 'previous', prev, 'changed', false);
  end if;
  insert into rm.project_members (project_id, user_id, role) values (p_project, target, p_role)
    on conflict (project_id, user_id) do update set role = excluded.role;
  perform rm.log_member(p_project, target, case when prev is null then 'membro-adicionado' else 'membro-alterado' end, prev, p_role);
  return jsonb_build_object('userId', target, 'role', p_role, 'previous', prev, 'changed', true);
end $$;

create function rm.set_member_role(p_project uuid, p_user uuid, p_role rm.member_role) returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  prev rm.member_role;
begin
  perform rm.check_owner(p_project);
  if p_role is null or p_role = 'dono' then
    raise exception 'Papel inválido: escolha editor ou leitor.' using errcode = 'RM400';
  end if;
  select role into prev from rm.project_members where project_id = p_project and user_id = p_user for update;
  if prev is null then
    raise exception 'Esta conta não é membro do projeto.' using errcode = 'RM404';
  end if;
  if prev = 'dono' then
    raise exception 'O papel do dono não pode ser alterado.' using errcode = 'RM400';
  end if;
  if prev = p_role then
    return jsonb_build_object('userId', p_user, 'role', p_role, 'previous', prev, 'changed', false);
  end if;
  update rm.project_members set role = p_role where project_id = p_project and user_id = p_user;
  perform rm.log_member(p_project, p_user, 'membro-alterado', prev, p_role);
  return jsonb_build_object('userId', p_user, 'role', p_role, 'previous', prev, 'changed', true);
end $$;

create function rm.remove_member(p_project uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = rm, pg_temp as $$
declare
  prev rm.member_role;
begin
  perform rm.check_owner(p_project);
  select role into prev from rm.project_members where project_id = p_project and user_id = p_user for update;
  if prev is null then
    raise exception 'Esta conta não é membro do projeto.' using errcode = 'RM404';
  end if;
  if prev = 'dono' then
    raise exception 'O dono não pode ser removido do projeto.' using errcode = 'RM400';
  end if;
  -- só a ligação ao projeto é removida; as medições e o histórico do membro ficam
  delete from rm.project_members where project_id = p_project and user_id = p_user;
  perform rm.log_member(p_project, p_user, 'membro-removido', prev, null);
  return jsonb_build_object('userId', p_user, 'previous', prev, 'changed', true);
end $$;

-- funções novas: nada executável por omissão; só o necessário para utilizadores autenticados
revoke all on function rm.my_projects(), rm.project_members_list(uuid), rm.log_member(uuid, uuid, text, rm.member_role, rm.member_role),
  rm.check_owner(uuid), rm.add_member(uuid, text, rm.member_role), rm.set_member_role(uuid, uuid, rm.member_role),
  rm.remove_member(uuid, uuid) from public, anon;
grant execute on function rm.my_projects(), rm.project_members_list(uuid), rm.add_member(uuid, text, rm.member_role),
  rm.set_member_role(uuid, uuid, rm.member_role), rm.remove_member(uuid, uuid) to authenticated;
