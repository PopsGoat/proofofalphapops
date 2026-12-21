// Fonctions partagees : encodage des positions, engagements et accumulateur.
// Doit rester identique au contrat registry et au circuit.
const { buildPoseidon } = require("circomlibjs");
const crypto = require("crypto");
const { Address } = require("@stellar/stellar-sdk");

// Portefeuille de K = 3 actifs (ordre du registre : XLM, BTC, ETH).
const ASSETS = 3;

// Positions signees dans [-32768, 32767] lots, encodees en [0, 65535].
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
    // c = Poseidon(u_1, ..., u_K, sel) ; positions : tableau de K positions
    commitment: (positions, salt) => {
      if (!Array.isArray(positions) || positions.length !== ASSETS) throw new Error(`il faut ${ASSETS} positions`);
      return H([...positions.map(encodePosition), salt]);
    },
    // acc' = Poseidon(acc, c, prix_1, ..., prix_K) ; prix d'un lot de chaque actif
    nextAcc: (acc, commitment, prices) => {
      if (!Array.isArray(prices) || prices.length !== ASSETS) throw new Error(`il faut ${ASSETS} prix`);
      return H([acc, commitment, ...prices]);
    },
    // Accumulateur initial du trader : acc_0 = Poseidon(trader_id)
    initialAcc: (address) => H([traderId(address)]),
  };
}

module.exports = { ASSETS, OFFSET, encodePosition, randomSalt, traderId, hasher };
