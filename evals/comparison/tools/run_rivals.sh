#!/usr/bin/env bash
# == bab-bench10: runs ONE rival over all datasets inside a throwaway python:3.11-slim container (mounts only the work dir, no host env).
# usage: run_rivals.sh <mms|mempalace|mem0> <dataset-name>...    (run: bash run_rivals.sh ...)
echo "== bab-bench10 run_rivals: one rival in a container named bab-bench10-<rival>; mounts only the work folder."
set -eu
WHICH="$1"; shift
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
case "$WHICH" in
  mms) PKG="mcp-memory-service[sqlite]==12.4.0" ;;
  mempalace) PKG="mempalace==3.11.0" ;;
  mem0) PKG="mem0ai==2.2.1 fastembed" ;;
esac
mkdir -p "$WORK/results" "$WORK/home"
cp "$HERE/run_rival10.py" "$WORK/run_rival10.py"
NAME="bab-bench10-$WHICH"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run --rm --name "$NAME" --shm-size 1g \
  -v "$WORK:/work" -w /work -e HOME=/work/home \
  python:3.11-slim bash -c "set -ex; pip install --no-cache-dir -q $PKG 2>&1 | tail -3; pip freeze > /work/results/freeze_$WHICH.txt; for n in $*; do for c in full text_only; do python run_rival10.py $WHICH \$n \$c || echo RUNFAIL $WHICH \$n \$c; done; done"
