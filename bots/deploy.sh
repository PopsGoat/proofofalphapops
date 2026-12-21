#!/usr/bin/env bash
# Deploie UNE FOIS la version gelee utilisee par les bots : verificateur + registre branche sur
# l'oracle Reflector du testnet (XLM, BTC, ETH), periode de 10 minutes. Ecrit deployments/bots.json.
# Refuse de redeployer si ce fichier existe : un redeploiement effacerait l'historique des bots.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=deployments/bots.json
if [ -f "$OUT" ] && [ "${1:-}" != "--force" ]; then
  echo "Version gelee deja deployee ($OUT) : pas de redeploiement."; exit 0
fi
NETWORK=testnet
KEY="${STELLAR_ACCOUNT:-proofofalpha-deployer}"
REFLECTOR=CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63   # Reflector testnet, CEX & DEX
EPOCH_SECS=600
ASSETS_JSON='[{"asset":{"Other":"XLM"},"shift":7},{"asset":{"Other":"BTC"},"shift":11},{"asset":{"Other":"ETH"},"shift":10}]'
stellar contract build > /dev/null 2>&1
stellar keys address "$KEY" > /dev/null 2>&1 || stellar keys generate "$KEY" --network "$NETWORK" --fund > /dev/null
VERIFIER=$(stellar contract deploy --wasm target/wasm32v1-none/release/groth16_verifier.wasm \
  --source-account "$KEY" --network "$NETWORK" -- --vk "$(cat fixtures/perf/vk.json)" 2>/dev/null | tail -n 1)
REGISTRY=$(stellar contract deploy --wasm target/wasm32v1-none/release/registry.wasm \
  --source-account "$KEY" --network "$NETWORK" -- --oracle "$REFLECTOR" --assets "$ASSETS_JSON" \
  --epoch_secs "$EPOCH_SECS" --verifier "$VERIFIER" 2>/dev/null | tail -n 1)
[[ "$VERIFIER" =~ ^C[A-Z0-9]{55}$ && "$REGISTRY" =~ ^C[A-Z0-9]{55}$ ]] || { echo "Echec du deploiement : $VERIFIER / $REGISTRY"; exit 1; }
node -e '
const [reg,ver,refl,commit]=process.argv.slice(1);
require("fs").writeFileSync(process.argv[5], JSON.stringify({network:"testnet",frozen:true,
 note:"Version gelee : ne pas redeployer apres le lancement des bots (un redeploiement efface leur historique).",
 registry:reg,verifier:ver,oracle:"Reflector testnet (CEX & DEX)",oracle_id:refl,epoch_secs:600,capital:"2000000000",
 assets:[{symbol:"XLM",shift:7,lot:"1 XLM"},{symbol:"BTC",shift:11,lot:"0.0001 BTC"},{symbol:"ETH",shift:10,lot:"0.001 ETH"}],
 sizes_lots:[500,10,30],code_commit:commit,deployed_at:new Date().toISOString(),
 bots:["momentum","meanrev","buyhold","random"]},null,2)+"\n")' "$REGISTRY" "$VERIFIER" "$REFLECTOR" "$(git rev-parse --short HEAD)" "$OUT"
cat "$OUT"
