#!/usr/bin/env bash
# == scale: the busy hour of a made-up company, each person with a token, against one throwaway BAB
# usage: bash evals/scale/run.sh [image] [people] [seconds]      needs Docker and a store of memories (see README.md)
echo "== scale: the busy hour of a made-up company against a throwaway BAB"
set -eu
export MSYS_NO_PATHCONV=1
IMAGE="${1:-ghcr.io/enhesa/big-agentic-brain:latest}"; PEOPLE="${2:-2000}"; LENGTH="${3:-60}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && { pwd -W 2>/dev/null || pwd; })"
STORE="${STORE:-$HERE/../comparison/.work/big/data/big10k.json}"
[ -f "$STORE" ] || { echo "no store at $STORE: make it first, see evals/scale/README.md"; exit 1; }
NAME="bab-scale-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1; docker volume rm "$NAME" >/dev/null 2>&1; docker network rm "$NAME" >/dev/null 2>&1' EXIT
docker network create "$NAME" >/dev/null
docker volume create "$NAME" >/dev/null
MOUNTS=(-v "$HERE:/scale:ro" -v "$STORE:/store.json:ro" -v "$NAME:/made")

docker run --rm --user root --entrypoint node "${MOUNTS[@]}" "$IMAGE" /scale/company.mjs tokens "$PEOPLE" /made/tokens.txt
docker run -d --name "$NAME" --network "$NAME" --cpus 4 "${MOUNTS[@]}" -e BAB_PUBLIC_ORIGIN="http://$NAME:3000" -e BAB_API_TOKENS_FILE=/made/tokens.txt "$IMAGE" >/dev/null
for _ in $(seq 1 60); do
  docker exec "$NAME" node -e 'fetch("http://127.0.0.1:3000/readyz").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' && break
  sleep 0.5
done
docker exec "$NAME" node --no-warnings /scale/company.mjs fill "$PEOPLE" /store.json

# Processor time BAB used so far, in hundredths of a second: fields 14 and 15 of /proc/1/stat.
used() { docker exec "$NAME" node -p 'const f = require("fs").readFileSync("/proc/1/stat", "utf8").split(") ").pop().split(" "); Number(f[11]) + Number(f[12])'; }
play() { docker run --rm --network "$NAME" --entrypoint node "${MOUNTS[@]}" "$IMAGE" /scale/hour.mjs "$1" "http://$NAME:3000" "$PEOPLE" /store.json "$LENGTH" /made/tokens.txt; }
play warm
BEFORE="$(used)"
play busy
echo "{\"processor\":\"$(( ($(used) - BEFORE) / LENGTH ))% of one core\"}"
play flat
