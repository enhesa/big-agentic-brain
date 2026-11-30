#!/usr/bin/env bash
# == bab agent bench: real Claude agents write the changed facts and look-alikes of bench10 into one BAB image.
# usage: bash run_agent_all.sh <image> <label> <out root> [parallel=5] [repo ...]
# env: BASEPORT, BAB_EXTRA_ENV, AGENT_MODEL (default in run_agent10.py), AGENT_EFFORT (default medium)
echo -ne "\033]0;bab agent bench $2\007"
echo "== bab agent bench: headless Claude agents write bench10 updates and look-alikes into $1, results under $3/$2."
set -u
IMAGE="$1"; LABEL="$2"; ROOT="$3"; PAR="${4:-5}"; shift 4 || shift $#
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
TOOLS="$HERE"
DATA="$WORK/data"
OUT="$ROOT/$LABEL"; mkdir -p "$OUT/results" "$OUT/work"
echo "$IMAGE" > "$OUT/results/image.txt"
REPOS=("$@")
if [ ${#REPOS[@]} -eq 0 ]; then
  for f in "$DATA"/*.json; do n="$(basename "$f" .json)"; [ "$n" != pooled ] && REPOS+=("$n"); done
fi
BASEPORT=${BASEPORT:-$([ "$LABEL" = merged ] && echo 43200 || echo 43300)}
run_one() {
  local n="$1" port="$2" name="bab-agent-$LABEL-$2"
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" -p 127.0.0.1:$port:3000 -e BAB_PUBLIC_ORIGIN=http://localhost:$port ${BAB_EXTRA_ENV:+-e $BAB_EXTRA_ENV} "$IMAGE" >/dev/null
  for i in $(seq 1 90); do curl -sf --max-time 2 "http://127.0.0.1:$port/readyz" >/dev/null && break; sleep 1; done
  if curl -sf --max-time 5 "http://127.0.0.1:$port/readyz" >/dev/null; then
    python -I -X utf8 "$TOOLS/run_agent10.py" "$DATA/$n.json" "http://127.0.0.1:$port" "$IMAGE" \
      "$OUT/results/bab__agent__$n.json" ""$OUT/work/$n"" ${AGENT_MODEL:+"$AGENT_MODEL" "${AGENT_EFFORT:-medium}"} > "$OUT/work/$n.log" 2>&1
    echo "done $LABEL $n exit=$? $(tail -n 1 "$OUT/work/$n.log")"
  else
    echo "FAILED to start $LABEL $n"
  fi
  docker rm -f "$name" >/dev/null 2>&1 || true
}
i=0
for n in "${REPOS[@]}"; do
  i=$((i+1))
  run_one "$n" $((BASEPORT + i)) &
  while [ "$(jobs -rp | wc -l)" -ge "$PAR" ]; do sleep 2; done
done
wait
echo "ALL DONE $LABEL"
