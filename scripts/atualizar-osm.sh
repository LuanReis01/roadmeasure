#!/usr/bin/env bash
# Atualiza o extrato OSM de Portugal (Geofabrik) por diffs e gera o ficheiro das vias alteradas.
# Uso: scripts/atualizar-osm.sh PASTA_CACHE FICHEIRO_SAIDA
# Precisa de: osmium-tool e pyosmium (livres). Corre no GitHub Actions (pages.yml).
set -euo pipefail
DIR="$1"; OUT="$2"
PBF="$DIR/portugal.osm.pbf"
mkdir -p "$DIR" "$(dirname "$OUT")"

# primeira vez (ou cache apagada): extrato completo, cerca de 430 MB; depois só os diffs diários
[ -s "$PBF" ] || curl -fsSL --retry 3 -o "$PBF" https://download.geofabrik.de/europe/portugal-latest.osm.pbf
# código 1 = ainda há mais diffs (limite de tamanho): repetir; 3 = não há nada novo
for _ in 1 2 3 4 5; do
  rc=0; pyosmium-up-to-date --size 200 "$PBF" || rc=$?
  [ "$rc" = 1 ] || break
done
[ "$rc" = 0 ] || [ "$rc" = 3 ] || echo "::warning::diffs do Geofabrik não aplicados (código $rc): usa-se o extrato guardado"

OSM=$(osmium fileinfo -g header.option.osmosis_replication_timestamp "$PBF")
[ -n "$OSM" ] || OSM=$(osmium fileinfo -e -g data.timestamp.last "$PBF")
BASE=$(curl -fsSL --retry 3 https://tiles.openfreemap.org/planet | grep -oE 'planet/[0-9]{8}_[0-9]{6}_[a-z]+' | head -1 | cut -d/ -f2)
TMP=$(mktemp -d)
osmium tags-filter "$PBF" w/highway -o "$TMP/vias.osm.pbf"
osmium cat "$TMP/vias.osm.pbf" -f opl | node "$(dirname "$0")/osm-recente.mjs" --base "$BASE" --osm "$OSM" --out "$TMP/recentes.json"
mv "$TMP/recentes.json" "$OUT"
ls -l "$OUT"

# traçados da rede da IP comparados com o OSM (para rever; a aplicação não os usa diretamente). Não pode impedir o resto.
osmium cat "$TMP/vias.osm.pbf" -f opl | NODE_OPTIONS=--max-old-space-size=8000 node "$(dirname "$0")/atualizar-tracados.mjs" --osm "$OSM" --out "$(dirname "$OUT")" \
  || echo "::warning::traçados da rede da IP não comparados"
