# BLIND CUT

A two-player confidential cut-and-choose game on [Zama FHEVM](https://docs.zama.org/protocol), built for the Zama Mainnet Season 5 Confidential Gaming contest.

- Contract (Sepolia): `<CONTRACT_ADDRESS>`
- Live demo: https://saylool.github.io/blind-cut/

## What it is

Six crates carry encrypted grades in `[0, 15]`. In each round the Cutter privately sees crates 0-2 and the Chooser privately sees crates 3-5. The Cutter puts three crates in Box X (the other three go to Box Y). The Chooser takes one box and the Cutter gets the other. The box with the higher median wins a point. Roles swap for a freshly dealt second round, and the higher total wins the match. The game has zero financial stakes.

![The table](app/shots/redesign/after-landing.png)
![Practice round vs bot](app/shots/redesign/after-practice.png)
![Sealed table](app/shots/03-table-sealed-chooser.png)
![Cutter view, decrypted](app/shots/04-cutter-view-decrypted.png)
![Partition](app/shots/06-cutter-partition.png)
![Chooser pick](app/shots/08-chooser-pick.png)
![Round verdict](app/shots/10-round1-verdict-A.png)
![Ledger: unauthorized peek rejected](app/shots/11-inspector-acl-peek-rejected.png)
![Match result](app/shots/14-match-result-A.png)

The landing page offers two ways in. **Try a round vs bot** plays the same rules entirely in the browser in plaintext
(labelled "practice, not encrypted"; no wallet needed). **Play on Sepolia** is the real two-player game on the contract;
without a wallet or a configured contract address it shows what is needed instead of an error. A "How it's sealed"
drawer explains the confidentiality model in plain words, and in a match the ledger panel lists every on-chain value next
to what the current wallet can read.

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

Without `VITE_NETWORK`, a page served from localhost uses the local mock chain and any other host (the GitHub Pages demo) uses Sepolia.

## Deploy

Sepolia deployment (see [contracts/DEPLOY.md](contracts/DEPLOY.md) for details):

```sh
cd contracts
export SEPOLIA_RPC_URL=...   # optional, defaults to a public Sepolia RPC
./deploy-sepolia.sh          # prompts for a test-wallet key (hidden input, never stored); --kuru = dry run
```

Then set `VITE_NETWORK=sepolia`, `VITE_CONTRACT_ADDRESS=<CONTRACT_ADDRESS>` (and RPC/chain id as in `app/.env.sepolia.example`) and build the app:

```sh
cd app && npm run build   # outputs app/dist, base path /blind-cut/
```

`app/dist` is fully static and can be served from GitHub Pages at https://saylool.github.io/blind-cut/.

## Deploy demo

The demo is served by GitHub Pages from the `gh-pages` branch (orphan, contains only the built `app/dist` plus `.nojekyll`). To refresh it: `cd app && npm run build`, then commit the contents of `app/dist` to `gh-pages` (for example from a temporary `git worktree`) and push.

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
