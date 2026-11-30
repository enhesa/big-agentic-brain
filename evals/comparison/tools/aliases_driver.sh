#!/usr/bin/env bash
# == aliases bench driver: runs every scored run in order (scripts, Haiku T/P x 3 builds, Sonnet S4 T x 3 builds). Logs to raw/driver.log.
echo -ne "\033]0;aliases bench driver\007"
echo "== aliases bench driver: all scored runs, one after the other."
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
export ALIASES_LEDGER="${ALIASES_LEDGER:-$WORK/aliases/ledger.jsonl}"
# ALIASES_CAP (USD, optional) stops the run when the ledger total reaches it.
T="$HERE/aliases_all.sh"
R="$WORK/aliases/raw"
# CUR, A and B are BAB images: the released 2.47.0 save tool and two builds with a changed save tool.
: "${CUR:=ghcr.io/enhesa/big-agentic-brain:2.47.0}" "${A:?set A to the first candidate image}" "${B:?set B to the second candidate image}"
mkdir -p "$R"
run() { echo "=== $(date +%H:%M:%S) $*"; bash "$T" "$@"; }
PHASE="${1:-all}"
if [ "$PHASE" = all ] || [ "$PHASE" = scripts ]; then
  run $CUR s12-script_text "$R" script_text 12 10 44600
  run $CUR s12-script_full "$R" script_full 12 10 44620
  run $CUR s4-script_text "$R" script_text 4 10 44640
  run $CUR s4-script_full "$R" script_full 4 10 44660
fi
if [ "$PHASE" = all ] || [ "$PHASE" = haiku ]; then
  run $CUR s12-haiku-T-cur "$R" agent 12 10 44700 claude-haiku-5-5 medium T
  run $A s12-haiku-T-A "$R" agent 12 10 44720 claude-haiku-5-5 medium T
  run $B s12-haiku-T-B "$R" agent 12 10 44740 claude-haiku-5-5 medium T
  run $CUR s12-haiku-P-cur "$R" agent 12 10 44760 claude-haiku-5-5 medium P
  run $A s12-haiku-P-A "$R" agent 12 10 44780 claude-haiku-5-5 medium P
  run $B s12-haiku-P-B "$R" agent 12 10 44800 claude-haiku-5-5 medium P
fi
if [ "$PHASE" = all ] || [ "$PHASE" = sonnet ]; then
  run $CUR s4-sonnet-T-cur "$R" agent 4 10 44820 claude-sonnet-5-5 medium T
  run $A s4-sonnet-T-A "$R" agent 4 10 44840 claude-sonnet-5-5 medium T
  run $B s4-sonnet-T-B "$R" agent 4 10 44860 claude-sonnet-5-5 medium T
fi
echo "=== $(date +%H:%M:%S) DRIVER DONE $PHASE"
