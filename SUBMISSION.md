# ProofOfAlpha: BUIDL description (draft)

**One-liner.** Prove a trading track record on Stellar with zero-knowledge proofs, without revealing a single position and without being able to rewrite history.

**Live leaderboard:** https://popsgoat.github.io/proofofalphapops/web/leaderboard.html
**Code:** https://github.com/PopsGoat/proofofalphapops (MIT). Judges: see "Quick start for judges" in README.md (`npm ci`, `cargo test`, `npm run demo`, `npm run web`).

## Problem

Signal sellers, traders raising capital and prop-firm candidates prove their performance with screenshots or CSV exports, which are easy to fake. Showing the real trades gives the strategy away. A ZK proof on a log uploaded after the fact cannot show that the log was not edited or cherry-picked. Here, each commitment is dated on-chain before its outcome is known.

## Solution

ProofOfAlpha provides the integrity layer of a track record: positions committed before the outcome, results proven in zero knowledge, and a coverage metric that exposes cherry-picking. Each proof covers one window of 16 commitments. Proving a long record needs overlapping windows and an aggregating proof: that is the next step, and it builds on the same commitment chain.

The trader commits to their positions on XLM, BTC and ETH in real time on Stellar, once per period, as a Poseidon hash. The registry contract reads the three prices itself from a SEP-40 oracle and chains each commitment with its prices into an on-chain accumulator that starts from the trader's own address. Later, a Groth16 proof shows that over 16 consecutive commitments the portfolio returned at least X % (or lost at most X %), kept its maximum drawdown under Y %, reached a per-period Sharpe ratio of at least S and never had a gross exposure above its declared capital. The registry verifies the proof on-chain and records the claim. Nobody sees the positions, the past cannot be edited, and another account cannot replay the proof.

## Why ZK on Stellar

- Stellar's native BN254 and Poseidon host functions make on-chain Groth16 verification affordable: about 34 M CPU instructions per `verify_claim` and about 3.7 M per commitment (three oracle reads and a Poseidon hash).
- Reflector provides SEP-40 prices on testnet, so the contract anchors the data itself instead of trusting an uploaded log.
- Soroban storage keeps every commitment and claim public, so a claim can be checked by anyone without trusting the trader or a server.

## Who it is for and what comes next

- **Who it is for:** signal sellers who want subscribers to check a record before paying, traders raising capital, prop-firm candidates, and copy-trading communities that need to screen the traders they follow.
- **Possible next steps (not built yet), in order:** overlapping windows with a recursive or aggregating proof over a long period, a mainnet deployment, a multi-party trusted-setup ceremony, an attestation that the declared positions were executed at a broker, and more assets.

## Architecture (5 lines)

1. `scripts/trader.js` hashes positions and salt off-chain (Poseidon); `registry.commit` stores the commitment.
2. `registry` reads XLM, BTC, ETH prices from the oracle (SEP-40), rejects stale prices and updates `acc_t = Poseidon(acc, c_t, prices)`.
3. `circuits/performance.circom` (about 42,500 constraints) recomputes the chain, PnL, drawdown, Sharpe and exposure from the secret positions.
4. `registry.verify_claim` calls `groth16-verifier` (BN254 host functions) against the accumulators it stored, then records the claim and emits `claim_verified`.
5. `web/` reads the registry straight from the testnet (profile and leaderboard), with a dated snapshot as fallback when the public RPC is busy.

## What is deployed (Stellar testnet)

- Registry (frozen, used by the four bots): [`CAGWM2GLAATZXLOM3GI2ZNUKN6UULQQ375GKRF3JWALFD6TULUWM43QF`](https://stellar.expert/explorer/testnet/contract/CAGWM2GLAATZXLOM3GI2ZNUKN6UULQQ375GKRF3JWALFD6TULUWM43QF)
- Groth16 verifier: [`CAMOX454QTLQ4I3IAEL4UZXTBYFICY7CUIRKX5WEU4IAFG32USQ3MPTL`](https://stellar.expert/explorer/testnet/contract/CAMOX454QTLQ4I3IAEL4UZXTBYFICY7CUIRKX5WEU4IAFG32USQ3MPTL)
- Reflector testnet oracle (CEX & DEX): [`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63)
- Four simulated traders (momentum, mean reversion, buy-and-hold, random) committed every 10 minutes on Reflector testnet oracle prices and proved a claim after each block of 16 commitments. Final figures, from the snapshot of 28 December 2026, 20:18 UTC (after the bots were stopped): 1,046 commitments each (1,047 for `momentum`), 65 verified windows each (260 verified claims in total), and a coverage of 1,040 commitments out of 1,046 (99.4 %; 99.3 % for `momentum`). The leaderboard shows, for each trader, a history summary and a coverage metric computed from the verified claims only.
- Three verified claims, taken from `web/snapshot.json` (read from the chain) and checked on the RPC as successful `verify_claim` calls to the frozen registry:
  - `meanrev`, commitments 976 to 991, return >= 0.39 %, drawdown <= 0.13 %, Sharpe >= 0.34: [`a9ad2a8bcc242ca64df136be6508ad3b6cfce87b74ed48dd60da4b38a531e35f`](https://stellar.expert/explorer/testnet/tx/a9ad2a8bcc242ca64df136be6508ad3b6cfce87b74ed48dd60da4b38a531e35f)
  - `buyhold`, commitments 1024 to 1039, return >= 0.37 %, drawdown <= 0.16 %, Sharpe >= 0.34: [`f1eda4f60d603f42dccad5ba68cbc677aef7f93cbec138f749ab7b492df31115`](https://stellar.expert/explorer/testnet/tx/f1eda4f60d603f42dccad5ba68cbc677aef7f93cbec138f749ab7b492df31115)
  - `momentum`, commitments 960 to 975, a bounded loss (return >= -0.93 %), drawdown <= 1.13 %: [`396bce7d2d1f2912e05cca3e1a536ee98be68ee6c584fe64ccc7a9bd763d2910`](https://stellar.expert/explorer/testnet/tx/396bce7d2d1f2912e05cca3e1a536ee98be68ee6c584fe64ccc7a9bd763d2910)
- One-command demo (`npm run demo`, about 6 minutes): deploys its own oracle, verifier and registry, 16 commitments, a claim verified on-chain, an overstated claim and a copier replay both rejected with `Error(Contract, #9)`.
- Tests: 25 contract tests, 32 circuit checks, format check of the snapshot, all run by GitHub CI.

## Limits and honest claims

- Each proof covers one window of 16 commitments. A proof over a long period requires overlapping windows and a recursive or aggregating proof: this is the first next step. The history summary and the coverage metric are computed from the verified windows only; they are informational and do not replace a single proof over the whole period. A trader chooses which windows to prove: the coverage metric makes cherry-picking visible.
- Paper trading only: positions are declared and committed in real time, not executed at a broker.
- A badge proves a result over one window of 16 commitments, not skill or a statistical edge.
- The Sharpe ratio is per period on 15 observations (not annualized), so it is indicative.
- Prices come from the Reflector testnet oracle, with no promise that they match the market exactly; the oracle lag is bounded by about one period.
- The Groth16 trusted setup was done by one person (a multi-party ceremony would be needed in production).
- The trader chooses which windows to claim; every commitment and claim stays public, so the choice is visible.
- The bots are simulated traders used as examples. They were stopped on 28 December 2026; their commitments and verified claims remain readable on the registry and on the public leaderboard.
