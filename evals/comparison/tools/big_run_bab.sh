#!/usr/bin/env bash
# == bab-big: one fresh BAB container (bab-big-bab-<ds>-<cfg>, /data on tmpfs, no host mounts) per run. usage: bash big_run_bab.sh <dataset-name> <default|text_only> <port>
echo "== bab-big run_bab: BAB in container bab-big-bab-<dataset>-<cfg>, loads the dataset over HTTP on 127.0.0.1:<port>, then asks the questions."
set -eu
DS="$1"; CFG="$2"; PORT="$3"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
BIG="$WORK/big"
OUT="$BIG/results"
mkdir -p "$OUT"
IMAGE="${BAB_IMAGE:-ghcr.io/enhesa/big-agentic-brain:2.46.0}"
NAME="bab-big-bab-$DS-$CFG"
DIGEST="$(docker image inspect "$IMAGE" --format '{{index .RepoDigests 0}}')"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --memory 8g --tmpfs /data:rw,size=12g,mode=1777 -p 127.0.0.1:$PORT:3000 -e BAB_PUBLIC_ORIGIN=http://localhost:$PORT "$IMAGE" >/dev/null
T0=$(date +%s)
for i in $(seq 1 90); do curl -sf --max-time 2 "http://127.0.0.1:$PORT/readyz" >/dev/null && break; sleep 1; done
curl -sf --max-time 5 "http://127.0.0.1:$PORT/readyz" >/dev/null
echo "ready after $(( $(date +%s) - T0 ))s"
RC=0
python -I -X utf8 "$HERE/big_run_bab.py" "$BIG/data/$DS.json" "http://127.0.0.1:$PORT" "$CFG" "$DIGEST" "$OUT/bab__${CFG}__${DS}.json" || RC=$?
docker exec "$NAME" du -sk /data > "$OUT/bab__${CFG}__${DS}.size.txt" 2>&1 || true
[ "$RC" -eq 0 ] && docker rm -f "$NAME" >/dev/null 2>&1 || echo "kept container $NAME for inspection (exit $RC)"
exit $RC
