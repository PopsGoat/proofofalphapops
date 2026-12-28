# ProofOfAlpha

**Prove a trading track record on Stellar without revealing a single position, and without being able to rewrite history.**

A trader commits to their positions on a portfolio of three assets (XLM, BTC, ETH) in real time on Stellar. Later, a zero-knowledge proof shows that over 16 consecutive periods the portfolio returned at least X %, kept its maximum drawdown under Y % and reached a Sharpe ratio of at least S, with a gross exposure never above its declared capital. Losing records can be proven honestly too, but never dressed up as profitable. Anyone can verify the claim on-chain. Nobody sees the trades.

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). Everything runs on the Stellar testnet (Protocol 30).

**Live leaderboard:** [https://popsgoat.github.io/proofofalphapops/web/leaderboard.html](https://popsgoat.github.io/proofofalphapops/web/leaderboard.html) (four simulated traders on the Reflector testnet oracle). If the public testnet RPC is busy, the page shows a snapshot of the same on-chain data, with its date, instead of an empty page.

## Quick start for judges

Requirements: **Node.js 22**, **Rust** (stable) with `rustup target add wasm32v1-none`, and **Stellar CLI 30.0.1** (`cargo install --locked stellar-cli@30.0.1`; on Linux it needs `libdbus-1-dev libudev-dev pkg-config`). circom is **not** needed: the compiled circuit and proving key are in `artifacts/`. No key or environment variable is needed: the scripts create throwaway testnet accounts with friendbot. Full Windows/WSL setup in [SETUP.md](SETUP.md).

```
git clone https://github.com/PopsGoat/proofofalphapops.git
cd proofofalphapops
npm ci
cargo test          # 25 contract tests
npm run demo        # about 6 minutes on testnet: deploy, 16 commitments, proof verified on-chain, 2 attacks rejected
npm run web         # http://localhost:8080/web/ (profile) and http://localhost:8080/web/leaderboard.html
```

Expected end of `npm run demo` (exit code 0): one verified claim (`Declaration n. 0 verifiee : rendement >= 9.31 %, drawdown <= 0.51 %, Sharpe par periode >= 1.18`) and two `Error(Contract, #9)` lines, the overstated return and the copier replay being rejected. Every contract ID and transaction hash is then in `deployments/demo.json`. More commands in [AGENTS.md](AGENTS.md).

## Limits and honest claims

- **One proof, one window.** Each proof covers one window of 16 commitments. A proof over a long period requires overlapping windows and a recursive or aggregating proof: this is the first next step. The history summary and the coverage metric are computed from the verified windows only; they are informational and do not replace a single proof over the whole period. A trader chooses which windows to prove: the coverage metric makes cherry-picking visible.
- **Paper trading only.** Positions are declared and committed in real time; they are not orders executed at a broker. The proof shows what a declared portfolio would have done at the recorded prices.
- **A badge is about one window.** A verified claim proves a result over one window of 16 commitments. It does not prove skill or a statistical edge.
- **The Sharpe ratio is indicative.** It is computed per period on the 15 PnL values of a window (no risk-free rate, not annualized). With 15 observations it is a rough indicator, not a precise statistic.
- **Prices come from the Reflector testnet oracle.** The registry reads them itself (SEP-40), but they are the oracle's testnet prices, not a guarantee of the exact market price. The oracle publishes with a delay, and the registry accepts a price up to about one period old, so the lag is bounded by about one period (see below).
- **Trusted setup by one person.** The Groth16 setup was done locally by a single person. Fine for a demo, not for production (a multi-party ceremony would be needed).
- **The trader chooses the claimed windows.** A trader could prove only their best window. The registry keeps every commitment and every claim with its window, so this choice is visible.
- **The bots are examples.** `momentum`, `meanrev`, `buyhold` and `random` are simulated traders used to demonstrate the product.
- **The one-command demo uses a demo oracle** whose admin sets the prices, so it can be replayed in minutes. The bots use Reflector testnet oracle prices.

## The problem

Signal sellers, traders raising capital and prop-firm candidates prove their performance with screenshots or CSV exports. Those are easy to fake. Showing the real trades gives the strategy away, so good traders don't. Existing ZK track-record projects prove statistics on a trade log **uploaded after the fact**, so the trader can still fabricate or cherry-pick the log.

ProofOfAlpha closes that gap: positions are committed while they are live, prices are read by the contract itself, and the proof is checked against what is stored on-chain.

**Who it is for:** signal channels and copy-trading communities (subscribers check a claim before paying), allocators and prop firms screening traders, and traders who want a verifiable track record without leaking their edge.

## How it works

1. **Commit in real time.** Each period, the trader sends `c_t = Poseidon(pos_XLM, pos_BTC, pos_ETH, salt_t)` to the registry contract, positions counted in lots (1 XLM, 0.0001 BTC, 0.001 ETH). One commitment per period, no going back.
2. **Prices anchored by the contract.** At commit time the registry reads the three prices from a SEP-40 oracle ([Reflector](https://reflector.network) on testnet, or a demo oracle), refuses any price older than one period, converts each to the price of one lot (`price / 10^shift`, set per asset at deployment), and updates an on-chain accumulator `acc_t = Poseidon(acc_{t-1}, c_t, p_XLM, p_BTC, p_ETH)`.
3. **Bound to the trader.** Each chain starts from `acc_0 = Poseidon(trader_id)`, where `trader_id` is the SHA-256 of the trader's address (XDR) with its top byte cleared. A copier who mirrors the exact same commitments at the same prices gets a different chain, so they cannot replay someone else's proof.
4. **Prove, don't show.** A Circom circuit takes the secret positions and salts, recomputes the hash chain up to the stored accumulator, then the portfolio PnL, equity, running peak, drawdown and Sharpe ratio, and enforces `return >= rmin` (negative allowed), `drawdown <= ddmax`, `Sharpe >= s` and a gross exposure `Σ |position × price| <= capital` at every period.
5. **Verify on-chain.** `verify_claim` reads the stored accumulators at both ends of the window, has the Groth16 proof checked with Stellar's native BN254 host functions, records the claim and emits a `claim_verified` event.

```
trader (off-chain)                     Stellar testnet
------------------                     ---------------
position, salt ──Poseidon──► c_t ───► registry.commit(c_t) ──► reads oracle price (SEP-40)
                                                         └──► acc_t = Poseidon(acc, c_t, price)
positions, salts, prices ──Groth16──► proof ──► registry.verify_claim(window, X, Y, capital, proof)
                                                         └──► groth16-verifier (BN254 host fns)
                                                         └──► stores Claim, emits claim_verified
```

Public: the trader's address, the commitments, the prices, the claim. Private: every position (side and size) and salt.

## Run the demo (one command)

```
npm ci
npm run demo
```

In about 6 minutes on the testnet, the script deploys the demo oracle, the verifier and the registry, registers a trader who commits secret positions on XLM, BTC and ETH every 20-second period for 16 periods, generates the ZK proof of the resulting performance (return, drawdown, Sharpe) and gets it verified by the registry. It then checks two attacks: the same proof with a return overstated by 0.01 % is rejected, and a copier who mirrored every commitment in real time cannot replay the proof.

Requirements: see [Quick start for judges](#quick-start-for-judges).

Then look at the result in the browser:

```
npm run web        # http://localhost:8080/web/
```

The page reads the registry straight from the testnet (no wallet, no backend): trader profile, verified claims with a link to their transaction, and the committed price history, with every position shown as hidden. It also recomputes the trader's `trader_id` from the address and checks it against the one stored by the contract. Add `?registry=<id>&trader=<address>` to view any trader.

<!-- deployments:start -->
## Testnet deployments

**One-command demo** (`npm run demo`, 2026-12-23):

- Registry: [`CCAUHUY4ZN7ZDRBCIQGLVMQ6PLRGDWYTWUMVSN6WCKEVZGOIXQHWBN3N`](https://stellar.expert/explorer/testnet/contract/CCAUHUY4ZN7ZDRBCIQGLVMQ6PLRGDWYTWUMVSN6WCKEVZGOIXQHWBN3N)
- Verifier (performance circuit): [`CBNTHEI6USLNB2DX5JKAU323ILFAJZCJZTMDJ4UFJPODC456Q4EQL2YJ`](https://stellar.expert/explorer/testnet/contract/CBNTHEI6USLNB2DX5JKAU323ILFAJZCJZTMDJ4UFJPODC456Q4EQL2YJ)
- Demo oracle: [`CDFAAECTSU5OQOUREKFPUIPOEFZEYQYYSUPGQKJBNBR7D5FPLI7JTDQU`](https://stellar.expert/explorer/testnet/contract/CDFAAECTSU5OQOUREKFPUIPOEFZEYQYYSUPGQKJBNBR7D5FPLI7JTDQU)
- Trader: `GD5ZRXSQJ25WN7RMCCBJ4QMG5O7UOSSWYU4JW65ZEJYRCQUVAWLMDC5H`
- 16 commitments, then **verified claim** (return >= 9.31 %, max drawdown <= 0.51 %, Sharpe per period >= 1.18, commitments 0 to 15): [`ca1fc3aa…81056256`](https://stellar.expert/explorer/testnet/tx/ca1fc3aad159de6f859b0f4706d9571d1eff475efe4cfc72716610b581056256)
- Same proof with the return overstated by 0.01 %: rejected (`Error(Contract, #9)`, InvalidProof)
- Copier `GA2DXZRIU3UHALLZF4U4ANEM2TOP52KELXOWKG2PTBK6L3SXDC3QYEET` mirrored the same 16 commitments at the same prices, then replayed the trader's proof: rejected (`Error(Contract, #9)`, InvalidProof)

**Frozen deployment for the four live bots** (`npm run bots`, 2026-12-21, never redeployed): Reflector testnet oracle ([`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63)), XLM, BTC and ETH, 10-minute periods.

- Registry: [`CAGWM2GLAATZXLOM3GI2ZNUKN6UULQQ375GKRF3JWALFD6TULUWM43QF`](https://stellar.expert/explorer/testnet/contract/CAGWM2GLAATZXLOM3GI2ZNUKN6UULQQ375GKRF3JWALFD6TULUWM43QF)
- Verifier: [`CAMOX454QTLQ4I3IAEL4UZXTBYFICY7CUIRKX5WEU4IAFG32USQ3MPTL`](https://stellar.expert/explorer/testnet/contract/CAMOX454QTLQ4I3IAEL4UZXTBYFICY7CUIRKX5WEU4IAFG32USQ3MPTL)
- Bot `momentum`: `GBG7BN42CGPD2XCJHKFSG3KPG5ZN3GX425WBZTNPGKFDSUJFTZG6JUO5`
- Bot `meanrev`: `GD7IQQWUJVZVPYQSNFWQ4WUVOOXBPNHEC6RX3RZXPRJN42BNZNNEYTAI`
- Bot `buyhold`: `GBHWHMLKCSJTDVYNPEFKYB3WTWY33QXCN7GCDGT5NEM3YY4JHQINXE2T`
- Bot `random`: `GDUFL4DRARZOBKFZELRPHQET5X4Q6LP7B6PPHTU23266CABFLD72WHLE` (seed 20261221)
- Live state: `npm run bots:status`, or the leaderboard page (`web/leaderboard.html`).

Every transaction hash (registration, each commitment, each claim) is in `deployments/`.
<!-- deployments:end -->

## Four simulated bots on Reflector testnet oracle prices

`bots/` runs four traders on a frozen testnet deployment (`deployments/bots.json`: verifier plus a registry wired to the Reflector testnet oracle, XLM, BTC and ETH, 10-minute periods). Each bot has its own friendbot account, commits once per period with constant sizes (500 XLM lots, 10 BTC lots, 30 ETH lots, gross exposure always below the $200 capital), and after every block of 16 commitments proves the strongest true claim (return floor, drawdown ceiling, Sharpe floor), or a drawdown-only claim when the return is negative.

| Bot | Strategy |
| --- | --- |
| `momentum` | long an asset after its price rose over the last period, short after it fell |
| `meanrev` | long below the mean of the last 6 prices, short above it |
| `buyhold` | always long the three assets |
| `random` | random positions from a fixed, logged seed (20261221) |

The bots are simulated traders (paper trading on Reflector testnet oracle prices, positions declared in real time) used to demonstrate the product. A badge proves a result over a window of 16 commitments.

The four simulated bots were stopped on 28 December 2026. Their on-chain history (commitments and verified claims) remains readable on the registry and on the public leaderboard.

```
npm run bots          # start the 4 bots (nohup + setsid), deploys the frozen version once if needed
npm run bots:status   # table of commitments, claims and next period, also written to bots/status.json
npm run bots:stop
```

**Leaderboard.** `npm run web`, then open http://localhost:8080/web/leaderboard.html: every trader registered in the frozen registry (read from its on-chain directory, `trader_count` / `trader_at`), listed in registration order (not ranked), with commitments, the last window claim (its window, thresholds and transaction), a badge ("Last window: positive return proven" or "Last window: loss proven (bounded)") and the next period. A **History summary** per trader is computed from all of its verified claims only: number of verified windows, how many proved a positive return or a bounded loss, the worst single-window drawdown, the coverage (commitments covered by at least one verified window, out of all commitments) and the sum of the proven minimum returns of non-overlapping windows (shown only when every counted window declares the same capital). No annualized return, no return over the whole period and no Sharpe or drawdown over the whole period are shown. Positions never appear: the registry does not have them. `node scripts/leaderboard_check.js` prints the same table in the terminal. The published copy is at [https://popsgoat.github.io/proofofalphapops/web/leaderboard.html](https://popsgoat.github.io/proofofalphapops/web/leaderboard.html). Both pages show `web/snapshot.json` at once, with a banner giving its date, then read the chain live in the background (claims read in parallel, transaction hashes fetched in a few batched calls) with a progress counter. When the live read succeeds it replaces the snapshot and the banner says when it was read; any difference from the snapshot is flagged. When the public RPC is busy, the snapshot stays on screen with a **Retry live** button. `npm run snapshot` refreshes that file with read-only calls (simulations and events, no key), and `npm run snapshot_check` checks its format (also run by CI). `.github/workflows/pages.yml` can publish both pages on GitHub Pages; it only runs by hand (Actions, then Pages, then Run workflow, after choosing GitHub Actions as the source in Settings, Pages).

Secrets (positions and salts) stay in `.trader/<bot>/`, git-ignored, with rotating backups; logs in `logs/<bot>.log` never print positions. After a restart a bot reloads its state from the registry and never commits twice in one period. The bots need a machine that stays on: on Windows with WSL, run `powercfg /change standby-timeout-ac 0` and `powercfg /change hibernate-timeout-ac 0` in an administrator PowerShell, keep the PC on mains power and keep a WSL terminal open.

## Repository layout

| Path | What it is |
| --- | --- |
| `contracts/registry` | Registry: `register`, `commit`, `verify_claim`, read functions, 3 assets with a lot size each. Poseidon via `soroban-poseidon` (circomlib-compatible). |
| `contracts/groth16-verifier` | Groth16 verifier on BN254 using Stellar's native host functions. Verification key fixed at deploy time. |
| `contracts/demo-oracle` | Demo oracle exposing the SEP-40 subset used by the registry (`lastprice`, `decimals`), plus `set_prices` to publish several prices in one transaction. Swappable for Reflector. |
| `circuits/performance.circom` | Main circuit: N = 16 periods, K = 3 assets, about 42,500 constraints, 6 public inputs (start and end accumulators, capital, return floor, drawdown, Sharpe). |
| `circuits/commitment.circom` | Day-1 toy circuit (knowledge of a committed position). |
| `artifacts/` | Compiled circuit, proving key and verification key, so the demo runs without circom. |
| `scripts/trader.js` | Trader tool: `commit <xlm,btc,eth>` creates the salt and commitment, keeps secrets in `.trader/` (git-ignored). |
| `scripts/prove.js` | Reads prices and accumulators from the registry, computes return and drawdown, generates the proof in contract format. |
| `scripts/demo.sh` | The one-command testnet demo. |
| `scripts/snapshot.js`, `scripts/snapshot_check.js` | Read-only snapshot of the frozen registry for the web pages, and its format check. |
| `scripts/live_reflector.sh` | Live session with the Reflector oracle on XLM, BTC and ETH and a momentum strategy: 16 periods of 10 minutes. |
| `bots/` | Four persistent bots (momentum, mean reversion, buy-and-hold, random) on the frozen Reflector deployment. |
| `web/` | Static profile page and leaderboard (`npm run web`), with `snapshot.json` as a fallback when the RPC is busy. |
| `fixtures/`, `deployments/` | Test vectors, proofs, and the record of every testnet deployment. |

## Tests

```
cargo test         # 25 contract tests (verifier: 7, registry: 18)
npm run day4       # circuit tests (reuses the published key unless the circuit changed)
```

What the tests cover:

- **Hash compatibility:** the registry's Poseidon accumulator and its `trader_id` / `acc_0` derivation equal the values computed by the scripts, byte for byte, on shared test vectors.
- **Registry rules:** one commitment per period, registration required, missing price (for any of the three assets) or price older than one period rejected, lot price out of range rejected, non-canonical field element rejected, trader signature required.
- **Circuit:** true claims prove (a winning record with its Sharpe ratio, a losing record with its negative return, a drawdown-only claim, an inactive portfolio without Sharpe, a single active asset); an inactive portfolio claiming any Sharpe ratio fails; a return overstated by 0.01 %, an understated drawdown, a Sharpe ratio overstated by 0.01, a loss claimed as a non-negative return, a positive Sharpe on a losing record, a BTC position edited afterwards, an invented ETH price, a wrong window start, a gross exposure above capital, under-declared absolute exposures and a drawdown above 100 % all fail.
- **Claims and replay:** a true claim is verified and stored; any overstated threshold or smaller capital is rejected; an incomplete window, a shifted window and a proof copied by another trader are rejected, including a copier who mirrored the exact same 16 commitments at the same prices (tested in Rust, in the circuit tests and on testnet by `npm run demo`).

Costs measured in tests: about 3.7 M CPU instructions per commitment (three oracle reads and a 5-input Poseidon) and about 34 M per `verify_claim`, well inside Soroban limits.

## More details on the limits

- **Oracle lag.** The registry records the oracle's latest price, which reflects the market with a short delay (Reflector publishes every 5 minutes, and a price may be up to one period old). A trader who watches another market live could exploit that delay. Limiting the price age to one period, with periods of at least twice the oracle's update interval (10 minutes with Reflector), reduces the edge but does not remove it. Recording the entry price as the first oracle update *after* the commitment would close it (roadmap).
- **Multiple accounts.** A trader could run several accounts and show the best one. Account age and the full claim history are public; a stake or an identity layer is future work.
- **Three fixed assets, whole lots.** The portfolio is XLM, BTC and ETH, positions are whole lots between -32,768 and 32,767 (lot sizes are set per asset when the registry is deployed), and the leverage limit is a gross exposure of 1× the declared capital.
- **Sharpe is per period, on 15 observations.** The circuit compares the mean of the 15 per-period PnL values of a window with their standard deviation (no risk-free rate, not annualized). With so few observations it is a rough indicator, not a precise statistic. Any Sharpe claim also requires a strictly positive total PnL (S >= 1), which rules out the 0/0 case: an inactive portfolio cannot claim a Sharpe ratio.

## Roadmap

Possible next steps, in order: overlapping windows with a recursive or aggregating proof over a long period (first), a mainnet deployment, a multi-party trusted-setup ceremony, an attestation that the declared positions were executed at a broker, and more assets. Other ideas: the entry price taken from the first oracle update after each commitment (SEP-40 `price(asset, timestamp)`) and longer windows.

## License

MIT. A French version of this README is in [README.fr.md](README.fr.md).
