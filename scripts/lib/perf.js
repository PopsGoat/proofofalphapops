// Calcul hors chaine de la performance et construction de l'entree du circuit.
// Meme arithmetique entiere que circuits/performance.circom.
const { OFFSET, encodePosition } = require("./chain");

const N = 16;
const LEV = 1n;

// steps : [{ position, salt }], prices : [BigInt], capital : BigInt
function stats(steps, prices, capital) {
  let eq = capital, pic = capital, maxDdBps = 0n, maxExpo = 0n;
  for (let t = 0; t < steps.length; t++) {
    const expo = BigInt(steps[t].position) * prices[t];
    const a = expo < 0n ? -expo : expo;
    if (a > maxExpo) maxExpo = a;
    if (t > 0) {
      eq += BigInt(steps[t - 1].position) * (prices[t] - prices[t - 1]);
      if (eq <= 0n) throw new Error(`equite nulle ou negative a la periode ${t}`);
      if (eq > pic) pic = eq;
      // plus petit d tel que (pic - eq) * 10000 <= d * pic
      const dd = ((pic - eq) * 10000n + pic - 1n) / pic;
      if (dd > maxDdBps) maxDdBps = dd;
    }
  }
  // plus grand r tel que eq * 10000 >= (10000 + r) * capital (negatif si perte)
  const num = eq * 10000n - 10000n * capital;
  const retBps = num >= 0n ? num / capital : -((-num + capital - 1n) / capital);
  return { finalEquity: eq, retBps, maxDdBps, levOk: maxExpo <= LEV * capital };
}

function circuitInput({ steps, prices, accStart, accEnd, capital, rminBps, ddmaxBps }) {
  if (steps.length !== N || prices.length !== N) throw new Error(`il faut exactement ${N} periodes`);
  return {
    u: steps.map((s) => encodePosition(s.position).toString()),
    salt: steps.map((s) => String(s.salt)),
    price: prices.map(String),
    acc_start: String(accStart),
    acc_end: String(accEnd),
    capital: String(capital),
    rmin_bps: String(rminBps),
    ddmax_bps: String(ddmaxBps),
  };
}

module.exports = { N, LEV, OFFSET, stats, circuitInput };
