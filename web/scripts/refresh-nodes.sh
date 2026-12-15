#!/usr/bin/env bash
# Monthly refresh of the own junction copy (knooppunten, Belgium + Netherlands) and of the
# places to stop (cafés, coffee, food). Runs on the NAS from cron; downloads the OpenStreetMap
# extracts from Geofabrik and sends them to sport.zegmaarmanu.be (scripts/import-nodes.py,
# scripts/import-pois.py).
set -euo pipefail
DIR="${GVS_OSM_DIR:-$HOME/.cache/gvs-osm}"
URL="${GVS_URL:-https://sport.zegmaarmanu.be}"
TOKEN_FILE="${GVS_NODES_TOKEN:-$HOME/claude-code/.secrets/sports-hub/nodes-token.txt}"
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$DIR"
cd "$DIR"
[ -x .venv/bin/python ] || { uv venv -q .venv && uv pip install -q -p .venv/bin/python osmium; }
for c in belgium netherlands; do
  curl -sSfL --retry 3 -z "$c.osm.pbf" -o "$c.osm.pbf.part" "https://download.geofabrik.de/europe/$c-latest.osm.pbf" \
    && [ -s "$c.osm.pbf.part" ] && mv "$c.osm.pbf.part" "$c.osm.pbf" || rm -f "$c.osm.pbf.part"
done
.venv/bin/python "$HERE/import-nodes.py" --pbf belgium.osm.pbf --pbf netherlands.osm.pbf --tv \
  --url "$URL" --token-file "$TOKEN_FILE"
.venv/bin/python "$HERE/import-pois.py" --pbf belgium.osm.pbf --pbf netherlands.osm.pbf \
  --url "$URL" --token-file "$TOKEN_FILE"
