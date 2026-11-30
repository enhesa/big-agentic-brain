#!/usr/bin/env bash
# == bab-big bulk: fresh BAB container bab-big-babbulk-<ds>-<cfg>, store bulk-loaded by SQL INSERT inside the container, then searched over HTTP on 127.0.0.1:<port>. usage: bash big_run_bab_bulk.sh <dataset-name> <default|text_only> <port>
echo "== bab-big bulk run: BAB container with the store loaded by direct SQL insert (no duplicate guard), then questions over HTTP."
set -eu
DS="$1"; CFG="$2"; PORT="$3"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
BIG="$WORK/big"
OUT="$BIG/results"
mkdir -p "$OUT"
IMAGE="${BAB_IMAGE:-ghcr.io/enhesa/big-agentic-brain:2.46.0}"
NAME="bab-big-babbulk-$DS-$CFG"
DIGEST="$(docker image inspect "$IMAGE" --format '{{index .RepoDigests 0}}')"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --memory 8g --tmpfs /data:rw,size=12g,mode=1777 -p 127.0.0.1:$PORT:3000 -e BAB_PUBLIC_ORIGIN=http://localhost:$PORT "$IMAGE" >/dev/null
for i in $(seq 1 90); do curl -sf --max-time 2 "http://127.0.0.1:$PORT/readyz" >/dev/null && break; sleep 1; done
# the first API call creates the actor's user row the learnings table points at
curl -sf --max-time 10 "http://127.0.0.1:$PORT/api/learnings?q=warmup&limit=1" -H "X-Bab-Actor-Email: bench@example.com" -H "X-Bab-Actor-Name: Bench Runner" >/dev/null
RC=0
python -I -X utf8 "$HERE/big_run_bab_bulk.py" "$BIG/data/$DS.json" "$NAME" "http://127.0.0.1:$PORT" "$CFG" "$DIGEST" "$OUT/babbulk__${CFG}__${DS}.json" || RC=$?
docker exec "$NAME" du -sk /data > "$OUT/babbulk__${CFG}__${DS}.size.txt" 2>&1 || true
[ "$RC" -eq 0 ] && docker rm -f "$NAME" >/dev/null 2>&1 || echo "kept container $NAME (exit $RC)"
exit $RC
