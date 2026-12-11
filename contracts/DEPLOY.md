# BlindCut Sepolia deploy (Samet icin)

Anahtar sadece senin terminalinde, gizli girisle okunur. Dosyaya, loga, history'ye yazilmaz.

## Komutlar
```bash
cd ~/Desktop/hachetonfikribulanai/yarisma/zama-s5-blind-cut/contracts
./deploy-sepolia.sh --kuru   # sadece zincir + bakiye kontrolu, deploy yok
./deploy-sepolia.sh          # gercek deploy
```
Ozel RPC istersen: `SEPOLIA_RPC_URL=https://... ./deploy-sepolia.sh` (varsayilan: publicnode).

## Ne yazdirir
1. `Kullanilan RPC: ...`
2. Anahtar sorusu (yazdiklarin gorunmez, yapistir + Enter)
3. `Deployer adresi (acik): 0x...` (sadece acik adres)
4. `Zincir dogru: Sepolia (11155111)`
5. Gas tahmini, gereken ETH (x1.5 paylı), bakiye
6. Deploy: `Tx hash`, `Kontrat adresi`, `Blok`; `deployments/sepolia.json` yazilir (gizli bilgi yok)

## Bakiye az ise
Mesaj "Bakiye yetersiz" der ve deployer adresini gosterir. O adrese Sepolia faucet'ten ETH al
(ornek: Google Cloud Web3 Sepolia faucet, Alchemy/Infura faucet), birkac dakika bekle, `--kuru` ile tekrar kontrol et.

## Sonrasi
Kontrat adresini app ayarina yaz, sonra `cd ../app && npm run sync-abi`.

## Uyari
Ozel anahtari ASLA sohbete (Claude dahil), Slack'e, e-postaya yapistirma. Sadece bu scriptin gizli sorusuna yaz.
Mumkunse sadece test icin ayrilmis, icinde cok az Sepolia ETH olan yeni bir cuzdan kullan.
`deployments/` klasoru .gitignore'da; adresi gerekirse elle not al.
