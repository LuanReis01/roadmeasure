#!/usr/bin/env bash
# Cópia de segurança da base central (esquema rm + utilizadores), SÓ DADOS.
# O esquema reconstrói-se com db/migrations; os dados repõem-se com db/backup/repor.sh.
#
# Uso: db/backup/copiar.sh "<ligação PostgreSQL>" <pasta de saída>
#   Gera: rm-dados.dump (pg_dump, formato custom), utilizadores.csv (id, email, metadados),
#         contagens.txt (linhas por tabela, para comparar no restauro).
# NUNCA guardar a pasta de saída sem cifrar (contém e-mails e dados dos projetos).
set -euo pipefail
SRC="$1"
OUT="$2"
mkdir -p "$OUT"

pg_dump "$SRC" --schema=rm --data-only --format=custom --no-owner --no-privileges --file "$OUT/rm-dados.dump"
psql "$SRC" -v ON_ERROR_STOP=1 -q -c "\copy (select id, email, raw_user_meta_data from auth.users order by id) to '$OUT/utilizadores.csv' csv header"
db/backup/contagens.sh "$SRC" > "$OUT/contagens.txt"
echo "Cópia feita: $(wc -l < "$OUT/contagens.txt") tabelas, $(($(wc -l < "$OUT/utilizadores.csv") - 1)) utilizadores."
