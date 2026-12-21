// Genere fixtures/trader_id_vectors.json : trader_id et acc_0 attendus pour quelques
// adresses (comptes G et contrats C). Le test Rust du registre verifie que le contrat
// trouve exactement les memes valeurs.
const fs = require("fs");
const { traderId, hasher } = require("./lib/chain");
const { TRADER_A, TRADER_B } = require("./lib/demo_history");

(async () => {
  const h = await hasher();
  const addrs = [TRADER_A, TRADER_B, "CBZ5MRKLUXVVNYVVU6XSBAEMJNIKJHSNT66PFS3SURUGUQZUG7CTFDPQ"];
  const out = addrs.map((address) => ({ address, trader_id: traderId(address).toString(), acc0: h.initialAcc(address).toString() }));
  fs.writeFileSync("fixtures/trader_id_vectors.json", JSON.stringify(out, null, 2) + "\n");
  console.log(out);
  process.exit(0);
})();
