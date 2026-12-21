# ProofOfAlpha

**Prove a trading track record on Stellar without revealing a single position, and without being able to rewrite history.**

A trader commits to each position in real time on Stellar. Later, a zero-knowledge proof shows that over 16 consecutive periods the strategy returned at least X % with a maximum drawdown of at most Y %, never exposing more than its declared capital. Anyone can verify the claim on-chain. Nobody sees the trades.

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). Everything runs on the Stellar testnet (Protocol 30).

## The problem

Signal sellers, traders raising capital and prop-firm candidates prove their performance with screenshots or CSV exports. Those are easy to fake. Showing the real trades gives the strategy away, so good traders don't. Existing ZK track-record projects prove statistics on a trade log **uploaded after the fact**, so the trader can still fabricate or cherry-pick the log.

ProofOfAlpha closes that gap: positions are committed while they are live, prices are read by the contract itself, and the proof is checked against what is stored on-chain.

**Who it is for:** signal channels and copy-trading communities (subscribers check a claim before paying), allocators and prop firms screening traders, and traders who want a verifiable track record without leaking their edge.

## How it works

1. **Commit in real time.** Each period, the trader sends `c_t = Poseidon(position_t, salt_t)` to the registry contract. One commitment per period, no going back.
2. **Prices anchored by the contract.** At commit time the registry reads the price from a SEP-40 oracle ([Reflector](https://reflector.network) on testnet, or a demo oracle) and updates an on-chain accumulator `acc_t = Poseidon(acc_{t-1}, c_t, price_t)`.
3. **Prove, don't show.** A Circom circuit takes the secret positions and salts, recomputes the hash chain up to the stored accumulator, then the PnL, equity, running peak and drawdown at every period, and enforces `return >= rmin`, `drawdown <= ddmax` and `|position × price| <= capital`.
4. **Verify on-chain.** `verify_claim` reads the stored accumulators at both ends of the window, has the Groth16 proof checked with Stellar's native BN254 host functions, records the claim and emits a `claim_verified` event.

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

In about 4 minutes on the testnet, the script deploys the demo oracle, the verifier and the registry, registers a trader who commits a secret position every 10-second period for 16 periods, generates the ZK proof of the resulting performance and gets it verified by the registry. It then checks that the same proof with a return overstated by 0.01 % is rejected.

Requirements: Node 22, Rust with the `wasm32v1-none` target, Stellar CLI 30.0.1 (see [SETUP.md](SETUP.md)). **circom is not needed**: the compiled circuit and proving key are in `artifacts/`.

Then look at the result in the browser:

```
npm run web        # http://localhost:8080/web/
```

The page reads the registry straight from the testnet (no wallet, no backend): trader profile, verified claims with a link to their transaction, and the committed price history, with every position shown as hidden. Add `?registry=<id>&trader=<address>` to view any trader.

<!-- deployments:start -->
## Testnet deployments

**One-command demo** (`npm run demo`, 2026-12-21):

- Registry: [`CCPCA7HEMPHB6UG5OVLFF7Y623TNXBVKX7JA72SC32UHEN622JUOJC4P`](https://stellar.expert/explorer/testnet/contract/CCPCA7HEMPHB6UG5OVLFF7Y623TNXBVKX7JA72SC32UHEN622JUOJC4P)
- Verifier (performance circuit): [`CDU7IBM3PQ2T3BOVKLACQM27DYXCQMSYVBW5ECSYWOQ4FIVLOMPUXODZ`](https://stellar.expert/explorer/testnet/contract/CDU7IBM3PQ2T3BOVKLACQM27DYXCQMSYVBW5ECSYWOQ4FIVLOMPUXODZ)
- Demo oracle: [`CBVW7ERPCGGEI5HZZBGJ525R3MRGSNNXRT3PFNX34CEBQVMJWYZW6HQ7`](https://stellar.expert/explorer/testnet/contract/CBVW7ERPCGGEI5HZZBGJ525R3MRGSNNXRT3PFNX34CEBQVMJWYZW6HQ7)
- Trader: `GD5ZRXSQJ25WN7RMCCBJ4QMG5O7UOSSWYU4JW65ZEJYRCQUVAWLMDC5H`
- 16 commitments, then **verified claim** (return >= 12.38 %, max drawdown <= 1.38 %, Sharpe per period >= 0.79, commitments 0 to 15): [`b1db63e7…d2f7755a`](https://stellar.expert/explorer/testnet/tx/b1db63e77f34435ab2e2625f58de9528276411c701ae79d24fba9befd2f7755a)
- Same proof with the return overstated by 0.01 %: rejected (`Error(Contract, #9)`, InvalidProof)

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
| `circuits/performance.circom` | Main circuit: N = 16 periods, about 26,000 constraints, 5 public inputs. |
| `circuits/commitment.circom` | Day-1 toy circuit (knowledge of a committed position). |
| `artifacts/` | Compiled circuit, proving key and verification key, so the demo runs without circom. |
| `scripts/trader.js` | Trader tool: `commit <position>` creates the salt and commitment, keeps secrets in `.trader/` (git-ignored). |
| `scripts/prove.js` | Reads prices and accumulators from the registry, computes return and drawdown, generates the proof in contract format. |
| `scripts/demo.sh` | The one-command testnet demo. |
| `scripts/live_reflector.sh` | 80-minute live session with the Reflector oracle and a momentum strategy. |
| `web/` | Static profile page (`npm run web`). |
| `fixtures/`, `deployments/` | Test vectors, proofs, and the record of every testnet deployment. |

## Tests

```
cargo test         # 19 contract tests (verifier: 7, registry: 12)
npm run day4       # circuit: trusted setup, 1 valid claim proved, 7 cheating attempts rejected
```

What the tests cover:

- **Hash compatibility:** the registry's Poseidon accumulator equals the circomlib value on a shared test vector.
- **Registry rules:** one commitment per period, registration required, stale or missing price rejected, non-canonical field element rejected, trader signature required.
- **Circuit:** a true claim proves; a return overstated by 0.01 %, an understated drawdown, a position edited afterwards, an invented price, a wrong window start, exposure above capital and a drawdown above 100 % all fail.
- **Claims:** a true claim is verified and stored; an overstated return, understated drawdown or smaller capital is rejected; an incomplete window, a shifted window and another trader replaying the proof are rejected.

Costs measured in tests: about 2.2 M CPU instructions per commitment and about 32 M per `verify_claim`, well inside Soroban limits.

## What is mocked or limited (honest list)

- **Declared positions, not broker fills.** The proof covers positions committed in real time, not trades executed at a broker. That is exactly the signal-seller use case, and it is already impossible to fake after the fact.
- **Demo oracle in the one-command demo.** Its admin sets the prices so judges can replay the demo in minutes. The live session uses the real Reflector testnet oracle.
- **Local trusted setup.** The Groth16 setup was done by one person. Fine for a demo, not for production (a multi-party ceremony would be needed).
- **Window selection.** A trader could prove only their best 16-period window. The registry keeps every commitment and every claim with its window, so cherry-picking is visible.
- **Multiple accounts.** A trader could run several accounts and show the best one. Account age and the full claim history are public; a stake or an identity layer is future work.
- **Return claims are non-negative.** The circuit proves `return >= rmin` with `rmin >= 0`.

## Roadmap

Sharpe ratio claims (mean² >= s² × variance, no division in-circuit), several assets per proof, N = 32 periods, recursive aggregation of windows, and a hosted version of the profile page.

## License

MIT. A French version of this README is in [README.fr.md](README.fr.md).
