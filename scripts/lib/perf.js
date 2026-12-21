// Calcul hors chaine de la performance et construction de l'entree du circuit.
// Meme arithmetique entiere que circuits/performance.circom (portefeuille de K actifs).
const { OFFSET, ASSETS, encodePosition } = require("./chain");

const N = 16;
const LEV = 1n;
const MAX_SHARPE_X100 = 4095n;

function isqrt(n) {
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x;
}

// Condition du circuit pour un Sharpe k (x100) : S >= 1 et S^2 (10000 + k^2) >= k^2 M Q
function sharpeOk(S, Q, M, k) {
  if (k === 0n) return true;
  if (S < 1n) return false;
  return S * S * (10000n + k * k) >= k * k * M * Q;
}

const abs = (x) => (x < 0n ? -x : x);

// steps : [{ positions: [K], salt }], prices : [[K BigInt]], capital : BigInt
function stats(steps, prices, capital) {
  let eq = capital, pic = capital, maxDdBps = 0n, maxGross = 0n, S = 0n, Q = 0n;
  for (let t = 0; t < steps.length; t++) {
    const gross = steps[t].positions.reduce((g, pos, k) => g + abs(BigInt(pos) * prices[t][k]), 0n);
    if (gross > maxGross) maxGross = gross;
    if (t > 0) {
      const pnl = steps[t - 1].positions.reduce((s, pos, k) => s + BigInt(pos) * (prices[t][k] - prices[t - 1][k]), 0n);
      S += pnl;
      Q += pnl * pnl;
      eq += pnl;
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
  // plus grand Sharpe x100 prouvable
  const M = BigInt(steps.length - 1);
  let sharpeX100 = 0n;
  if (S > 0n) {
    const varNum = M * Q - S * S; // >= 0 (Cauchy-Schwarz)
    sharpeX100 = varNum === 0n ? MAX_SHARPE_X100 : isqrt((10000n * S * S) / varNum) + 1n;
    if (sharpeX100 > MAX_SHARPE_X100) sharpeX100 = MAX_SHARPE_X100;
    while (sharpeX100 > 0n && !sharpeOk(S, Q, M, sharpeX100)) sharpeX100--;
  }
  return { finalEquity: eq, retBps, maxDdBps, sharpeX100, maxGross, levOk: maxGross <= LEV * capital };
}

function circuitInput({ steps, prices, accStart, accEnd, capital, rminBps, ddmaxBps, sharpeX100 = 0n }) {
  if (steps.length !== N || prices.length !== N) throw new Error(`il faut exactement ${N} periodes`);
  const rfloor = 10000n + BigInt(rminBps);
  if (rfloor < 0n) throw new Error("rendement minimum < -100 %");
  return {
    u: steps.map((s) => s.positions.map((p) => encodePosition(p).toString())),
    salt: steps.map((s) => String(s.salt)),
    price: prices.map((row) => row.map(String)),
    absExpo: steps.map((s, t) => s.positions.map((p, k) => abs(BigInt(p) * prices[t][k]).toString())),
    acc_start: String(accStart),
    acc_end: String(accEnd),
    capital: String(capital),
    rfloor: rfloor.toString(),
    ddmax_bps: String(ddmaxBps),
    sharpe_x100: String(sharpeX100),
  };
}

module.exports = { N, ASSETS, LEV, OFFSET, MAX_SHARPE_X100, stats, circuitInput };
