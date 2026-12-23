// Resume de l'historique d'un trader, calcule UNIQUEMENT a partir de ses declarations verifiees on-chain
// (bornes from/to, rmin_bps, ddmax_bps, capital). Aucune donnee non verifiee n'entre dans ces calculs.
// Utilise par les pages web, le snapshot et les tests (scripts/history_test.js).

(function (root) {
const DRAWDOWN_ONLY_BPS = -10000; // une declaration "drawdown seul" ne prouve aucun rendement

function kindOf(c) {
  const r = Number(c.rmin_bps);
  if (r > 0) return "gain";
  if (r <= DRAWDOWN_ONLY_BPS) return "dd";
  if (r < 0) return "loss";
  return "zero";
}

// Engagements couverts par au moins une fenetre verifiee, sur le total des engagements du trader.
function coverage(claims, commitments) {
  const total = Math.max(0, Number(commitments) || 0);
  const covered = new Set();
  for (const c of claims) {
    const from = Math.max(0, Number(c.from)), to = Math.min(total - 1, Number(c.to));
    for (let i = from; i <= to; i++) covered.add(i);
  }
  const n = covered.size;
  return { covered: n, total, pct: total ? (100 * n) / total : 0 };
}

// Fenetres qui ne se chevauchent pas : par ordre de debut (puis d'ordre de declaration), on garde la plus
// ancienne et on ignore toute fenetre qui chevauche une fenetre deja gardee.
function nonOverlapping(claims) {
  const sorted = claims.map((c, i) => ({ c, i })).sort((a, b) => Number(a.c.from) - Number(b.c.from) || a.i - b.i);
  const kept = [];
  for (const { c } of sorted) {
    if (kept.every((k) => Number(c.to) < Number(k.from) || Number(c.from) > Number(k.to))) kept.push(c);
  }
  return kept;
}

// Somme des rendements minimums prouves (rmin_bps) des fenetres sans chevauchement. Affichee seulement si
// le capital declare est le meme pour toutes ces fenetres (sinon les pourcentages ne s'additionnent pas).
function provenReturnSum(claims) {
  const kept = nonOverlapping(claims);
  if (!kept.length) return { shown: false, reason: "no_claim", windows: 0 };
  const capitals = new Set(kept.map((c) => String(c.capital)));
  if (capitals.size !== 1) return { shown: false, reason: "different_capital", windows: kept.length };
  const bps = kept.reduce((s, c) => s + Number(c.rmin_bps), 0);
  return { shown: true, bps, windows: kept.length, ignored: claims.length - kept.length, capital: [...capitals][0] };
}

function summarize(claims, commitments) {
  const counts = { gain: 0, loss: 0, dd: 0, zero: 0 };
  for (const c of claims) counts[kindOf(c)]++;
  return {
    windows: claims.length,
    positive: counts.gain,
    bounded_loss: counts.loss,
    drawdown_only: counts.dd,
    non_negative: counts.zero,
    worst_window_drawdown_bps: claims.length ? Math.max(...claims.map((c) => Number(c.ddmax_bps))) : null,
    coverage: coverage(claims, commitments),
    proven_return: provenReturnSum(claims),
  };
}

const BADGES = {
  gain: "Last window: positive return proven",
  loss: "Last window: loss proven (bounded)",
  zero: "Last window: non-negative return proven",
  dd: "Last window: drawdown-only claim",
  none: "No verified window yet",
};
function badgeOf(c) { const kind = c ? kindOf(c) : "none"; return { kind, text: BADGES[kind] }; }

const LABELS = {
  summary: "Summary of the verified windows listed below. Not a single proof over the whole period: windows are separate and consecutive windows leave one 10-minute interval uncovered.",
  coverage: "A trader who only proves their best windows shows a low coverage.",
  provenReturn: "Sum of the proven minimum returns of non-overlapping windows. It excludes the interval between windows and is not a return over the whole period.",
};

const api = { kindOf, coverage, nonOverlapping, provenReturnSum, summarize, badgeOf, LABELS, BADGES };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else root.ProofOfAlphaHistory = api;
})(typeof window !== "undefined" ? window : globalThis);
