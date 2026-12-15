# BLIND CUT
![Live Sepolia landing page](app/shots/live/live-landing.png)

BLIND CUT is a two-player confidential cut-and-choose game built on [Zama FHEVM](https://docs.zama.org/protocol).

Built for the Zama Developer Program Mainnet Season 5. This project is not audited, endorsed or operated by Zama. Use at your own risk. Sepolia testnet only; no real value.

## For judges

- Watch a real two-wallet Sepolia match, no wallet needed: TBD_SPECTATOR_URL
- Live two-wallet match evidence (Sepolia transaction list): TBD_EVIDENCE
- Demo video: TBD_VIDEO_URL

<!-- TODO before submit: live match evidence, spectator link, video URL, X post URL, rebuild Pages with VITE_DEMO_MATCH_ID=<id> -->

**Try it against a bot.** Open the [demo](https://saylool.github.io/blind-cut/), choose **Try a round vs bot**, and click **Lift my lids**. Click three crates to fill Box X, then click **Lock the split** to see the bot’s pick and the round verdict. Practice needs no wallet.

**Play on Sepolia.** Connect a Sepolia wallet, open a table and send the invite to an opponent with their own Sepolia wallet.

## Deployment

- Contract (Sepolia): [`0x348612cA852e7099FD283126778A380bFd5fc0FA`](https://sepolia.etherscan.io/address/0x348612cA852e7099FD283126778A380bFd5fc0FA) (deploy tx [`0x7f534c…8403`](https://sepolia.etherscan.io/tx/0x7f534c10df43bbf0d0682bcad4d436635f816d421f8e12681f93d1011bda8403), source verified on [Sourcify](https://repo.sourcify.dev/11155111/0x348612cA852e7099FD283126778A380bFd5fc0FA), full match)
- Etherscan: https://sepolia.etherscan.io/address/0x348612cA852e7099FD283126778A380bFd5fc0FA#code
- Live demo: https://saylool.github.io/blind-cut/

## How it maps to the judging criteria

- **Gameplay and UX** — The bot match teaches both roles, and the table shows each player which crates they can inspect.
- **Confidentiality design** — Encrypted randomness, per-player access and homomorphic scoring keep grades and medians private.
- **Fairness** — Players swap roles on a fresh deal. The contract enforces the split, the pick and the outcome.
- **Functionality** — The end-to-end scripts exercise a full local FHEVM mock match and the timeout paths.
- **Demo quality** — Wallet-free practice, a confidentiality walkthrough and the in-match ledger let judges see how the game works.
- **Code quality** — Contract tests cover game rules and confidentiality, and the test suite checks the encrypted result against a plaintext reference.

## What it is

Six crates carry encrypted grades in `[0, 15]`. In each round the Cutter privately sees crates 0-2 and the Chooser privately sees crates 3-5. The Cutter puts three crates in Box X (the other three go to Box Y). The Chooser takes one box and the Cutter gets the other. The box with the higher median wins a point. Roles swap for a freshly dealt second round, and the higher total wins the match. The game has zero financial stakes.

**Example.** Box X has 3, 11, 7. Sorted as 3, 7, 11, its middle grade is **7**. Box Y has 14, 0, 9. Sorted as 0, 9, 14, its middle grade is **9**, so Box Y wins.

The landing page offers two ways in. **Try a round vs bot** plays the same rules entirely in the browser in plaintext
(labelled "practice, not encrypted"; no wallet needed). **Play on Sepolia** is the real two-player game on the contract;
without a wallet or a configured contract address it shows what is needed instead of an error. A "How it's sealed"
drawer explains the confidentiality model in plain words, and in a match the ledger panel lists every on-chain value next
to what the current wallet can read.

## Screenshots

![Live Sepolia wallet setup](app/shots/live/live-sepolia-setup.png)

![Practice split against the bot](app/shots/polish/1280-2-split.png)

*End-to-end captures from the local test chain (same contract code).*

![Local-chain lobby](app/shots/01-lobby.png)
![Chooser picking a box](app/shots/08-chooser-pick.png)
![Match result after both rounds](app/shots/14-match-result-A.png)
![Ledger with private visibility and a public outcome](app/shots/16-final-inspector-txs.png)

## Why FHEVM

Each player’s three grades must stay private from the opponent during and after the match. Ordinary commit-reveal settlement would open all six grades to check the medians. BLIND CUT deals grades with on-chain encrypted randomness (`FHE.randEuint8`) and gives each player decryption rights over their own three grades through the ACL. Decrypted grades go to the authorized client, with no trusted dealer or game server receiving them. For confidentiality, players trust Zama’s coprocessors for encrypted randomness and computation and its threshold KMS for decryption.

The contract computes both medians and their comparison on ciphertexts. Only the three-way outcome code is publicly decrypted. It reveals which median was higher (Cutter or Chooser) or whether they tied. The split mask and the Chooser’s pick are public. Players have no grade-reveal step to withhold, and timeouts handle missed turns or an expired outcome-proof window. See [contracts/README.md](contracts/README.md) for the full confidentiality model.

## Repository layout

- `contracts/` - Solidity contract, Hardhat + FHEVM mock tests, deploy scripts, ABI.
- `app/` - React + Vite frontend (static build, no server needed).

## Run locally

Requires Node 20+. Everything runs against a local Hardhat FHEVM mock node.

```sh
# 1. contracts: install and test
cd contracts
npm ci
npm test

# 2. frontend
cd ../app
npm ci
npm run chain          # local Hardhat node with the FHEVM mock (keep running)
npm run deploy:local   # in a second terminal: deploys and writes public/local-deployment.json
npm run dev            # http://localhost:5173  (add ?player=B in a second window for the opponent)
```

`npm run sync-abi` copies the ABI from `contracts/abi/` into the app. `npm run e2e` and `npm run e2e:timeouts` run browser end-to-end scripts against the local chain and the built app (`npm run build && npx vite preview`, served at http://127.0.0.1:4173/blind-cut/; override with `APP_URL`). Run the timeout script after the main one, since it moves the chain clock. `npm run test:watch` runs the spectator tests without a chain.

## Deploy

Sepolia deployment, then the public build (details and the two-wallet live test in [contracts/DEPLOY.md](contracts/DEPLOY.md)):

```sh
cd contracts
./deploy-sepolia.sh --kuru   # chain + balance check only
./deploy-sepolia.sh          # prompts for a throwaway test-wallet key (hidden input, never stored)
cd ../app
scripts/build-pages.sh <contractAddress>   # Sepolia build in app/dist; prints what to push, pushes nothing
```

`app/dist` is fully static. The demo is served by GitHub Pages from the `gh-pages` branch (orphan, only the built
`app/dist` plus `.nojekyll`); `build-pages.sh` prints the exact worktree commands to refresh it.

Network selection at runtime: a page served from localhost uses the local mock chain and any other host uses Sepolia.
URL parameters override both ways: `?net=sepolia`, `?net=local`, and `?contract=0x...` (default: the address baked in
by `build-pages.sh` through `VITE_CONTRACT_ADDRESS`).
`?watch=<tableId>` opens the wallet-free, read-only spectator view.

## Gas and HCU

Gas figures are local samples. Headroom compares mock HCU usage with the documented Sepolia per-transaction caps of
20,000,000 global HCU and 5,000,000 depth. Live Sepolia gas, proof latency and execution remain unverified.

| Call                          |         Mock gas | Global HCU | Max HCU depth | Global / depth headroom |
| ----------------------------- | ---------------: | ---------: | ------------: | ----------------------: |
| `joinAndDeal` / `startRound2` |  557,095–594,035 |    138,000 |        23,000 |  19,862,000 / 4,977,000 |
| `submitSplit`                 |           56,817 |          0 |             0 |  20,000,000 / 5,000,000 |
| `chooseLot`                   |  388,579–391,375 |    890,096 |       360,000 |  19,109,904 / 4,640,000 |
| `finalizeRound`               | ~103,000–109,000 |          0 |             0 |  20,000,000 / 5,000,000 |

`chooseLot` uses 4.5% of the global budget and 7.2% of the depth budget. Its parallel median circuit lowers global HCU
by 12.9% and depth by 29.5% compared with the original clamp circuit. The same 80 seeded rounds matched the plaintext
reference after the change.

## License

MIT, see [LICENSE](LICENSE). The contracts package derives from the Zama FHEVM Hardhat template and keeps its original BSD-3-Clause-Clear license in [contracts/LICENSE](contracts/LICENSE).

The app bundles Big Shoulders Stencil Display, Libre Franklin and Courier Prime as self-hosted WOFF2 files under the SIL Open Font License 1.1, see [app/src/fonts/OFL.txt](app/src/fonts/OFL.txt). The crate and box art is hand-written SVG/CSS. The table and paper textures, landing backdrop, favicon set and social card were generated with Google Flow (Nano Banana) and edited through cropping, compression and a title overlay on the social card.

## Game balance FAQ

**Does choosing have an edge?** In the “Uniform-prior best responses” scenario, the Chooser won 57.2%, the Cutter won 38.8% and 4.0% tied. In “Chooser updates prior from split; same Cutter”, the Chooser won 57.8%, the Cutter won 38.2% and 4.0% tied. Each scenario sampled 2 million rounds with fresh uniform grades. The simulation uses a one-step best-response heuristic. The equilibrium outcome is unknown. Reproduce the figures from the repository root with `python3 contracts/scripts/balance-sim.py` (needs numpy).

**Why do matches draw so often?** Each player takes both roles, so the role edge cancels over a match. Draws are expected. They made up 48.0% of simulated two-round matches in “Uniform-prior best responses” and 48.1% in “Chooser updates prior from split; same Cutter”. After the contest, we plan an encrypted tie-break that sums each player’s round median differences and reveals only the match winner from that calculation.
