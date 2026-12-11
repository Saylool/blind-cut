#!/usr/bin/env bash
# Starts a local FHEVM mock chain (hardhat node + @fhevm/hardhat-plugin) from a
# snapshot of ../contracts copied to $CHAIN_DIR, so nothing is written inside contracts/.
# Usage: npm run chain   (then, in another shell: npm run deploy:local)
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$(cd "$APP_DIR/../contracts" && pwd)"
CHAIN_DIR="${CHAIN_DIR:-/tmp/blindcut-chain}"
mkdir -p "$CHAIN_DIR"
rsync -a --delete \
  --exclude node_modules --exclude artifacts --exclude cache --exclude fhevmTemp \
  --exclude types --exclude 'out-*' --exclude deployments \
  "$SRC/" "$CHAIN_DIR/"
ln -sfn "$SRC/node_modules" "$CHAIN_DIR/node_modules"
export HARDHAT_DISABLE_TELEMETRY_PROMPT=true CI=true
export XDG_CONFIG_HOME="$CHAIN_DIR/.xdg/config" XDG_CACHE_HOME="$CHAIN_DIR/.xdg/cache" XDG_DATA_HOME="$CHAIN_DIR/.xdg/data" XDG_STATE_HOME="$CHAIN_DIR/.xdg/state"
cd "$CHAIN_DIR"
TS_NODE_TRANSPILE_ONLY=true ./node_modules/.bin/hardhat compile
exec ./node_modules/.bin/hardhat node --hostname 127.0.0.1 --port "${CHAIN_PORT:-8545}"
