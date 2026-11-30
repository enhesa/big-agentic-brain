#!/usr/bin/env bash
# == bab-big mempalace bulk: MemPalace in container bab-big-mempalacebulk-<ds> (no network; mounts dataset ro, runner ro, output). usage: bash big_run_mempalace_bulk.sh <dataset-name>
echo "== bab-big mempalace bulk: MemPalace 3.11.0, batched upsert with tool_add_drawer's ids and chunking, then tool_search. --network none."
set -eu
DS="$1"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
BIG="$WORK/big"
OUT="$BIG/results"
mkdir -p "$OUT"
NAME="bab-big-mempalacebulk-$DS"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run --rm --name "$NAME" --network none ${CPUS:+--cpus $CPUS} --memory 24g --tmpfs /store:rw,size=20g \
  -v ""$BIG/data/$DS.json":/data/$DS.json:ro" -v ""$HERE/big_run_mempalace_bulk.py":/app/big_run_mempalace_bulk.py:ro" \
  -v ""$HERE/big_rival_lib.py":/app/big_rival_lib.py:ro" \
  -v ""$OUT":/out" bab-big-mempalace python /app/big_run_mempalace_bulk.py "/data/$DS.json" "/out/mempalacebulk__full__${DS}.json"
