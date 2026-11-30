#!/usr/bin/env bash
# == bab-bench10: BAB image 2.45.2, a fresh container per (dataset, config); results to <work>/results (work = $COMPARISON_WORK, default evals/comparison/.work).
# usage: bash run_bab_all.sh <dataset-name>...
echo "== bab-bench10 run_bab_all: BAB 2.45.2 container bab-bench10-bab, one fresh store per dataset and config."
set -eu
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
IMAGE="ghcr.io/enhesa/big-agentic-brain:2.45.2"; PORT=43118; NAME=bab-bench10-bab
mkdir -p "$WORK/results"
docker pull -q "$IMAGE" >/dev/null
DIGEST="$(docker image inspect "$IMAGE" --format '{{index .RepoDigests 0}}')"; echo "image $DIGEST"
echo "$DIGEST" > "$WORK/results/bab_image_digest.txt"
for NAME_DS in "$@"; do
  for CFG in default hint supersede text_only; do
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker run -d --name "$NAME" -p 127.0.0.1:$PORT:3000 -e BAB_PUBLIC_ORIGIN=http://localhost:$PORT "$IMAGE" >/dev/null
    for i in $(seq 1 90); do curl -sf --max-time 2 "http://127.0.0.1:$PORT/readyz" >/dev/null && break; sleep 1; done
    curl -sf --max-time 5 "http://127.0.0.1:$PORT/readyz" >/dev/null
    python -I -X utf8 "$HERE/run_bab10.py" "$WORK/data/$NAME_DS.json" "http://127.0.0.1:$PORT" "$CFG" "$DIGEST" "$WORK/results/bab__${CFG}__${NAME_DS}.json"
  done
done
docker rm -f "$NAME" >/dev/null 2>&1 || true
