#!/usr/bin/env bash
# Linhas por tabela do esquema rm, mais auth.users ("tabela linhas", ordenado). Uso: contagens.sh "<ligação>"
set -euo pipefail
psql "$1" -v ON_ERROR_STOP=1 -q -At -F ' ' <<'SQL'
create temp table _c (t text, n bigint);
do $$
declare r record; n bigint;
begin
  for r in select table_name from information_schema.tables where table_schema = 'rm' and table_type = 'BASE TABLE' loop
    execute format('select count(*) from rm.%I', r.table_name) into n;
    insert into _c values ('rm.' || r.table_name, n);
  end loop;
  insert into _c select 'auth.users', count(*) from auth.users;
end $$;
select t, n from _c order by t;
SQL
