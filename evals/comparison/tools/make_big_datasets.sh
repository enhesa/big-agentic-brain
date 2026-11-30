#!/usr/bin/env bash
# == comparison make_big_datasets: clones the 10 source repos at the recorded commits, builds the distractor pool, then the 2k, 5k, 10k and 50k stores. Needs git and network, no model.
# usage: bash make_big_datasets.sh        (run pool_datasets.py first; output in <work>/big/data, work = $COMPARISON_WORK, default evals/comparison/.work)
# The generated memories are cut from the source repos' own text. They are not published: this script makes them.
set -eu
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"; WORK="${COMPARISON_WORK:-$ROOT/.work}"
BIG="$WORK/big"; REPOS="$WORK/repos"; mkdir -p "$BIG/data" "$REPOS"
while read -r repo sha; do
  d="$REPOS/${repo/\//__}"
  if [ ! -d "$d/.git" ]; then
    git init -q "$d"
    git -C "$d" remote add origin "https://github.com/$repo.git"
    git -C "$d" fetch -q --depth 1 origin "$sha"
    git -C "$d" checkout -q FETCH_HEAD
  fi
  echo "ready $repo $(git -C "$d" rev-parse HEAD)"
done < "$ROOT/datasets/head_shas.txt"
python -I -X utf8 "$HERE/big_make_distractors.py" "$REPOS" "$ROOT/datasets/sources" "$BIG/data/distractors.json"
for spec in big2k:2000 big5k:5000 big10k:10000 big50k:50000; do
  python -I -X utf8 "$HERE/big_assemble.py" "$WORK/data/pooled.json" "$BIG/data/distractors.json" "${spec%%:*}" "${spec##*:}" "$BIG/data/${spec%%:*}.json"
done
