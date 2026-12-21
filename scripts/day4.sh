#!/usr/bin/env bash
# ProofOfAlpha - jour 4 : compile le circuit de performance, fait le setup Groth16,
# lance les tests (declarations vraies acceptees, tricheries refusees), puis convertit
# la cle et la preuve au format du contrat (fixtures/perf/). Le circuit compile et la cle
# de preuve sont copies dans artifacts/ pour que la demo tourne sans circom.
set -euo pipefail
cd "$(dirname "$0")/.."
SNARKJS="npx snarkjs"
mkdir -p build
rnd() { node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))'; }

echo "== 1. Compilation du circuit"
circom circuits/performance.circom --r1cs --wasm -o build -l node_modules | grep -E "constraints|inputs" || true

echo "== 2. Powers of tau (2^16, locale, suffisante pour une demo)"
if [ ! -f build/pot16_final.ptau ] && [ "$(cat artifacts/performance.r1cs.sha256 2>/dev/null)" != "$(sha256sum build/performance.r1cs | cut -d' ' -f1)" ]; then
  $SNARKJS powersoftau new bn128 16 build/pot16_0000.ptau
  $SNARKJS powersoftau contribute build/pot16_0000.ptau build/pot16_0001.ptau --name="contribution 1" -e="$(rnd)"
  $SNARKJS powersoftau prepare phase2 build/pot16_0001.ptau build/pot16_final.ptau
fi

echo "== 3. Setup Groth16 du circuit"
# Le setup n'est refait que si le circuit compile a change : sinon on reutilise la cle
# publiee dans artifacts/, pour que les contrats deployes restent valides.
R1CS_HASH=$(sha256sum build/performance.r1cs | cut -d' ' -f1)
if [ -f artifacts/performance_final.zkey ] && [ "$(cat artifacts/performance.r1cs.sha256 2>/dev/null)" = "$R1CS_HASH" ]; then
  echo "Circuit inchange : cle de preuve d'artifacts/ reutilisee"
  cp artifacts/performance_final.zkey build/performance_final.zkey
else
  echo "Circuit modifie : nouveau setup"
  $SNARKJS groth16 setup build/performance.r1cs build/pot16_final.ptau build/performance_0000.zkey
  $SNARKJS zkey contribute build/performance_0000.zkey build/performance_final.zkey --name="contribution 1" -e="$(rnd)"
fi
$SNARKJS zkey export verificationkey build/performance_final.zkey build/performance_vk.json

echo "== 4. Tests du circuit"
node scripts/day4_test.js build

echo "== 5. Conversion au format du contrat"
mkdir -p build/perf
cp build/performance_vk.json build/perf/verification_key.json
cp build/perf_proof.json build/perf/proof.json
cp build/perf_public.json build/perf/public.json
node scripts/to_soroban.js build/perf fixtures/perf
cp build/perf_claim.json fixtures/perf/claim.json
cp build/perf_history.json fixtures/perf/history.json
# Portefeuille inactif sans Sharpe (pour le test Rust du registre)
mkdir -p build/perf_inactive
cp build/performance_vk.json build/perf_inactive/verification_key.json
cp build/perf_inactive_proof.json build/perf_inactive/proof.json
cp build/perf_inactive_public.json build/perf_inactive/public.json
node scripts/to_soroban.js build/perf_inactive fixtures/perf_inactive
rm -f fixtures/perf_inactive/vk.json   # meme cle que fixtures/perf/vk.json
cp build/perf_inactive_claim.json fixtures/perf_inactive/claim.json
cp build/perf_inactive_history.json fixtures/perf_inactive/history.json
mkdir -p artifacts
cp build/performance_js/performance.wasm build/performance_final.zkey build/performance_vk.json artifacts/
echo "$R1CS_HASH" > artifacts/performance.r1cs.sha256
echo "== Termine."
