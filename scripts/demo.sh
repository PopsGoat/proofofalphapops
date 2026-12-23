#!/usr/bin/env bash
# ProofOfAlpha - demo complete en une commande, sur le testnet Stellar (jour 6).
#
#   1. deploie l'oracle de demo, le verificateur (cle du circuit de performance) et le registre ;
#   2. inscrit un trader, qui engage ses positions secretes sur 3 actifs (XLM, BTC, ETH) a chaque
#      periode pendant 16 periodes, pendant que l'oracle publie les prix ;
#   3. le trader calcule sa performance, genere une preuve ZK et la fait verifier par le registre ;
#   4. une declaration exageree de 0,01 % est refusee (simulation) ;
#   5. un copieur qui a recopie en temps reel les memes engagements ne peut pas rejouer la preuve.
#
# Prerequis : Node 22, Rust + cible wasm32v1-none, Stellar CLI 30.0.1 (circom n'est pas
# necessaire : le circuit compile et la cle de preuve sont dans artifacts/).
# Testnet uniquement. Duree : environ 6 minutes (16 periodes de 20 s plus les transactions).
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
KEY="${STELLAR_ACCOUNT:-proofofalpha-deployer}"
EPOCH_SECS="${EPOCH_SECS:-20}"
COPIER="${COPIER_ACCOUNT:-proofofalpha-copier}"
CAPITAL=2000000000          # 200 USD a 7 decimales
SECRET=".trader/demo.json"  # positions et sels du trader : restent sur la machine
LOG=deployments/demo_testnet.log
mkdir -p deployments .trader build
rm -f "$SECRET"; : > "$LOG"
TMP=$(mktemp)

txhash() { grep -oE 'Signing transaction: [0-9a-f]{64}' "$1" | tail -n 1 | awk '{print $3}'; }
# Erreurs passageres du RPC (file d'attente pleine, timeout, reseau) : on reessaie, pas les erreurs du contrat.
transient() { ! grep -q 'Error(Contract' "$1" && grep -qiE 'queue full|retry later|timed out|timeout|connection|network|503|502|429' "$1"; }
attempt() { local out="$1"; shift; local n; for n in 1 2 3 4 5; do
  if "$@" > "$out" 2>&1; then return 0; fi
  transient "$out" || return 1
  echo "  (erreur passagere du RPC, nouvel essai $n)" >&2; sleep $((5 * n)); done; return 1; }
run() { local out="$1"; shift; attempt "$out" "$@" || { cat "$out"; exit 1; }; cat "$out" >> "$LOG"; tail -n 1 "$out" | tr -d '"'; }
try_run() { local out="$1"; shift; if attempt "$out" "$@"; then cat "$out" >> "$LOG"; return 0; else return 1; fi; }
inv() { stellar contract invoke --id "$1" --source-account "$KEY" --network "$NETWORK" "${@:2}"; }

[ -d node_modules ] || npm install --silent

echo "== 1. Compilation des contrats"
stellar contract build > /dev/null 2>&1 || stellar contract build

echo "== 2. Compte de test ($KEY) finance par friendbot"
if stellar keys address "$KEY" >/dev/null 2>&1; then
  stellar keys fund "$KEY" --network "$NETWORK" > /dev/null 2>&1 || true
else
  stellar keys generate "$KEY" --network "$NETWORK" --fund > /dev/null
fi
ADDR=$(stellar keys address "$KEY")
echo "Trader : $ADDR"
if stellar keys address "$COPIER" >/dev/null 2>&1; then
  stellar keys fund "$COPIER" --network "$NETWORK" > /dev/null 2>&1 || true
else
  stellar keys generate "$COPIER" --network "$NETWORK" --fund > /dev/null
fi
COPY_ADDR=$(stellar keys address "$COPIER")
echo "Copieur : $COPY_ADDR"

# Portefeuille de 3 actifs. L'oracle de demo publie directement le prix d'un lot a 7 decimales
# (1 XLM, 0,0001 BTC, 0,001 ETH), donc shift = 0 pour chaque actif.
ASSETS_JSON='[{"asset":{"Other":"XLM"},"shift":0},{"asset":{"Other":"BTC"},"shift":0},{"asset":{"Other":"ETH"},"shift":0}]'
prices_json() { # "x,b,e" -> argument JSON de set_prices
  local IFS=,; read -r x b e <<< "$1"
  printf '[[{"Other":"XLM"},"%s"],[{"Other":"BTC"},"%s"],[{"Other":"ETH"},"%s"]]' "$x" "$b" "$e"
}

echo "== 3. Deploiement des contrats"
ORACLE=$(run "$TMP" stellar contract deploy --wasm target/wasm32v1-none/release/demo_oracle.wasm \
  --source-account "$KEY" --network "$NETWORK" -- --admin "$ADDR" --decimals 7)
echo "Oracle de demo : $ORACLE"
VERIFIER=$(run "$TMP" stellar contract deploy --wasm target/wasm32v1-none/release/groth16_verifier.wasm \
  --source-account "$KEY" --network "$NETWORK" -- --vk "$(cat fixtures/perf/vk.json)")
echo "Verificateur : $VERIFIER"
REGISTRY=$(run "$TMP" stellar contract deploy --wasm target/wasm32v1-none/release/registry.wasm \
  --source-account "$KEY" --network "$NETWORK" -- \
  --oracle "$ORACLE" --assets "$ASSETS_JSON" --epoch_secs "$EPOCH_SECS" --verifier "$VERIFIER")
echo "Registre : $REGISTRY"

echo "== 4. Inscription du trader et du copieur"
run "$TMP" inv "$REGISTRY" --send=yes -- register --trader "$ADDR" > /dev/null
REG_TX=$(txhash "$TMP")
run "$TMP" stellar contract invoke --id "$REGISTRY" --source-account "$COPIER" --network "$NETWORK" --send=yes -- register --trader "$COPY_ADDR" > /dev/null

# commit_as <cle> <adresse> <engagement> <prix x,b,e> : reessaie si la periode n'a pas change (#3)
# ou si le prix est devenu trop ancien (#6, l'oracle le republie alors), a la simulation comme a l'envoi.
commit_as() {
  local key="$1" addr="$2" c="$3" price="$4"
  for try in 1 2 3 4 5; do
    if try_run "$TMP" stellar contract invoke --id "$REGISTRY" --source-account "$key" --network "$NETWORK" \
         --send=yes -- commit --trader "$addr" --commitment "$c"; then return 0; fi
    # L'erreur peut venir de la simulation ("Contract, #6") ou de l'envoi, quand le testnet est lent
    # et que le prix vieillit entre la simulation et l'inclusion dans un ledger ("contract":6}).
    if grep -qE 'Contract, #3|"contract":3}' "$TMP"; then sleep 3
    elif grep -qE 'Contract, #6|"contract":6}' "$TMP"; then
      run "$TMP" inv "$ORACLE" --send=yes -- set_prices --prices "$(prices_json "$price")" > /dev/null
    else cat "$TMP"; return 1; fi
  done
  cat "$TMP"; return 1
}

echo "== 5. 16 periodes : l'oracle publie le prix, le trader engage sa position secrete,"
echo "      le copieur recopie aussitot le meme engagement"
PRICES=($(node -p 'require("./scripts/lib/demo_history").PRICES.join(" ")'))
POSITIONS=($(node -p 'require("./scripts/lib/demo_history").POSITIONS.join(" ")'))
COMMIT_TXS=()
for i in $(seq 0 15); do
  T0=$(date +%s)
  run "$TMP" inv "$ORACLE" --send=yes -- set_prices --prices "$(prices_json "${PRICES[$i]}")" > /dev/null
  C=$(node scripts/trader.js commit "${POSITIONS[$i]}" "$SECRET")
  commit_as "$KEY" "$ADDR" "$C" "${PRICES[$i]}" || exit 1
  COMMIT_TXS+=("$(txhash "$TMP")")
  commit_as "$COPIER" "$COPY_ADDR" "$C" "${PRICES[$i]}" || exit 1
  printf "  periode %2d : prix XLM,BTC,ETH %s, engagement %s...\n" "$i" "${PRICES[$i]}" "${C:0:16}"
  if [ "$i" -lt 15 ]; then
    WAIT=$(( EPOCH_SECS + 1 - ($(date +%s) - T0) )); [ "$WAIT" -gt 0 ] && sleep "$WAIT"
  fi
done

echo "== 6. Le trader genere sa preuve (hors chaine, positions jamais revelees)"
node scripts/prove.js --registry "$REGISTRY" --trader "$ADDR" --source "$KEY" --secret "$SECRET" \
  --capital "$CAPITAL" --network "$NETWORK" --out build/claim
RMIN=$(node -p 'require("./build/claim/claim.json").rmin_bps')
DDMAX=$(node -p 'require("./build/claim/claim.json").ddmax_bps')
SHARPE=$(node -p 'require("./build/claim/claim.json").sharpe_x100')

echo "== 7. Verification de la declaration par le registre (transaction envoyee)"
IDX=$(run "$TMP" inv "$REGISTRY" --send=yes -- verify_claim --trader "$ADDR" --from 0 \
  --capital "$CAPITAL" --rmin_bps "$RMIN" --ddmax_bps "$DDMAX" --sharpe_x100 "$SHARPE" --proof "$(cat build/claim/proof.json)")
CLAIM_TX=$(txhash "$TMP")
echo "Declaration n. $IDX verifiee : rendement >= $(node -p "$RMIN/100") %, drawdown <= $(node -p "$DDMAX/100") %, Sharpe par periode >= $(node -p "$SHARPE/100")"
echo "Transaction : $CLAIM_TX"

echo "== 8. Test negatif (simulation) : la meme preuve avec un rendement exagere de 0,01 %"
NEG=$(inv "$REGISTRY" --send=no -- verify_claim --trader "$ADDR" --from 0 --capital "$CAPITAL" \
  --rmin_bps "$((RMIN + 1))" --ddmax_bps "$DDMAX" --sharpe_x100 "$SHARPE" --proof "$(cat build/claim/proof.json)" 2>&1 \
  | grep -oE 'Error\(Contract, #[0-9]+\)' | head -n 1 || true)
echo "Resultat : ${NEG:-accepte (inattendu)}"

echo "== 9. Attaque du copieur (simulation) : memes engagements, memes prix, preuve du trader rejouee"
NEG_COPY=$(stellar contract invoke --id "$REGISTRY" --source-account "$COPIER" --network "$NETWORK" --send=no -- \
  verify_claim --trader "$COPY_ADDR" --from 0 --capital "$CAPITAL" --rmin_bps "$RMIN" --ddmax_bps "$DDMAX" \
  --sharpe_x100 "$SHARPE" --proof "$(cat build/claim/proof.json)" 2>&1 | grep -oE 'Error\(Contract, #[0-9]+\)' | head -n 1 || true)
echo "Resultat : ${NEG_COPY:-accepte (inattendu)}"

node -e '
const [o,v,r,t,rt,ct,rmin,dd,cap,neg,e,sh,cp,negc]=process.argv.slice(1); const commits=process.argv.slice(15);
require("fs").writeFileSync("deployments/demo.json", JSON.stringify({network:"testnet",oracle:o,verifier:v,registry:r,trader:t,
 epoch_secs:Number(e),register_tx:rt,commit_txs:commits,claim_tx:ct,claim:{from:0,to:15,rmin_bps:Number(rmin),ddmax_bps:Number(dd),sharpe_x100:Number(sh),capital:cap},
 negative_test:neg||null,copier:cp,copier_test:negc||null,date:new Date().toISOString()},null,2)+"\n")' \
 "$ORACLE" "$VERIFIER" "$REGISTRY" "$ADDR" "$REG_TX" "$CLAIM_TX" "$RMIN" "$DDMAX" "$CAPITAL" "$NEG" "$EPOCH_SECS" "$SHARPE" "$COPY_ADDR" "$NEG_COPY" "${COMMIT_TXS[@]}"

{
  echo "# Demo testnet (jour 6)"
  echo
  echo "Generee par \`npm run demo\` le $(date -u '+%d/%m/%Y a %H:%M UTC')."
  echo
  echo "- Registre : \`$REGISTRY\` (periode de $EPOCH_SECS s)"
  echo "- Verificateur (circuit de performance) : \`$VERIFIER\`"
  echo "- Oracle de demo (SEP-40) : \`$ORACLE\`"
  echo "- Trader : \`$ADDR\`"
  echo "- Inscription : \`$REG_TX\`"
  echo "- 16 engagements : voir \`deployments/demo.json\` (champ commit_txs)"
  echo "- **Declaration verifiee** (rendement >= $(node -p "$RMIN/100") %, drawdown <= $(node -p "$DDMAX/100") %, Sharpe par periode >= $(node -p "$SHARPE/100"), engagements 0 a 15) : \`$CLAIM_TX\`"
  echo "- Meme preuve, rendement exagere de 0,01 % (simulation) : \`${NEG:-accepte}\` (#9 = InvalidProof)"
  echo "- Copieur \`$COPY_ADDR\` : memes 16 engagements aux memes prix, preuve du trader rejouee (simulation) : \`${NEG_COPY:-accepte}\` (#9 = InvalidProof)"
  echo "- Explorateur : https://stellar.expert/explorer/testnet/contract/$REGISTRY"
} > deployments/testnet-demo.md
cat deployments/testnet-demo.md
rm -f "$TMP"
[ "$NEG" = "Error(Contract, #9)" ] && [ "$NEG_COPY" = "Error(Contract, #9)" ]
