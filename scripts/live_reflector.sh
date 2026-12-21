#!/usr/bin/env bash
# ProofOfAlpha - session en conditions reelles sur le testnet, avec l'oracle Reflector.
# Un registre est deploye avec Reflector (sources CEX/DEX, 14 decimales, mise a jour toutes les
# 5 minutes) comme oracle, sur un portefeuille de 3 actifs : XLM (lot de 1 XLM), BTC (lot de
# 0,0001 BTC) et ETH (lot de 0,001 ETH). Un trader suit une strategie simple sur chaque actif
# (momentum : acheteur si le dernier prix a monte, vendeur s'il a baisse) pendant 16 periodes
# de 10 minutes, puis prouve sa performance reelle, gain ou perte. Duree : environ 2 h 40.
# Testnet uniquement.
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
KEY="${STELLAR_ACCOUNT:-proofofalpha-live}"
REFLECTOR="${REFLECTOR:-CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63}"  # Reflector testnet, CEX & DEX
export EPOCH_SECS="${EPOCH_SECS:-600}"   # >= 2 x la frequence de Reflector (300 s) : le prix doit dater de moins d'une periode
SIZES=(500 10 30)             # lots par position : 500 XLM, 0,001 BTC, 0,03 ETH
SYMBOLS=(XLM BTC ETH)
CAPITAL=2000000000            # 200 USD, en prix par lot a 7 decimales
# shift : prix d'un lot = prix Reflector (14 decimales) / 10^shift, ramene a 7 decimales
ASSETS_JSON='[{"asset":{"Other":"XLM"},"shift":7},{"asset":{"Other":"BTC"},"shift":11},{"asset":{"Other":"ETH"},"shift":10}]'
SECRET=".trader/live.json"
export OUT=deployments/live-reflector.json
LOG=deployments/live_reflector.log
mkdir -p deployments .trader build
rm -f "$SECRET"; : > "$LOG"
TMP=$(mktemp)
log() { echo "[$(date -u +%H:%M:%S)] $*" | tee -a "$LOG"; }
txhash() { grep -oE 'Signing transaction: [0-9a-f]{64}' "$1" | tail -n 1 | awk '{print $3}'; }
inv() { stellar contract invoke --id "$1" --source-account "$KEY" --network "$NETWORK" "${@:2}"; }

stellar contract build > /dev/null 2>&1
if stellar keys address "$KEY" >/dev/null 2>&1; then
  stellar keys fund "$KEY" --network "$NETWORK" > /dev/null 2>&1 || true
else
  stellar keys generate "$KEY" --network "$NETWORK" --fund > /dev/null
fi
ADDR=$(stellar keys address "$KEY")
log "Trader : $ADDR"

VERIFIER=$(stellar contract deploy --wasm target/wasm32v1-none/release/groth16_verifier.wasm \
  --source-account "$KEY" --network "$NETWORK" -- --vk "$(cat fixtures/perf/vk.json)" 2>>"$LOG" | tail -n 1)
REGISTRY=$(stellar contract deploy --wasm target/wasm32v1-none/release/registry.wasm \
  --source-account "$KEY" --network "$NETWORK" -- --oracle "$REFLECTOR" --assets "$ASSETS_JSON" \
  --epoch_secs "$EPOCH_SECS" --verifier "$VERIFIER" 2>>"$LOG" | tail -n 1)
log "Verificateur : $VERIFIER"
log "Registre branche sur Reflector : $REGISTRY"
inv "$REGISTRY" --send=yes -- register --trader "$ADDR" > "$TMP" 2>&1 || { cat "$TMP"; exit 1; }
REG_TX=$(txhash "$TMP")

PREV=("" "" "")
COMMITS=()
for i in $(seq 0 15); do
  T0=$(date +%s)
  POS=()
  for k in 0 1 2; do
    PRICE=$(inv "$REFLECTOR" --send=no -- lastprice --asset "{\"Other\":\"${SYMBOLS[$k]}\"}" 2>/dev/null | tail -n 1 | node -pe 'JSON.parse(require("fs").readFileSync(0)).price')
    # Strategie momentum, decidee avec les seuls prix deja connus
    if [ -z "${PREV[$k]}" ]; then POS+=("${SIZES[$k]}")
    elif node -e "process.exit(BigInt('$PRICE') >= BigInt('${PREV[$k]}') ? 0 : 1)"; then POS+=("${SIZES[$k]}")
    else POS+=("$((-SIZES[k]))"); fi
    PREV[$k]=$PRICE
  done
  C=$(node scripts/trader.js commit "$(IFS=,; echo "${POS[*]}")" "$SECRET")
  for try in 1 2 3 4 5 6; do
    if inv "$REGISTRY" --send=yes -- commit --trader "$ADDR" --commitment "$C" > "$TMP" 2>&1; then break; fi
    if grep -q 'Contract, #3' "$TMP"; then sleep 10; continue; fi
    if grep -q 'Contract, #6' "$TMP"; then log "prix Reflector trop ancien, nouvel essai"; sleep 30; continue; fi
    cat "$TMP" >> "$LOG"; log "ERREUR a la periode $i"; exit 1
  done
  TX=$(txhash "$TMP"); COMMITS+=("$TX")
  log "periode $i : engagement des 3 positions secretes envoye ($TX)"
  if [ "$i" -lt 15 ]; then WAIT=$(( EPOCH_SECS + 5 - ($(date +%s) - T0) )); [ "$WAIT" -gt 0 ] && sleep "$WAIT"; fi
done

CLAIM_TX=""; RESULT="no_claim"
if node scripts/prove.js --registry "$REGISTRY" --trader "$ADDR" --source "$KEY" --secret "$SECRET" \
     --capital "$CAPITAL" --network "$NETWORK" --out build/live_claim >> "$LOG" 2>&1; then
  RMIN=$(node -p 'require("./build/live_claim/claim.json").rmin_bps')
  DDMAX=$(node -p 'require("./build/live_claim/claim.json").ddmax_bps')
  SHARPE=$(node -p 'require("./build/live_claim/claim.json").sharpe_x100')
  inv "$REGISTRY" --send=yes -- verify_claim --trader "$ADDR" --from 0 --capital "$CAPITAL" \
    --rmin_bps "$RMIN" --ddmax_bps "$DDMAX" --sharpe_x100 "$SHARPE" --proof "$(cat build/live_claim/proof.json)" > "$TMP" 2>&1 || { cat "$TMP" >> "$LOG"; exit 1; }
  CLAIM_TX=$(txhash "$TMP"); RESULT="claim_verified"
  log "Declaration verifiee : rendement >= $RMIN pb, drawdown <= $DDMAX pb, Sharpe x100 >= $SHARPE ($CLAIM_TX)"
else
  log "ERREUR : la preuve n'a pas pu etre generee"; exit 1
fi

node -e '
const [reg,ver,refl,tr,rt,ct,res]=process.argv.slice(1,8); const commits=process.argv.slice(8);
let claim=null; try{claim=require("./build/live_claim/claim.json")}catch(e){}
const assets=["XLM (lot 1 XLM)","BTC (lot 0.0001 BTC)","ETH (lot 0.001 ETH)"];
require("fs").writeFileSync(process.env.OUT, JSON.stringify({network:"testnet",oracle:"Reflector (CEX & DEX)",oracle_id:refl,assets,registry:reg,verifier:ver,trader:tr,
 epoch_secs:Number(process.env.EPOCH_SECS||600),register_tx:rt,commit_txs:commits,result:res,claim_tx:ct||null,claim,date:new Date().toISOString()},null,2)+"\n")' \
 "$REGISTRY" "$VERIFIER" "$REFLECTOR" "$ADDR" "$REG_TX" "$CLAIM_TX" "$RESULT" "${COMMITS[@]}"
log "Termine, resume dans $OUT"
rm -f "$TMP"
