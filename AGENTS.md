# AGENTS.md: how to run ProofOfAlpha

Everything runs on the Stellar **testnet**. No secret is needed: the scripts create and fund a throwaway testnet account with friendbot.

## Requirements

- Node.js 22 or newer
- Rust (stable) with `rustup target add wasm32v1-none`
- Stellar CLI 30.0.1 (`cargo install --locked stellar-cli@30.0.1`, or the release binary). On Linux it needs `libdbus-1-dev libudev-dev pkg-config`.
- circom is **not** required: `artifacts/` holds the compiled circuit and proving key.

No environment variable is required. Optional: `STELLAR_ACCOUNT` (identity alias to use, default `proofofalpha-deployer`), `COPIER_ACCOUNT` (alias of the copier account, default `proofofalpha-copier`), `EPOCH_SECS` (period length for the demo, default 20).

## The single demo command

```
npm ci
npm run demo
```

Expected end of output (about 6 minutes):

```
Declaration n. 0 verifiee : rendement >= 9.31 %, drawdown <= 0.51 %, Sharpe par periode >= 1.18
== 8. Test negatif (simulation) : la meme preuve avec un rendement exagere de 0,01 %
Resultat : Error(Contract, #9)
== 9. Attaque du copieur (simulation) : memes engagements, memes prix, preuve du trader rejouee
Resultat : Error(Contract, #9)
```

The first line is the claim verified on-chain. The two `Error(Contract, #9)` (InvalidProof) are the attacks being rejected: an overstated return, and a copier who mirrored every commitment replaying the proof. The script exits with a non-zero code if either attack is accepted. Contract IDs and transaction hashes are written to `deployments/testnet-demo.md` and `deployments/demo.json`.

## Other commands

| Command | What it does |
| --- | --- |
| `cargo test` | 25 contract tests (verifier 7, registry 18) |
| `npm run test:circuit` | circuit tests from `artifacts/`: true claims accepted, cheating attempts and the copier replay rejected |
| `npm run web` | profile page at http://localhost:8080/web/, reads the testnet directly |
| `node scripts/web_check.js` | same read as the page, in the terminal |
| `node scripts/leaderboard_check.js` | same read as the leaderboard (http://localhost:8080/web/leaderboard.html), in the terminal |
| `npm run snapshot` | read-only snapshot of the frozen registry into `web/snapshot.json`, shown by the pages when the public RPC is busy |
| `npm run snapshot_check` | checks the format of `web/snapshot.json` (run by CI) |
| `npm run day4` | rebuild the circuit and run its tests (needs circom 2.2); the trusted setup is redone only if the circuit changed |
| `npm run bots` / `npm run bots:status` / `npm run bots:stop` | 4 bots on the frozen Reflector deployment (`deployments/bots.json`, never redeploy it) |
| `bash scripts/live_reflector.sh` | live session with the Reflector oracle on XLM, BTC and ETH, 16 periods of 10 minutes (about 2 h 40) |

## Layout

Contracts in `contracts/` (registry, groth16-verifier, demo-oracle), circuit in `circuits/performance.circom`, trader tools in `scripts/` (`trader.js`, `prove.js`), web page in `web/`. See README.md for the design.
