// Strategies des traders simules. Chacune recoit l'historique des prix par lot deja connus
// (un tableau par actif, du plus ancien au plus recent, prix courant inclus) et renvoie
// une position en lots par actif. Tailles constantes : exposition brute <= capital.
const SIZES = [500, 10, 30]; // 500 XLM, 0,001 BTC, 0,03 ETH (environ 150 $ au total)

const sign = (x) => (x > 0n ? 1 : x < 0n ? -1 : 0);

// PRNG mulberry32, graine fixe journalisee : la serie de positions est rejouable
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STRATEGIES = {
  // Long si le dernier mouvement est haussier (ou nul), short sinon ; long a la premiere periode
  momentum: (hist) => hist.map((h, k) => {
    if (h.length < 2) return SIZES[k];
    return sign(h[h.length - 1] - h[h.length - 2]) >= 0 ? SIZES[k] : -SIZES[k];
  }),
  // Position inverse de l'ecart du prix courant a la moyenne des 6 derniers prix
  meanrev: (hist) => hist.map((h, k) => {
    const w = h.slice(-6);
    if (w.length < 2) return 0;
    const mean = w.reduce((a, b) => a + b, 0n) / BigInt(w.length);
    return -sign(h[h.length - 1] - mean) * SIZES[k];
  }),
  // Positions longues constantes
  buyhold: (hist) => hist.map((_, k) => SIZES[k]),
  // Aleatoire : -taille, 0 ou +taille par actif, graine fixe (attendu : pas de rendement positif prouvable en moyenne)
  random: (hist, ctx) => hist.map((_, k) => {
    const r = ctx.rng();
    return r < 1 / 3 ? -SIZES[k] : r < 2 / 3 ? 0 : SIZES[k];
  }),
};

module.exports = { SIZES, STRATEGIES, mulberry32 };
