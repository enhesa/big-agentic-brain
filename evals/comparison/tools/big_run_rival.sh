#!/usr/bin/env bash
# == bab-big: one rival in a throwaway container bab-big-<rival>-<ds>-<cfg>: no network, no host env, mounts only the dataset (ro), the runner (ro) and the output folder. usage: bash big_run_rival.sh <mms|mempalace|mem0> <dataset-name> <full|text_only>
echo "== bab-big run_rival: <rival> loads the dataset in-process in a container with --network none, store on tmpfs."
set -eu
W="$1"; DS="$2"; CFG="${3:-full}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
BIG="$WORK/big"
OUT="$BIG/results"
mkdir -p "$OUT"
NAME="bab-big-$W-$DS-$CFG"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run --rm --name "$NAME" --network none ${CPUS:+--cpus $CPUS} --memory 16g --tmpfs /store:rw,size=14g \
  -v ""$BIG/data/$DS.json":/data/$DS.json:ro" -v ""$HERE/big_run_rival.py":/app/big_run_rival.py:ro" \
  -v ""$OUT":/out" bab-big-$W python /app/big_run_rival.py "$W" "/data/$DS.json" "/out/${W}__${CFG}__${DS}.json" "$CFG"
