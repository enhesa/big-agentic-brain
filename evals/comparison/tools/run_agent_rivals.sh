#!/usr/bin/env bash
# == bab-bench10 rival agent test: one rival, headless Claude agents write updates and look-alikes through the rival's own MCP server, each repo in its own throwaway container.
# usage: bash run_agent_rivals.sh <mms|mempalace|mem0> <label> [parallel=5] [repo ...]     results under <work>/rivals-agent/results/<label>/<rival>/
# env: BENCH_CAP_USD (optional total spend cap in USD for all rivals, default none), AGENT_MODEL, AGENT_EFFORT
echo -ne "\033]0;rival agent bench $1 $2\007"
echo "== rival agent bench: $1 agents write bench10 updates into a throwaway container; mounts only <work>/rivals-agent/mnt."
set -u
RIVAL="$1"; LABEL="$2"; PAR="${3:-5}"; shift 3 || shift $#
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
BASE="$WORK/rivals-agent"
MNT="$BASE/mnt"
TOOLS="$HERE"
OUT="$BASE/results/$LABEL/$RIVAL"
mkdir -p "$OUT/results" "$OUT/work" "$MNT/tools-run"
export BENCH_LEDGER="$BASE/ledger.jsonl"
cp "$TOOLS/rivals_common.py" "$TOOLS/store_ops.py" "$TOOLS/mem0_mcp_wrapper.py" "$MNT/tools-run/"
case "$RIVAL" in
  mms) ENVS="-e MCP_MEMORY_BASE_DIR=/data -e MCP_MEMORY_STORAGE_BACKEND=sqlite_vec -e MCP_MEMORY_SQLITE_PATH=/data/mem.db" ;;
  mempalace) ENVS="-e MEMPALACE_CONFIG_DIR=/data/cfg" ;;
  mem0) ENVS="-e MEM0_TELEMETRY=False -e MEM0_DIR=/data -e FASTEMBED_CACHE_PATH=/work/home/fastembed" ;;
  *) echo "unknown rival"; exit 2 ;;
esac
REPOS=("$@")
if [ ${#REPOS[@]} -eq 0 ]; then
  for f in "$MNT"/data/*.json; do REPOS+=("$(basename "$f" .json)"); done
fi
run_one() {
  local n="$1" name="bab-rivalagent-run-$RIVAL-$(echo "$1" | tr -c 'a-zA-Z0-9\n' '-' | cut -c1-40)"
  docker rm -f "$name" >/dev/null 2>&1 || true
  # mempalace keys its writer lock on the palace path, and the lock file lives under the shared HOME: one palace path per container
  local PALACE=""; [ "$RIVAL" = mempalace ] && PALACE=1
  # throwaway container: only the mnt folder, no host env, no ports, no socket
  docker run -d --name "$name" --shm-size 1g -v ""$MNT":/work" -w /work -e HOME=/work/home $ENVS ${PALACE:+-e MEMPALACE_PALACE_PATH=/data/palace-$n} \
    "bab-rivalagent-$RIVAL" sh -c "mkdir -p /data; sleep 14400" >/dev/null
  python -I -X utf8 ""$TOOLS/run_agent_rival10.py"" "$RIVAL" ""$MNT/data/$n.json"" "$name" \
    ""$OUT/results/$n.json"" ""$OUT/work/$n"" ${AGENT_MODEL:+"$AGENT_MODEL" "${AGENT_EFFORT:-medium}"} > "$OUT/work/$n.log" 2>&1
  echo "done $LABEL $RIVAL $n exit=$? $(tail -n 1 "$OUT/work/$n.log")"
  docker rm -f "$name" >/dev/null 2>&1 || true
}
for n in "${REPOS[@]}"; do
  run_one "$n" &
  while [ "$(jobs -rp | wc -l)" -ge "$PAR" ]; do sleep 2; done
done
wait
echo "ALL DONE $LABEL $RIVAL"
