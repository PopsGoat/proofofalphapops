// Convertit la sortie de snarkjs (verification_key.json, proof.json, public.json)
// au format attendu par le contrat Soroban groth16-verifier.
// - G1 : x || y, 32 octets big-endian chacun (64 octets)
// - G2 : x_c1 || x_c0 || y_c1 || y_c0 (128 octets). snarkjs stocke [c0, c1], d'ou l'inversion.
// Usage : node scripts/to_soroban.js [dossier_snarkjs] [dossier_sortie]
const fs = require("fs");
const path = require("path");

const inDir = process.argv[2] ?? "build";
const outDir = process.argv[3] ?? "fixtures";
const read = (f) => JSON.parse(fs.readFileSync(path.join(inDir, f), "utf8"));

const be32 = (dec) => {
  const h = BigInt(dec).toString(16);
  if (h.length > 64) throw new Error("valeur trop grande pour 32 octets");
  return h.padStart(64, "0");
};
const g1 = (p) => be32(p[0]) + be32(p[1]);
const g2 = (p) => be32(p[0][1]) + be32(p[0][0]) + be32(p[1][1]) + be32(p[1][0]);

const vkJson = read("verification_key.json");
const proofJson = read("proof.json");
const pub = read("public.json");
if (vkJson.protocol !== "groth16" || vkJson.curve !== "bn128") throw new Error("attendu : groth16 sur bn128");

const vk = {
  alpha: g1(vkJson.vk_alpha_1),
  beta: g2(vkJson.vk_beta_2),
  gamma: g2(vkJson.vk_gamma_2),
  delta: g2(vkJson.vk_delta_2),
  ic: vkJson.IC.map(g1),
};
const proof = { a: g1(proofJson.pi_a), b: g2(proofJson.pi_b), c: g1(proofJson.pi_c) };
const publicInputs = pub.map(String);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "vk.json"), JSON.stringify(vk, null, 2) + "\n");
fs.writeFileSync(path.join(outDir, "proof.json"), JSON.stringify(proof, null, 2) + "\n");
fs.writeFileSync(path.join(outDir, "public_inputs.json"), JSON.stringify(publicInputs, null, 2) + "\n");
console.log(`Ecrit ${outDir}/vk.json, proof.json, public_inputs.json (${publicInputs.length} entree(s) publique(s))`);
