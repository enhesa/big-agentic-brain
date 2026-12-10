#!/usr/bin/env bash
# Seeds a LOCAL brain with the sample content in content/demo-seed.json (the same
# file BAB_SEED_DEMO loads). Idempotent (every POST carries an Idempotency-Key).
# Never run against a public host: it writes as made-up colleagues.
set -euo pipefail
O="${BAB_ORIGIN:-http://localhost:3000}"
case "$O" in *example.com*) echo "refusing to seed a non-local origin: $O" >&2; exit 1;; esac
echo "Seeding ${O}"
echo "This script talks to ${O}. The default is port 3000, the container port. For pnpm dev, set BAB_ORIGIN=http://localhost:4310."
export BAB_ORIGIN="$O"
cd "$(dirname "$0")/.."
exec node scripts/seed-demo-post.mjs
