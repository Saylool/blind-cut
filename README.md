# BLIND CUT

## For judges

BLIND CUT is a two-player confidential cut-and-choose game built on [Zama FHEVM](https://docs.zama.org/protocol) for the Zama Mainnet Season 5 Confidential Gaming contest.

**Try it in 30 seconds.** Open the [demo](https://saylool.github.io/blind-cut/), choose **Try a round vs bot**, and click **Lift my lids**. Click three crates to fill Box X, then click **Lock the split** to see the bot’s pick and the round verdict. Practice needs no wallet.

**Play the real game.** Choose **Play on Sepolia** and connect a Sepolia wallet. Open a table and send the invite to an opponent with their own Sepolia wallet.

- **Encrypted deal.** The contract generates crate grades with `FHE.randEuint8`.
- **Per-player ACL.** Each player can decrypt only their own three crates in each round.
- **Encrypted scoring.** The contract computes both medians homomorphically and publicly decrypts only the outcome code.

## Deployment

- Contract (Sepolia): [`0x348612cA852e7099FD283126778A380bFd5fc0FA`](https://sepolia.etherscan.io/address/0x348612cA852e7099FD283126778A380bFd5fc0FA) (deploy tx [`0x7f534c…8403`](https://sepolia.etherscan.io/tx/0x7f534c10df43bbf0d0682bcad4d436635f816d421f8e12681f93d1011bda8403), source verified on [Sourcify](https://repo.sourcify.dev/11155111/0x348612cA852e7099FD283126778A380bFd5fc0FA), full match)
- Etherscan: https://sepolia.etherscan.io/address/0x348612cA852e7099FD283126778A380bFd5fc0FA#code
- Live demo: https://saylool.github.io/blind-cut/
- Demo video: TBD_VIDEO_URL
- Live two-wallet match evidence: TBD_EVIDENCE

The live match evidence is a list of Sepolia transaction hashes for the match.

## How it maps to the judging criteria

- **Gameplay and UX** — The bot match teaches both roles, and the table shows each player which crates they can inspect.
- **Confidentiality design** — Encrypted randomness, per-player access and homomorphic scoring keep grades and medians private.
- **Fairness** — Players swap roles on a fresh deal. The contract enforces the split, the pick and the outcome.
- **Functionality** — The end-to-end scripts exercise a full local FHEVM mock match and the timeout paths. Live Sepolia evidence belongs in Deployment.
- **Demo quality** — Wallet-free practice, a confidentiality walkthrough and the in-match ledger let judges see how the game works.
- **Code quality** — Contract tests cover game rules and confidentiality, and the test suite checks the encrypted result against a plaintext reference.

## What it is

Six crates carry encrypted grades in `[0, 15]`. In each round the Cutter privately sees crates 0-2 and the Chooser privately sees crates 3-5. The Cutter puts three crates in Box X (the other three go to Box Y). The Chooser takes one box and the Cutter gets the other. The box with the higher median wins a point. Roles swap for a freshly dealt second round, and the higher total wins the match. The game has zero financial stakes.

The landing page offers two ways in. **Try a round vs bot** plays the same rules entirely in the browser in plaintext
(labelled "practice, not encrypted"; no wallet needed). **Play on Sepolia** is the real two-player game on the contract;
without a wallet or a configured contract address it shows what is needed instead of an error. A "How it's sealed"
drawer explains the confidentiality model in plain words, and in a match the ledger panel lists every on-chain value next
to what the current wallet can read.

## Screenshots

Screenshots showing **Play on local chain** were captured on the local test chain.

![Landing with practice and local-chain entry points](app/shots/polish/1280-0-landing.png)
![Practice split against the bot](app/shots/polish/1280-2-split.png)
![Local-chain lobby](app/shots/01-lobby.png)
![Chooser picking a box](app/shots/08-chooser-pick.png)
![Match result after both rounds](app/shots/14-match-result-A.png)
![Ledger with private visibility and a public outcome](app/shots/16-final-inspector-txs.png)

## Why FHEVM

The players need disjoint private views of random grades, and the result must be computed from both views without revealing them. Commit-reveal needs a dealer to hand each player only their three grades, and revealing commitments to check the medians would publish all six grades and let a player stall by withholding a reveal. A public VRF seed would let both players compute every grade before moving. With FHEVM the contract deals encrypted randomness (`FHE.randEuint8`), grants each player decryption rights over only their half, computes both medians homomorphically, and publicly decrypts only the outcome code (tie / Cutter / Chooser). Grades and medians are never on-chain in plaintext. See [contracts/README.md](contracts/README.md) for the full confidentiality model.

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

`npm run sync-abi` copies the ABI from `contracts/abi/` into the app. `npm run e2e` and `npm run e2e:timeouts` run browser end-to-end scripts against the local chain and the built app (`npm run build && npx vite preview`, served at http://127.0.0.1:4173/blind-cut/; override with `APP_URL`). Run the timeout script after the main one, since it moves the chain clock.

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

The app bundles Big Shoulders Stencil Display, Libre Franklin and Courier Prime as self-hosted WOFF2 files under the SIL Open Font License 1.1, see [app/src/fonts/OFL.txt](app/src/fonts/OFL.txt). All crate and table art is hand-written SVG/CSS in this repository.
