// Genere fixtures/registry_vectors.json : un historique de demo (positions de 3 actifs,
// sels, prix par lot) et les engagements et accumulateurs attendus, calcules avec
// circomlibjs. Les tests du contrat registry verifient qu'il trouve exactement les memes valeurs.
const fs = require("fs");
const { hasher } = require("./lib/chain");
const { TRADER_A } = require("./lib/demo_history");

(async () => {
  const h = await hasher();
  const positions = [[100, 2, -5], [-250, 0, 7], [0, -3, 0], [32767, 1, 1], [-32768, -1, 2], [42, 4, -4]];
  const prices = [ // XLM, BTC, ETH par lot, 7 decimales
    [1250000n, 45000000n, 15000000n], [1262500n, 45210000n, 15120000n], [1240000n, 44980000n, 14950000n],
    [1301000n, 45400000n, 15210000n], [1299999n, 45620000n, 15300000n], [1310000n, 45500000n, 15180000n],
  ];
  let acc = h.initialAcc(TRADER_A); // la chaine part de Poseidon(trader_id)
  const steps = positions.map((pos, i) => {
    const salt = 1000n + BigInt(i) * 7919n; // sels fixes pour que le test soit reproductible
    const commitment = h.commitment(pos, salt);
    acc = h.nextAcc(acc, commitment, prices[i]);
    return { positions: pos, salt: salt.toString(), commitment: commitment.toString(), prices: prices[i].map(String), acc: acc.toString() };
  });
  fs.writeFileSync("fixtures/registry_vectors.json", JSON.stringify({ trader: TRADER_A, steps }, null, 2) + "\n");
  console.log("Ecrit fixtures/registry_vectors.json,", steps.length, "periodes, acc final", acc.toString());
  process.exit(0);
})();
