# ProofOfAlpha

**Prove a trading track record on Stellar without revealing a single position, and without being able to rewrite history.**

A trader commits to each position in real time on Stellar. Later, a zero-knowledge proof shows that over 16 consecutive periods the strategy returned at least X %, kept its maximum drawdown under Y % and reached a Sharpe ratio of at least S, never exposing more than its declared capital. Losing records can be proven honestly too, but never dressed up as profitable. Anyone can verify the claim on-chain. Nobody sees the trades.

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). Everything runs on the Stellar testnet (Protocol 30).

## The problem

Signal sellers, traders raising capital and prop-firm candidates prove their performance with screenshots or CSV exports. Those are easy to fake. Showing the real trades gives the strategy away, so good traders don't. Existing ZK track-record projects prove statistics on a trade log **uploaded after the fact**, so the trader can still fabricate or cherry-pick the log.

ProofOfAlpha closes that gap: positions are committed while they are live, prices are read by the contract itself, and the proof is checked against what is stored on-chain.

**Who it is for:** signal channels and copy-trading communities (subscribers check a claim before paying), allocators and prop firms screening traders, and traders who want a verifiable track record without leaking their edge.

## How it works

1. **Commit in real time.** Each period, the trader sends `c_t = Poseidon(position_t, salt_t)` to the registry contract. One commitment per period, no going back.
2. **Prices anchored by the contract.** At commit time the registry reads the price from a SEP-40 oracle ([Reflector](https://reflector.network) on testnet, or a demo oracle), refuses it if it is older than one period, and updates an on-chain accumulator `acc_t = Poseidon(acc_{t-1}, c_t, price_t)`.
3. **Bound to the trader.** Each chain starts from `acc_0 = Poseidon(trader_id)`, where `trader_id` is the SHA-256 of the trader's address (XDR) with its top byte cleared. A copier who mirrors the exact same commitments at the same prices gets a different chain, so they cannot replay someone else's proof.
4. **Prove, don't show.** A Circom circuit takes the secret positions and salts, recomputes the hash chain up to the stored accumulator, then the PnL, equity, running peak, drawdown and Sharpe ratio, and enforces `return >= rmin` (negative allowed), `drawdown <= ddmax`, `Sharpe >= s` and `|position × price| <= capital`.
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
npm install
npm run demo
```

In about 6 minutes on the testnet, the script deploys the demo oracle, the verifier and the registry, registers a trader who commits a secret position every 20-second period for 16 periods, generates the ZK proof of the resulting performance (return, drawdown, Sharpe) and gets it verified by the registry. It then checks two attacks: the same proof with a return overstated by 0.01 % is rejected, and a copier who mirrored every commitment in real time cannot replay the proof.

Requirements: Node 22, Rust with the `wasm32v1-none` target, Stellar CLI 30.0.1 (see [SETUP.md](SETUP.md)). **circom is not needed**: the compiled circuit and proving key are in `artifacts/`.

Then look at the result in the browser:

```
npm run web        # http://localhost:8080/web/
```

The page reads the registry straight from the testnet (no wallet, no backend): trader profile, verified claims with a link to their transaction, and the committed price history, with every position shown as hidden. It also recomputes the trader's `trader_id` from the address and checks it against the one stored by the contract. Add `?registry=<id>&trader=<address>` to view any trader.

<!-- deployments:start -->
## Testnet deployments

**One-command demo** (`npm run demo`, 2026-12-21):

- Registry: [`CATI2CVVGCRKPVPTHEYN7YG6CAIKBTOZW2ZSOIMWO2JGOHATWYRGVXH5`](https://stellar.expert/explorer/testnet/contract/CATI2CVVGCRKPVPTHEYN7YG6CAIKBTOZW2ZSOIMWO2JGOHATWYRGVXH5)
- Verifier (performance circuit): [`CADMC2ZCFYIQ6NTA2VCHZEGB3RY3FOEQGPJ3YAHFQTQJEUJO27XOAAP5`](https://stellar.expert/explorer/testnet/contract/CADMC2ZCFYIQ6NTA2VCHZEGB3RY3FOEQGPJ3YAHFQTQJEUJO27XOAAP5)
- Demo oracle: [`CBFBWXKGEIEYL5QWB7TTEGKE7DOURUQHKVM2HIBR3PZZQWJERJOB4K5C`](https://stellar.expert/explorer/testnet/contract/CBFBWXKGEIEYL5QWB7TTEGKE7DOURUQHKVM2HIBR3PZZQWJERJOB4K5C)
- Trader: `GD5ZRXSQJ25WN7RMCCBJ4QMG5O7UOSSWYU4JW65ZEJYRCQUVAWLMDC5H`
- 16 commitments, then **verified claim** (return >= 12.38 %, max drawdown <= 1.38 %, Sharpe per period >= 0.79, commitments 0 to 15): [`635a3e67…62d707a7`](https://stellar.expert/explorer/testnet/tx/635a3e67a373092d4610740ac1a3408796f045379a32a8d7b3aa888862d707a7)
- Same proof with the return overstated by 0.01 %: rejected (`Error(Contract, #9)`, InvalidProof)
- Copier `GA2DXZRIU3UHALLZF4U4ANEM2TOP52KELXOWKG2PTBK6L3SXDC3QYEET` mirrored the same 16 commitments at the same prices, then replayed the trader's proof: rejected (`Error(Contract, #9)`, InvalidProof)

**Live session with the Reflector oracle** (`scripts/live_reflector.sh`, 2026-12-20): 16 periods of 5 minutes on real XLM/USD prices from Reflector's CEX & DEX feed ([`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63)), momentum strategy.

- Registry: [`CB6UADQRFNBK27XCJ6R67XXMZ6T4ALH2GWIKETHCLK2E3TEILVJ5IXD6`](https://stellar.expert/explorer/testnet/contract/CB6UADQRFNBK27XCJ6R67XXMZ6T4ALH2GWIKETHCLK2E3TEILVJ5IXD6)
- Trader: `GBYIUATSFCBIW3V5CGCEIJ2NWXHNPWCWJHLTR2E23MRHMVRWUENVESXO`
- 16 commitments on real prices, registration [`b0c2175b…69d2990f`](https://stellar.expert/explorer/testnet/tx/b0c2175b8c11b91b862e6468b41d3578f0093a6e7f3567ed1382a66f69d2990f), last commitment [`91098667…b25a53c3`](https://stellar.expert/explorer/testnet/tx/910986676b75922affbc225fb1be68f3c31454c2002238f334b4e85db25a53c3)
- The strategy lost money on this window (return -0.14 %, max drawdown 0.19 %), so the circuit refused to prove even "return >= 0 %". That is the point: a losing trader cannot get a profitable claim certified.

Every transaction hash (registration, each commitment, each claim) is in `deployments/`.
<!-- deployments:end -->

## Repository layout

| Path | What it is |
| --- | --- |
| `contracts/registry` | Registry: `register`, `commit`, `verify_claim`, read functions. Poseidon via `soroban-poseidon` (circomlib-compatible). |
| `contracts/groth16-verifier` | Groth16 verifier on BN254 using Stellar's native host functions. Verification key fixed at deploy time. |
| `contracts/demo-oracle` | Demo oracle exposing the SEP-40 subset used by the registry (`lastprice`, `decimals`). Swappable for Reflector. |
| `circuits/performance.circom` | Main circuit: N = 16 periods, about 26,400 constraints, 6 public inputs (start and end accumulators, capital, return floor, drawdown, Sharpe). |
| `circuits/commitment.circom` | Day-1 toy circuit (knowledge of a committed position). |
| `artifacts/` | Compiled circuit, proving key and verification key, so the demo runs without circom. |
| `scripts/trader.js` | Trader tool: `commit <position>` creates the salt and commitment, keeps secrets in `.trader/` (git-ignored). |
| `scripts/prove.js` | Reads prices and accumulators from the registry, computes return and drawdown, generates the proof in contract format. |
| `scripts/demo.sh` | The one-command testnet demo. |
| `scripts/live_reflector.sh` | Live session with the Reflector oracle and a momentum strategy: 16 periods of 10 minutes. |
| `web/` | Static profile page (`npm run web`). |
| `fixtures/`, `deployments/` | Test vectors, proofs, and the record of every testnet deployment. |

## Tests

```
cargo test         # 21 contract tests (verifier: 7, registry: 14)
npm run day4       # circuit tests (reuses the published key unless the circuit changed)
```

What the tests cover:

- **Hash compatibility:** the registry's Poseidon accumulator and its `trader_id` / `acc_0` derivation equal the values computed by the scripts, byte for byte, on shared test vectors.
- **Registry rules:** one commitment per period, registration required, missing price or price older than one period rejected, non-canonical field element rejected, trader signature required.
- **Circuit:** true claims prove (a winning record with its Sharpe ratio, a losing record with its negative return, a drawdown-only claim); a return overstated by 0.01 %, an understated drawdown, a Sharpe ratio overstated by 0.01, a loss claimed as a non-negative return, a positive Sharpe on a losing record, a position edited afterwards, an invented price, a wrong window start, exposure above capital and a drawdown above 100 % all fail.
- **Claims and replay:** a true claim is verified and stored; any overstated threshold or smaller capital is rejected; an incomplete window, a shifted window and a proof copied by another trader are rejected, including a copier who mirrored the exact same 16 commitments at the same prices (tested in Rust, in the circuit tests and on testnet by `npm run demo`).

Costs measured in tests: about 2.2 M CPU instructions per commitment and about 34 M per `verify_claim`, well inside Soroban limits.

## What is mocked or limited (honest list)

- **Declared positions, not broker fills.** The proof covers positions committed in real time, not trades executed at a broker. That is exactly the signal-seller use case, and it is already impossible to fake after the fact.
- **Demo oracle in the one-command demo.** Its admin sets the prices so judges can replay the demo in minutes. The live session uses the real Reflector testnet oracle.
- **Oracle lag.** The registry records the oracle's latest price, which reflects the market with a short delay (Reflector publishes every 5 minutes, and a price may be up to one period old). A trader who watches another market live could exploit that delay. Limiting the price age to one period, with periods of at least twice the oracle's update interval (10 minutes with Reflector), reduces the edge but does not remove it. Recording the entry price as the first oracle update *after* the commitment would close it (roadmap).
- **Local trusted setup.** The Groth16 setup was done by one person. Fine for a demo, not for production (a multi-party ceremony would be needed).
- **Window selection.** A trader could prove only their best 16-period window. The registry keeps every commitment and every claim with its window, so cherry-picking is visible.
- **Multiple accounts.** A trader could run several accounts and show the best one. Account age and the full claim history are public; a stake or an identity layer is future work.
- **Sharpe is per period, on PnL.** The circuit compares the mean of the per-period PnL with its standard deviation (no risk-free rate, no annualization), which is the usual approximation for short windows.

## Roadmap

Entry price taken from the first oracle update after each commitment (SEP-40 `price(asset, timestamp)`), several assets per proof, N = 32 periods, chained claims covering a trader's whole history, recursive aggregation of windows, and a hosted version of the profile page.

## License

MIT. A French version of this README is in [README.fr.md](README.fr.md).
