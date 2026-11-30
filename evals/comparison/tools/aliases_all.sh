#!/usr/bin/env bash
# == aliases bench: runs aliases_run.py over the 10 repos, one throwaway bab-aliases-* container per repo.
# usage: bash aliases_all.sh <image> <label> <out root> <mode> <nper> <parallel> <baseport> [model effort form]
echo -ne "\033]0;aliases bench $2\007"
echo "== aliases bench: $4 runs of $1 over bench10 repos, results under $3/$2."
set -u
IMAGE="$1"; LABEL="$2"; ROOT="$3"; MODE="$4"; NPER="$5"; PAR="$6"; BASEPORT="$7"; shift 7
EXTRA=("$@")
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
TOOLS="$HERE"
DATA="$WORK/data"
SAMPLE="${ALIASES_SAMPLE:-$WORK/aliases/sample.json}"
OUT="$ROOT/$LABEL"; mkdir -p "$OUT/results" "$OUT/work"
REPOS=(); for f in "$DATA"/*__*.json; do REPOS+=("$(basename "$f" .json)"); done
run_one() {
  local n="$1" port="$2" name="bab-aliases-$LABEL-$2"
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" -p 127.0.0.1:$port:3000 -e BAB_PUBLIC_ORIGIN=http://localhost:$port "$IMAGE" >/dev/null
  for i in $(seq 1 90); do curl -sf --max-time 2 "http://127.0.0.1:$port/readyz" >/dev/null && break; sleep 1; done
  if curl -sf --max-time 5 "http://127.0.0.1:$port/readyz" >/dev/null; then
    python -I -X utf8 "$TOOLS/aliases_run.py" "$DATA/$n.json" "http://127.0.0.1:$port" "$IMAGE" "$OUT/results/$n.json" ""$OUT/work/$n"" "$MODE" "$SAMPLE" "$NPER" "${EXTRA[@]}" > "$OUT/work/$n.log" 2>&1
    echo "done $LABEL $n exit=$? $(tail -n 1 "$OUT/work/$n.log")"
  else
    echo "FAILED to start $LABEL $n"
  fi
  docker kill "$name" >/dev/null 2>&1; docker rm -f "$name" >/dev/null 2>&1 || true
}
i=0
for n in "${REPOS[@]}"; do
  i=$((i+1)); run_one "$n" $((BASEPORT + i)) &
  while [ "$(jobs -rp | wc -l)" -ge "$PAR" ]; do sleep 2; done
done
wait
echo "ALL DONE $LABEL"
