// Genere fixtures/registry_vectors.json : un historique de demo (positions, sels,
// prix) et les engagements et accumulateurs attendus, calcules avec circomlibjs.
// Les tests du contrat registry verifient qu'il trouve exactement les memes valeurs.
const fs = require("fs");
const { hasher } = require("./lib/chain");
const { TRADER_A } = require("./lib/demo_history");

(async () => {
  const h = await hasher();
  const positions = [100, -250, 0, 32767, -32768, 42];
  const prices = [1250000n, 1262500n, 1240000n, 1301000n, 1299999n, 1310000n]; // XLM/USD a 7 decimales
  let acc = h.initialAcc(TRADER_A); // la chaine part de Poseidon(trader_id)
  const steps = positions.map((position, i) => {
    const salt = 1000n + BigInt(i) * 7919n; // sels fixes pour que le test soit reproductible
    const commitment = h.commitment(position, salt);
    acc = h.nextAcc(acc, commitment, prices[i]);
    return {
      position,
      salt: salt.toString(),
      commitment: commitment.toString(),
      price: prices[i].toString(),
      acc: acc.toString(),
    };
  });
  fs.writeFileSync("fixtures/registry_vectors.json", JSON.stringify({ trader: TRADER_A, steps }, null, 2) + "\n");
  console.log("Ecrit fixtures/registry_vectors.json,", steps.length, "periodes, acc final", acc.toString());
  process.exit(0);
})();
