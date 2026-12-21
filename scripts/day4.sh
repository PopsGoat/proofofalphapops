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

echo "== 2. Powers of tau (2^15, locale, suffisante pour une demo)"
if [ ! -f build/pot15_final.ptau ]; then
  $SNARKJS powersoftau new bn128 15 build/pot15_0000.ptau
  $SNARKJS powersoftau contribute build/pot15_0000.ptau build/pot15_0001.ptau --name="contribution 1" -e="$(rnd)"
  $SNARKJS powersoftau prepare phase2 build/pot15_0001.ptau build/pot15_final.ptau
fi

echo "== 3. Setup Groth16 du circuit"
if [ ! -f build/performance_final.zkey ] || [ build/performance.r1cs -nt build/performance_final.zkey ]; then
  $SNARKJS groth16 setup build/performance.r1cs build/pot15_final.ptau build/performance_0000.zkey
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
mkdir -p artifacts
cp build/performance_js/performance.wasm build/performance_final.zkey build/performance_vk.json artifacts/
echo "== Termine."
