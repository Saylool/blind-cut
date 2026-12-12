#!/usr/bin/env bash
# Build the public GitHub Pages demo for a deployed Sepolia contract. Does NOT push.
# Usage: app/scripts/build-pages.sh <contractAddress>
#   PAGES_RPC_URL  optional public read RPC (baked into the public bundle, so never use a
#                  URL that carries a private API key). Default: publicnode Sepolia.
#   VITE_DEMO_MATCH_ID  optional finished Sepolia table number to link on the landing page.
set -euo pipefail
ADDR="${1:-}"
if ! [[ "$ADDR" =~ ^0x[0-9a-fA-F]{40}$ ]]; then
  echo "Usage: $0 <contractAddress>   (0x + 40 hex characters)" >&2
  exit 2
fi
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$APP_DIR/.." && pwd)"
cd "$APP_DIR"

npm run --silent sync-abi

# Shell values take precedence over any .env / .env.local file Vite would load.
VITE_NETWORK=sepolia \
VITE_CHAIN_ID=11155111 \
VITE_CONTRACT_ADDRESS="$ADDR" \
VITE_RPC_URL="${PAGES_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}" \
VITE_EXPLORER_URL="https://sepolia.etherscan.io" \
VITE_DEMO_MATCH_ID="${VITE_DEMO_MATCH_ID:-}" \
  npm run --silent build

grep -q -i "${ADDR#0x}" dist/assets/*.js || { echo "Contract address not found in the bundle; aborting." >&2; exit 1; }
touch dist/.nojekyll

BRANCH="$(git -C "$REPO_DIR" branch --show-current)"
cat <<EOF

Built app/dist for Sepolia, contract $ADDR.
Check locally first: cd $APP_DIR && npx vite preview   ->  http://127.0.0.1:4173/blind-cut/
(the preview runs on localhost; the Sepolia build still targets Sepolia because VITE_NETWORK=sepolia)

Nothing was pushed. After the owner's approval:
  1. README: fill in TBD_CONTRACT_ADDRESS and TBD_ETHERSCAN_URL:
       - Contract (Sepolia): \`$ADDR\`
       - Etherscan: https://sepolia.etherscan.io/address/$ADDR#code
     then commit on $BRANCH and push it:
       git -C $REPO_DIR push origin $BRANCH
  2. Publish app/dist to gh-pages (orphan branch, only the build):
       git -C $REPO_DIR worktree add /tmp/blind-cut-gh-pages gh-pages
       rsync -a --delete --exclude .git $APP_DIR/dist/ /tmp/blind-cut-gh-pages/
       git -C /tmp/blind-cut-gh-pages add -A
       git -C /tmp/blind-cut-gh-pages commit -m "Sepolia demo: $ADDR"
       git -C /tmp/blind-cut-gh-pages push origin gh-pages
       git -C $REPO_DIR worktree remove /tmp/blind-cut-gh-pages
  3. Open https://saylool.github.io/blind-cut/ and play the two-wallet match (contracts/DEPLOY.md).
EOF
