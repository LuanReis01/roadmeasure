-- Antes de repor uma cópia (repor.sh): as migrações já preenchem o catálogo de pinturas e, num projeto
-- Supabase novo, recriar os utilizadores cria os perfis. A cópia traz esses registos e não podem existir
-- duas vezes. Recusa-se se a base já tiver projetos: só se repõe numa base sem trabalho de ninguém.
do $$
begin
  if exists (select 1 from rm.projects) then
    raise exception 'A base de destino já tem projetos. A reposição só se faz numa base vazia; nada foi alterado.';
  end if;
  execute (select 'truncate ' || string_agg(format('rm.%I', tablename), ', ') from pg_tables where schemaname = 'rm');
end $$;
