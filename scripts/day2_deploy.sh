#!/usr/bin/env bash
# ProofOfAlpha - jour 2 : deploie le verificateur Groth16 sur le testnet Stellar
# et y verifie la preuve du jour 1 (fixtures/). Aucune valeur reelle : testnet uniquement.
# Prerequis : Rust + cible wasm32v1-none, Stellar CLI 30.0.1 (voir SETUP.md).
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
KEY="${STELLAR_ACCOUNT:-proofofalpha-deployer}"
WASM=target/wasm32v1-none/release/groth16_verifier.wasm
mkdir -p deployments

echo "== 1. Compilation du contrat"
stellar contract build

echo "== 2. Compte de test ($KEY), finance par friendbot"
if stellar keys address "$KEY" >/dev/null 2>&1; then
  stellar keys fund "$KEY" --network "$NETWORK" || true
else
  stellar keys generate "$KEY" --network "$NETWORK" --fund
fi
echo "Adresse : $(stellar keys address "$KEY")"

echo "== 3. Deploiement avec la cle de verification fixee au constructeur"
ID=$(stellar contract deploy --wasm "$WASM" --source-account "$KEY" --network "$NETWORK" \
  --alias groth16-verifier -- --vk "$(cat fixtures/vk.json)")
echo "Contract ID : $ID"

echo "== 4. Verification de la preuve on-chain (transaction envoyee)"
stellar contract invoke --id "$ID" --source-account "$KEY" --network "$NETWORK" --send=yes -- \
  verify --proof "$(cat fixtures/proof.json)" --public_inputs "$(cat fixtures/public_inputs.json)" \
  2>&1 | tee deployments/verify_testnet.log
RESULT=$(tail -n 1 deployments/verify_testnet.log)
TX=$(grep -oE '[0-9a-f]{64}' deployments/verify_testnet.log | head -n 1 || true)

echo "== 5. Test negatif en simulation : entree publique modifiee"
BAD=$(node -e 'const p=require("./fixtures/public_inputs.json");console.log(JSON.stringify([(BigInt(p[0])+1n).toString()]))')
NEG=$(stellar contract invoke --id "$ID" --source-account "$KEY" --network "$NETWORK" --send=no -- \
  verify --proof "$(cat fixtures/proof.json)" --public_inputs "$BAD" 2>/dev/null | tail -n 1)

cat > deployments/testnet.md <<MD
# Deploiement testnet (jour 2)

- Contrat groth16-verifier : \`$ID\`
- Transaction de verification : \`${TX:-voir deployments/verify_testnet.log}\`
- Resultat de verify avec la vraie preuve : \`$RESULT\`
- Resultat avec une entree modifiee (simulation) : \`$NEG\`
- Explorateur : https://stellar.expert/explorer/testnet/contract/$ID
MD
cat deployments/testnet.md
