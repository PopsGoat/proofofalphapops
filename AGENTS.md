# AGENTS.md: how to run ProofOfAlpha

Everything runs on the Stellar **testnet**. No secret is needed: the scripts create and fund a throwaway testnet account with friendbot.

## Requirements

- Node.js 22 or newer
- Rust (stable) with `rustup target add wasm32v1-none`
- Stellar CLI 30.0.1 (`cargo install --locked stellar-cli@30.0.1`, or the release binary). On Linux it needs `libdbus-1-dev libudev-dev pkg-config`.
- circom is **not** required: `artifacts/` holds the compiled circuit and proving key.

No environment variable is required. Optional: `STELLAR_ACCOUNT` (identity alias to use, default `proofofalpha-deployer`), `EPOCH_SECS` (period length for the demo, default 10).

## The single demo command

```
npm install
npm run demo
```

Expected end of output (about 4 minutes):

```
Declaration n. 0 verifiee : rendement >= 12.38 %, drawdown <= 1.38 %
...
Resultat : Error(Contract, #9)
```

The first line is the claim verified on-chain; the last one is the same proof with an overstated return being rejected. Contract IDs and transaction hashes are written to `deployments/testnet-demo.md` and `deployments/demo.json`.

## Other commands

| Command | What it does |
| --- | --- |
| `cargo test` | 19 contract tests (verifier 7, registry 12) |
| `npm run test:circuit` | circuit tests from `artifacts/`: 1 valid proof, 7 rejected cheating attempts |
| `npm run web` | profile page at http://localhost:8080/web/, reads the testnet directly |
| `node scripts/web_check.js` | same read as the page, in the terminal |
| `npm run day4` | rebuild the circuit and redo the trusted setup (needs circom 2.2) |
| `bash scripts/live_reflector.sh` | 80-minute live session with the Reflector oracle |

## Layout

Contracts in `contracts/` (registry, groth16-verifier, demo-oracle), circuit in `circuits/performance.circom`, trader tools in `scripts/` (`trader.js`, `prove.js`), web page in `web/`. See README.md for the design.
