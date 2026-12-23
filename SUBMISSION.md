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
- Four simulated traders (momentum, mean reversion, buy-and-hold, random) commit every 10 minutes on Reflector testnet oracle prices and prove a claim after each block of 16 commitments. As of the snapshot of 23 December 2026, 15:50 UTC, they had about 300 commitments each and 72 verified claims in total (18 windows each, covering 288 of 300 or 301 commitments). The leaderboard shows, for each trader, a history summary and a coverage metric computed from the verified claims only.
- Three verified claims, taken from `web/snapshot.json` (read from the chain) and checked on the RPC as successful `verify_claim` calls to the frozen registry:
  - `buyhold`, commitments 48 to 63, return >= 0.17 %, drawdown <= 0.26 %, Sharpe >= 0.10: [`a4154a8d805d751ab5975c31ea95c1868147309992ecf133d8d43ee05c15c92b`](https://stellar.expert/explorer/testnet/tx/a4154a8d805d751ab5975c31ea95c1868147309992ecf133d8d43ee05c15c92b)
  - `meanrev`, commitments 32 to 47, return >= 0.22 %, drawdown <= 0.18 %, Sharpe >= 0.19: [`d88d3e3be9a92b95977dc82d2c7a36a8391339d6fdcdae977db51c9d5bf31abf`](https://stellar.expert/explorer/testnet/tx/d88d3e3be9a92b95977dc82d2c7a36a8391339d6fdcdae977db51c9d5bf31abf)
  - `random`, commitments 32 to 47, a bounded loss (return >= -0.22 %), drawdown <= 0.36 %: [`661f367d86fe36b154857e5d7ef17bec0365e4fecf41f31e6ecf50d29983cb66`](https://stellar.expert/explorer/testnet/tx/661f367d86fe36b154857e5d7ef17bec0365e4fecf41f31e6ecf50d29983cb66)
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
- The bots are simulated traders used as examples. They will be stopped on 28 December 2026; their proofs stay on-chain.
