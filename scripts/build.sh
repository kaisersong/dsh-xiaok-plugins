#!/bin/sh
# Build every package: esbuild bundles JS to lib/index.js (+ per-export pure),
# tsc emits declarations. Mirrors the dsh plugin layout (lib/index.js + lib/types).
set -e
cd "$(dirname "$0")/.."

echo "== typecheck + declarations =="
npx tsc -b

echo "== bundle js =="
for pkg in packages/*/*; do
  [ -d "$pkg/src" ] || continue
  mkdir -p "$pkg/lib"
  # entry index
  npx esbuild "$pkg/src/index.ts" --bundle --platform=node --format=esm \
    --external:@deepseek-ai/* --external:@xiaok/* --external:node:* \
    --outfile="$pkg/lib/index.js"
  # extra export roots (./pure, ./types)
  for extra in pure types; do
    [ -f "$pkg/src/$extra.ts" ] || continue
    npx esbuild "$pkg/src/$extra.ts" --bundle --platform=node --format=esm \
      --external:@deepseek-ai/* --external:@xiaok/* --external:node:* \
      --outfile="$pkg/lib/$extra.js"
  done
  echo "  built $(basename $(dirname $pkg))/$(basename $pkg)"
done
echo "== done =="
