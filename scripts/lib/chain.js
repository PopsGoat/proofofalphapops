// Fonctions partagees : encodage des positions, engagements et accumulateur.
// Doit rester identique au contrat registry et au circuit.
const { buildPoseidon } = require("circomlibjs");
const crypto = require("crypto");

// Positions signees dans [-32768, 32767], encodees en [0, 65535] (meme plage que le circuit du jour 1).
const OFFSET = 32768n;

function encodePosition(position) {
  const p = BigInt(position);
  if (p < -OFFSET || p >= OFFSET) throw new Error(`position hors de [-32768, 32767] : ${p}`);
  return p + OFFSET;
}

// Sel de 31 octets : toujours plus petit que le modulo du corps BN254.
function randomSalt() {
  return BigInt("0x" + crypto.randomBytes(31).toString("hex"));
}

async function hasher() {
  const poseidon = await buildPoseidon();
  const F = poseidon.F;
  const H = (xs) => F.toObject(poseidon(xs.map((x) => BigInt(x))));
  return {
    commitment: (position, salt) => H([encodePosition(position), salt]),
    nextAcc: (acc, commitment, price) => H([acc, commitment, price]),
  };
}

module.exports = { OFFSET, encodePosition, randomSalt, hasher };
