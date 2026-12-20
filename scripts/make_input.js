// Genere input.json : une position, un sel aleatoire et l'engagement Poseidon correspondant.
// Usage : node scripts/make_input.js [position] [fichier_sortie]
const { buildPoseidon } = require("circomlibjs");
const crypto = require("crypto");
const fs = require("fs");

(async () => {
  const position = BigInt(process.argv[2] ?? "1250");
  const out = process.argv[3] ?? "input.json";
  if (position < 0n || position > 65535n) throw new Error("position hors de [0, 65535]");

  const poseidon = await buildPoseidon();
  const F = poseidon.F;
  // Sel aleatoire de 31 octets : toujours plus petit que le modulo du corps BN254
  const salt = BigInt("0x" + crypto.randomBytes(31).toString("hex"));
  const commitment = F.toObject(poseidon([position, salt]));

  const input = { position: position.toString(), salt: salt.toString(), commitment: commitment.toString() };
  fs.writeFileSync(out, JSON.stringify(input, null, 2) + "\n");
  console.log(`Ecrit ${out} :`, input);
})();
