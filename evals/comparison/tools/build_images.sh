#!/usr/bin/env bash
# == comparison build_images: builds the three rival images (bab-big-mem0, bab-big-mempalace, bab-big-mms) with the embedding model baked in, so the large-store runs need no network.
# usage: bash build_images.sh     (needs Docker and network once, to install the pinned packages)
set -eu
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(dirname "$HERE")"
CTX="$(mktemp -d)"; trap 'rm -rf "$CTX"' EXIT
cp "$ROOT"/images/warm.py "$HERE/big_rival_lib.py" "$CTX/"
for r in mem0 mempalace mms; do
  docker build -q -f "$ROOT/images/Dockerfile.$r" -t "bab-big-$r" "$CTX"
  docker build -q -f "$ROOT/images/agent-$r/Dockerfile" -t "bab-rivalagent-$r" "$CTX"
done
echo "built bab-big-* (large stores) and bab-rivalagent-* (changed-facts agent runs)"
