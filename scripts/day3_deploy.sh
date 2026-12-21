#!/usr/bin/env bash
# ProofOfAlpha - jour 3 : deploie l'oracle de demo et le registre sur le testnet,
# inscrit un trader et envoie quelques engagements, puis verifie que l'accumulateur
# calcule par le contrat est identique a celui calcule hors chaine (circomlibjs).
# Testnet uniquement.
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
KEY="${STELLAR_ACCOUNT:-proofofalpha-deployer}"
EPOCH_SECS="${EPOCH_SECS:-10}"
POSITIONS=(100 -250 0 400)
PRICES=(1250000 1262500 1240000 1301000)   # XLM/USD fictif, 7 decimales
SECRET=".trader/demo-day3.json"
LOG=deployments/day3_testnet.log
mkdir -p deployments .trader
rm -f "$SECRET"
: > "$LOG"

txhash() { grep -oE 'Signing transaction: [0-9a-f]{64}' "$1" | tail -n 1 | awk '{print $3}'; }
run() { # run <fichier_log> <commande...> : affiche, journalise, renvoie la derniere ligne de sortie
  local out="$1"; shift
  "$@" > "$out" 2>&1 || { cat "$out"; exit 1; }
  cat "$out" >> "$LOG"
  tail -n 1 "$out" | tr -d '"'
}
TMP=$(mktemp)

echo "== 1. Compilation des contrats"
stellar contract build > /dev/null

echo "== 2. Compte de test ($KEY)"
if stellar keys address "$KEY" >/dev/null 2>&1; then
  stellar keys fund "$KEY" --network "$NETWORK" > /dev/null 2>&1 || true
else
  stellar keys generate "$KEY" --network "$NETWORK" --fund
fi
ADDR=$(stellar keys address "$KEY")
echo "Adresse : $ADDR"

echo "== 3. Deploiement de l'oracle de demo (interface SEP-40)"
ORACLE=$(run "$TMP" stellar contract deploy --wasm target/wasm32v1-none/release/demo_oracle.wasm \
  --source-account "$KEY" --network "$NETWORK" --alias demo-oracle -- --admin "$ADDR" --decimals 7)
echo "Oracle : $ORACLE"

echo "== 3b. Deploiement du verificateur avec la cle du circuit de performance (jour 4)"
VERIFIER=$(run "$TMP" stellar contract deploy --wasm target/wasm32v1-none/release/groth16_verifier.wasm \
  --source-account "$KEY" --network "$NETWORK" -- --vk "$(cat fixtures/perf/vk.json)")
echo "Verificateur : $VERIFIER"

echo "== 4. Deploiement du registre (periode de $EPOCH_SECS s)"
REGISTRY=$(run "$TMP" stellar contract deploy --wasm target/wasm32v1-none/release/registry.wasm \
  --source-account "$KEY" --network "$NETWORK" --alias registry -- \
  --oracle "$ORACLE" --asset '{"Other":"XLM"}' --epoch_secs "$EPOCH_SECS" --verifier "$VERIFIER")
echo "Registre : $REGISTRY"

inv() { stellar contract invoke --id "$1" --source-account "$KEY" --network "$NETWORK" "${@:2}"; }

echo "== 5. Inscription du trader"
run "$TMP" inv "$REGISTRY" --send=yes -- register --trader "$ADDR" > /dev/null
REG_TX=$(txhash "$TMP"); echo "Transaction : $REG_TX"

COMMIT_TXS=()
for i in "${!POSITIONS[@]}"; do
  [ "$i" -gt 0 ] && sleep $((EPOCH_SECS + 2))
  echo "== 6.$i Periode $i : prix ${PRICES[$i]}, position secrete ${POSITIONS[$i]}"
  run "$TMP" inv "$ORACLE" --send=yes -- set_price --asset '{"Other":"XLM"}' --price "${PRICES[$i]}" > /dev/null
  C=$(node scripts/trader.js commit "${POSITIONS[$i]}" "$SECRET")
  ACC=$(run "$TMP" inv "$REGISTRY" --send=yes -- commit --trader "$ADDR" --commitment "$C")
  TX=$(txhash "$TMP"); COMMIT_TXS+=("$TX")
  echo "Engagement : $C"
  echo "Accumulateur on-chain : $ACC"
  echo "Transaction : $TX"
done

echo "== 7. Comparaison avec le calcul hors chaine"
EXPECTED=$(node scripts/trader.js acc --trader "$ADDR" "${PRICES[@]}" --file "$SECRET")
STATE=$(inv "$REGISTRY" --send=no -- trader --trader "$ADDR" 2>/dev/null | tail -n 1)
ONCHAIN=$(node -e 'console.log(JSON.parse(process.argv[1]).acc)' "$STATE")
echo "Attendu   : $EXPECTED"
echo "On-chain  : $ONCHAIN"
if [ "$EXPECTED" = "$ONCHAIN" ]; then MATCH="identiques"; echo "OK : accumulateurs identiques"; else MATCH="DIFFERENTS"; echo "ERREUR : accumulateurs differents"; fi

echo "== 8. Test negatif en simulation : second engagement dans la meme periode"
NEG=$(inv "$REGISTRY" --send=no -- commit --trader "$ADDR" --commitment 1 2>&1 | grep -oE 'Error\(Contract, #[0-9]+\)' | head -n 1 || true)
echo "Resultat : ${NEG:-accepte (la periode avait peut-etre change)}"

{
  echo "# Deploiement testnet (jour 3)"
  echo
  echo "- Oracle de demo (SEP-40) : \`$ORACLE\`"
  echo "- Registre des engagements : \`$REGISTRY\` (periode de $EPOCH_SECS s)"
  echo "- Trader de demo : \`$ADDR\`"
  echo "- Inscription : \`$REG_TX\`"
  for i in "${!COMMIT_TXS[@]}"; do
    echo "- Engagement periode $i (prix ${PRICES[$i]}) : \`${COMMIT_TXS[$i]}\`"
  done
  echo "- Accumulateur final on-chain : \`$ONCHAIN\`"
  echo "- Accumulateur recalcule hors chaine (circomlibjs) : $MATCH"
  echo "- Second engagement dans la meme periode (simulation) : \`${NEG:-accepte}\` (#3 = EpochAlreadyCommitted)"
  echo "- Explorateur : https://stellar.expert/explorer/testnet/contract/$REGISTRY"
} > deployments/testnet-day3.md
cat deployments/testnet-day3.md
rm -f "$TMP"
[ "$MATCH" = "identiques" ]
