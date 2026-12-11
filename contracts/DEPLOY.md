# BlindCut Sepolia deploy

Everything below runs from this repository (`blind-cut`, branch `redesign-tabletop`). The private key
is read only by `deploy-sepolia.sh` through a hidden prompt: it is never written to a file, a log,
a command argument or shell history.

**Use a throwaway test wallet** that holds only faucet Sepolia ETH, never a wallet with real funds.
While the deploy runs, the key sits in the environment of the Hardhat child process, and any other
process running as the same user can read it (`/proc/<pid>/environ`).

## Path: deploy → verify → build → push → live match

```bash
cd contracts
npm ci
./deploy-sepolia.sh --kuru   # chain + balance check only, no deploy
./deploy-sepolia.sh          # real deploy
```

Optional own RPC: `SEPOLIA_RPC_URL=https://... ./deploy-sepolia.sh` (default: publicnode). Only the
host of the RPC URL is printed, so a provider API key in the path does not appear on screen.

What it prints:
1. `Kullanilan RPC: https://<host>/...` and a chain-id preflight (the key is not asked for if the RPC
   is unreachable or on the wrong chain)
2. The throwaway-wallet warning, then the hidden key prompt (paste + Enter)
3. `Deployer adresi (acik): 0x...` (public address only), `Zincir dogru: Sepolia (11155111)`
4. Gas estimate, required ETH (x1.5 margin), balance
5. `Tx hash`, `Kontrat adresi`, `Blok`; `deployments/sepolia.json` (no secrets, git-ignored)
6. The exact follow-up commands (it does **not** run them):
   - source verification: `npx --no-install hardhat verify --network sepolia <address>` (Sourcify,
     no API key; Etherscan too when `ETHERSCAN_API_KEY` is set)
   - the public build: `../app/scripts/build-pages.sh <address>`

`app/scripts/build-pages.sh <address>` builds `app/dist` for Sepolia with that contract as the
default, checks the address is in the bundle, and prints what to push (README line, branch,
`gh-pages`). It never pushes.

If the script stops **after** printing `Tx hash`, check that hash on
https://sepolia.etherscan.io before running it again: if the transaction went through, the contract
already exists and a rerun would deploy a second one.

## Low balance

The message says `Bakiye yetersiz` and shows the deployer address. Get Sepolia ETH from a faucet
(Google Cloud Web3, Alchemy, Infura), wait a few minutes, check again with `--kuru`.

## Live two-player test

Kısa adımlar. Amaç: herkese açık sayfada iki ayrı cüzdanla 2 turluk tam bir maç.

**Hazırlık**
1. Oyuncu 1 = ana Brave profili, kendi cüzdanı. Oyuncu 2 = ikinci Brave profili (ör. "Web3 wallet"
   profili) ya da ikinci bir tarayıcı, **başka** bir cüzdan hesabı. Aynı profilde iki pencere olmaz:
   cüzdan hesabı ortaktır, ikinci oyuncu "WrongPlayer" alır.
2. İki cüzdan da Sepolia ağında ve ikisinde de faucet test ETH'si var (oyuncu 2 dağıtımı öder,
   ~0,64M gas; her birine ~0,05 Sepolia ETH yeter).
3. Sayfa: https://saylool.github.io/blind-cut/ (adres build'e gömülü; gerekirse `?contract=0x...`).

**Tur 1 (Oyuncu 1 keser, Oyuncu 2 seçer)**
1. Oyuncu 1: **Play on Sepolia** → **Connect wallet** → cüzdanda onay. Üstte "Sepolia test network"
   ve kendi adresin görünür.
2. Oyuncu 1: **Open a table** → cüzdanda işlemi onayla. "Table N is open" ve bir bağlantı çıkar.
   Bağlantıyı kopyala, Oyuncu 2'nin profilinde aç.
3. Oyuncu 2: **Connect wallet** → **Sit down and deal** → işlemi onayla. İki ekranda da "1 of 2"
   görünür; altı kasa kapalı.
4. İki oyuncu da **Lift my lids** → cüzdanda imza (işlem değil, ücretsiz). Her biri sadece kendi
   üç kasasının notunu görür (Oyuncu 1: kasa 0-2, Oyuncu 2: kasa 3-5). İlk denemede "not ready yet,
   retry 2/5" yazabilir, bekle.
5. Oyuncu 1: kasalara tıklayarak 3'ünü Box X'e, 3'ünü Box Y'ye koy → **Lock the split** → onayla.
6. Oyuncu 2: **Take Box X** ya da **Take Box Y** → onayla. Ekran "Resolving" olur; Oyuncu 2'nin
   penceresi turu kendisi kapatır (açık şifre çözme + kanıt işlemi, bir onay daha). Olmazsa herhangi
   biri **Settle the round**'a basar.
7. Başarı: iki ekranda da aynı damga, "CUTTER WINS ROUND 1" / "CHOOSER WINS ROUND 1" / "ROUND 1 TIE",
   skor güncellenir.

**Tur 2 (roller değişir)**
8. Herhangi biri **Deal round 2** → onayla. Artık Oyuncu 2 keser, Oyuncu 1 seçer; yeni altı kasa.
9. Adım 4-6'yı rolleri değiştirerek tekrarla.
10. Başarı: iki ekranda da maç sonucu kutusu (kazanan ya da "MATCH DRAW") ve aynı final skor.

**Defter kontrolü (peek reddi)**
11. Herhangi bir oyuncu: üstte **Ledger: on-chain view vs your view** → **Try to open lot N (not
    yours)**. Beklenen: kayıtta `REJECTED: User 0x... is not authorized to user decrypt handle ...`.
    Rakibin kasası bu cüzdana açılmaz; ekran görüntüsünü al.
12. Defterde işlem listesi Etherscan bağlantılarıyla görünür; bir tanesini açıp kontrolün doğru
    adres olduğunu doğrula.

Not: her hamle için 5 dakika süre var (sonuç kapatma 15 dakika). Kaydı önce oyunla al, anlatımı
sonra ekle. Cüzdanda hesap ya da ağ değişirse sayfa kendini yeniler.

## Warning

Never paste the private key into a chat (Claude included), Slack or email. Type it only into this
script's hidden prompt. `deployments/` is git-ignored; note the address by hand if needed.
