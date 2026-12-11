#!/usr/bin/env bash
# Safe BlindCut deploy to Sepolia. Usage: ./deploy-sepolia.sh [--kuru] [--yerel]
#   --kuru  : only check chain + balance, do not deploy
#   --yerel : test against a local `npx hardhat node` (chain 31337 only)
# The key is read with a hidden prompt and passed only to the Hardhat child process.
# It is never written to a file, a log, a command argument or this shell's history.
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
  RPC="http://127.0.0.1:8545"; NET=localhost; WANT_CHAIN=31337
else
  RPC="${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}"; NET=sepolia; WANT_CHAIN=11155111
fi
# Print only scheme + host: provider URLs (Alchemy/Infura) carry an API key in the path.
RPC_HOST="${RPC#*://}"; RPC_HOST="${RPC_HOST%%/*}"; RPC_HOST="${RPC_HOST##*@}"
echo "Kullanilan RPC: ${RPC%%://*}://${RPC_HOST}/..."

if [ ! -x node_modules/.bin/hardhat ]; then
  echo "node_modules/.bin/hardhat yok. Once 'npm ci' calistir (anahtar sorulmadi)." >&2
  exit 1
fi

# Preflight before the key prompt: the key is never typed for an unreachable or wrong network.
CHAIN=$(BC_RPC="$RPC" node -e '
  fetch(process.env.BC_RPC, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    signal: AbortSignal.timeout(15000) })
    .then((r) => r.json()).then((j) => console.log(Number(BigInt(j.result))))
    .catch(() => console.log("HATA"));' 2>/dev/null)
if [ "$CHAIN" != "$WANT_CHAIN" ]; then
  echo "On kontrol: RPC zinciri '${CHAIN:-yok}', beklenen $WANT_CHAIN. Anahtar sorulmadi, deploy yapilmadi." >&2
  exit 1
fi
echo "On kontrol: zincir $CHAIN dogru."

cat >&2 <<'UYARI'

UYARI: Sadece bu is icin acilmis, icinde yalnizca faucet Sepolia ETH olan TEK KULLANIMLIK bir
test cuzdani kullan. Gercek para tutan bir cuzdanin anahtarini ASLA girme: deploy surerken
anahtar alt surecin ortam degiskenindedir ve ayni kullanicinin calistirdigi baska surecler
(/proc/<pid>/environ) onu okuyabilir.

UYARI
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
# --no-install: never download a package while the key is in the environment.
DEPLOYER_PRIVATE_KEY="$KEY" SEPOLIA_RPC_URL="$RPC" DEPLOY_KURU="$KURU" DEPLOY_YEREL="$YEREL" \
  npx --no-install hardhat run scripts/deploy-live.ts --network "$NET"
rc=$?
unset KEY
if [ "$rc" -ne 0 ]; then
  echo "Islem durdu (kod $rc). Yukaridaki mesaja bak." >&2
  echo "Ekranda 'Tx hash' cikmissa, tekrar calistirmadan once o hash'i Etherscan'de kontrol et" >&2
  echo "(islem gecmisse kontrat zaten deploy edilmistir; ikinci deploy yapma)." >&2
  exit "$rc"
fi
if [ "$KURU" = 0 ]; then
  FILE="deployments/$([ "$YEREL" = 1 ] && echo yerel || echo sepolia).json"
  ADDR=$(node -p 'require("./'"$FILE"'").address' 2>/dev/null || true)
  echo
  echo "Kontrat adresi: ${ADDR:-<$FILE icinde>}"
  if [ "$YEREL" = 0 ]; then
    echo
    echo "1) Kaynak kodu dogrula (anahtar gerekmez, bu script CALISTIRMAZ):"
    echo "   cd $(pwd) && npx --no-install hardhat verify --network sepolia ${ADDR:-<adres>}"
    echo "   (Sourcify; Etherscan da istenirse ETHERSCAN_API_KEY ortamda tanimliyken ayni komut)"
    echo "   Kontrol: https://sourcify.dev/#/lookup/${ADDR:-<adres>}  ve  https://sepolia.etherscan.io/address/${ADDR:-<adres>}#code"
    echo "2) Public demo build'i (push yapmaz, ne push edilecegini yazar):"
    echo "   ../app/scripts/build-pages.sh ${ADDR:-<adres>}"
  fi
fi
