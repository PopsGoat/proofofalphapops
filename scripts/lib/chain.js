// Fonctions partagees : encodage des positions, engagements et accumulateur.
// Doit rester identique au contrat registry et au circuit.
const { buildPoseidon } = require("circomlibjs");
const crypto = require("crypto");
const { Address } = require("@stellar/stellar-sdk");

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

// trader_id = sha256(XDR ScVal de l'adresse), octet de poids fort mis a 0 (sous le modulo BN254).
// Identique octet par octet a registry::trader_id (vecteurs : fixtures/trader_id_vectors.json).
function traderId(address) {
  const xdr = Address.fromString(address).toScVal().toXDR();
  const h = crypto.createHash("sha256").update(xdr).digest();
  h[0] = 0;
  return BigInt("0x" + h.toString("hex"));
}

async function hasher() {
  const poseidon = await buildPoseidon();
  const F = poseidon.F;
  const H = (xs) => F.toObject(poseidon(xs.map((x) => BigInt(x))));
  return {
    commitment: (position, salt) => H([encodePosition(position), salt]),
    nextAcc: (acc, commitment, price) => H([acc, commitment, price]),
    // Accumulateur initial du trader : acc_0 = Poseidon(trader_id)
    initialAcc: (address) => H([traderId(address)]),
  };
}

module.exports = { OFFSET, encodePosition, randomSalt, traderId, hasher };
