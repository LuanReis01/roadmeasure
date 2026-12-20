#!/usr/bin/env bash
# Repõe uma cópia (feita por copiar.sh) numa base com o esquema já criado e SEM projetos (esvaziar.sql recusa se os houver):
#   - ensaio/CI: PostgreSQL + PostGIS com db/test/supabase-shim.sql e db/migrations aplicados;
#   - recuperação real: projeto Supabase novo com db/migrations aplicadas (ver docs/COPIAS_SEGURANCA.md).
# Os gatilhos ficam desligados durante a carga (os dados já trazem perfis, histórico e membros).
# No fim compara as contagens com as da cópia e falha se forem diferentes.
#
# Uso: db/backup/repor.sh "<ligação PostgreSQL>" <pasta da cópia> [--sem-utilizadores]
#   --sem-utilizadores: não carrega auth.users (no Supabase os utilizadores são recriados pelo Auth).
set -euo pipefail
DST="$1"
DIR="$2"
WITH_USERS=1
[ "${3:-}" = "--sem-utilizadores" ] && WITH_USERS=0

# o que as migrações e a criação de utilizadores já lá puseram vem também na cópia
psql "$DST" -v ON_ERROR_STOP=1 -q -f db/backup/esvaziar.sql

if [ "$WITH_USERS" = 1 ]; then
  psql "$DST" -v ON_ERROR_STOP=1 -q <<SQL
set session_replication_role = replica;
\copy auth.users (id, email, raw_user_meta_data) from '$DIR/utilizadores.csv' csv header
SQL
fi
# dados do esquema rm, com os gatilhos desligados (session_replication_role = replica)
PGOPTIONS='-c session_replication_role=replica' pg_restore --dbname "$DST" --data-only --no-owner --no-privileges --exit-on-error --single-transaction "$DIR/rm-dados.dump"

db/backup/contagens.sh "$DST" > "$DIR/contagens-repostas.txt"
if [ "$WITH_USERS" = 0 ]; then
  grep -v '^auth.users ' "$DIR/contagens.txt" > "$DIR/c1.txt"; grep -v '^auth.users ' "$DIR/contagens-repostas.txt" > "$DIR/c2.txt"
else
  cp "$DIR/contagens.txt" "$DIR/c1.txt"; cp "$DIR/contagens-repostas.txt" "$DIR/c2.txt"
fi
if diff -u "$DIR/c1.txt" "$DIR/c2.txt"; then
  echo "Restauro verificado: contagens iguais em todas as tabelas."
else
  echo "::error::Restauro com contagens diferentes (ver acima)." >&2
  exit 1
fi
