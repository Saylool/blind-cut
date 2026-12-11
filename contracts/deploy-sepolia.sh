#!/usr/bin/env bash
# Safe BlindCut deploy to Sepolia. Usage: ./deploy-sepolia.sh [--kuru] [--yerel]
#   --kuru  : only check chain + balance, do not deploy
#   --yerel : test against local `npx hardhat node` (skips the Sepolia chain check)
set +o history 2>/dev/null || true
set +x
set -uo pipefail
cd "$(dirname "$0")" || exit 1

KURU=0; YEREL=0
for a in "$@"; do
  case "$a" in
    --kuru) KURU=1 ;;
    --yerel) YEREL=1 ;;
    *) echo "Bilinmeyen secenek: $a (kullanim: ./deploy-sepolia.sh [--kuru] [--yerel])" >&2; exit 2 ;;
  esac
done

KEY=""
trap 'unset KEY DEPLOYER_PRIVATE_KEY' EXIT

if [ "$YEREL" = 1 ]; then
  RPC="http://127.0.0.1:8545"; NET=localhost
else
  RPC="${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}"; NET=sepolia
fi
echo "Kullanilan RPC: $RPC"

printf 'Deployer ozel anahtari (gizli, ekranda gorunmez): ' >&2
IFS= read -rs KEY
echo >&2
KEY="${KEY//[$'\r\n ']/}"
if ! [[ "$KEY" =~ ^(0x)?[0-9a-fA-F]{64}$ ]]; then
  echo "Anahtar bicimi gecersiz (64 hex karakter olmali). Deploy yapilmadi." >&2
  exit 1
fi
[[ "$KEY" == 0x* ]] || KEY="0x$KEY"

# Key goes only into the child's environment (prefix assignment), never exported to this shell.
DEPLOYER_PRIVATE_KEY="$KEY" SEPOLIA_RPC_URL="$RPC" DEPLOY_KURU="$KURU" DEPLOY_YEREL="$YEREL" \
  npx hardhat run scripts/deploy-live.ts --network "$NET"
rc=$?
unset KEY
if [ "$rc" -ne 0 ]; then
  echo "Islem durdu (kod $rc). Yukaridaki mesaja bak." >&2
  exit "$rc"
fi
if [ "$KURU" = 0 ]; then
  echo
  echo "Sonraki adim: kontrat adresini deployments/$([ "$YEREL" = 1 ] && echo yerel || echo sepolia).json dosyasindan"
  echo "app ayarina yaz, sonra: cd ../app && npm run sync-abi"
fi
