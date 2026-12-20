#!/usr/bin/env bash
# ProofOfAlpha - jour 1 : compile le circuit, fait le setup Groth16 (BN254),
# genere une preuve, la verifie, puis verifie qu'une fausse entree est bien refusee.
set -euo pipefail
cd "$(dirname "$0")/.."
SNARKJS="npx snarkjs"
mkdir -p build

echo "== 1. Compilation du circuit (courbe bn128 = BN254, celle que Stellar sait verifier)"
circom circuits/commitment.circom --r1cs --wasm --sym -o build -l node_modules
$SNARKJS r1cs info build/commitment.r1cs

echo "== 2. Ceremonie 'powers of tau' (phase 1, locale, suffisante pour une demo)"
if [ ! -f build/pot12_final.ptau ]; then
  $SNARKJS powersoftau new bn128 12 build/pot12_0000.ptau
  $SNARKJS powersoftau contribute build/pot12_0000.ptau build/pot12_0001.ptau --name="contribution 1" -e="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
  $SNARKJS powersoftau prepare phase2 build/pot12_0001.ptau build/pot12_final.ptau
fi

echo "== 3. Setup Groth16 propre au circuit (phase 2)"
$SNARKJS groth16 setup build/commitment.r1cs build/pot12_final.ptau build/commitment_0000.zkey
$SNARKJS zkey contribute build/commitment_0000.zkey build/commitment_final.zkey --name="contribution 1" -e="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
$SNARKJS zkey export verificationkey build/commitment_final.zkey build/verification_key.json

echo "== 4. Entree : position secrete + sel + engagement public"
node scripts/make_input.js 1250 build/input.json

echo "== 5. Temoin puis preuve"
node build/commitment_js/generate_witness.js build/commitment_js/commitment.wasm build/input.json build/witness.wtns
$SNARKJS groth16 prove build/commitment_final.zkey build/witness.wtns build/proof.json build/public.json
echo "Entree publique (l'engagement) :"; cat build/public.json; echo

echo "== 6. Verification hors chaine"
$SNARKJS groth16 verify build/verification_key.json build/public.json build/proof.json

echo "== 7. Test negatif : un mauvais engagement doit etre refuse"
node -e '
const fs=require("fs"); const i=JSON.parse(fs.readFileSync("build/input.json"));
i.commitment=(BigInt(i.commitment)+1n).toString();
fs.writeFileSync("build/input_bad.json", JSON.stringify(i));'
if node build/commitment_js/generate_witness.js build/commitment_js/commitment.wasm build/input_bad.json build/witness_bad.wtns 2>/dev/null; then
  echo "ERREUR : le circuit a accepte un faux engagement"; exit 1
else
  echo "OK : faux engagement refuse"
fi

echo "== Termine. Fichiers utiles pour demain : build/verification_key.json, build/proof.json, build/public.json"
