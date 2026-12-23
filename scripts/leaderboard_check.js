// Meme lecture que la page de classement, dans le terminal.
// Usage : node scripts/leaderboard_check.js [registry]   (par defaut : deployments/bots.json)
const S = require("@stellar/stellar-sdk");
const { makeReader } = require("../web/reader.js");
(async () => {
  const bots = require("../deployments/bots.json");
  const registry = process.argv[2] ?? bots.registry;
  const names = Object.fromEntries((bots.traders || []).map((t) => [t.address, t.name]));
  const rows = await makeReader(S).leaderboard(registry, names);
  console.log(`Registre ${registry} : ${rows.length} traders`);
  const pct = (bps) => (Number(bps) / 100).toFixed(2) + " %";
  for (const r of rows) {
    const c = r.lastClaim, h = r.history;
    console.log(`- ${(r.name || r.address).padEnd(9)} engagements ${String(r.commitments).padStart(3)}  chaine ancree ${r.seedOk ? "oui" : "NON"}  ${r.badge.text}` +
      (c ? ` (engagements ${c.from}-${c.to}, rendement >= ${pct(c.rmin_bps)}, drawdown <= ${pct(c.ddmax_bps)}, tx ${c.tx})` : ""));
    console.log(`    fenetres verifiees ${h.windows} (rendement positif ${h.positive}, perte bornee ${h.bounded_loss}${h.drawdown_only ? `, drawdown seul ${h.drawdown_only}` : ""}${h.non_negative ? `, non negatif ${h.non_negative}` : ""}), pire drawdown d'une fenetre ${h.worst_window_drawdown_bps === null ? "-" : pct(h.worst_window_drawdown_bps)}`);
    console.log(`    couverture ${h.coverage.covered} / ${h.coverage.total} engagements (${h.coverage.pct.toFixed(1)} %), cumul prouve ` +
      (h.proven_return.shown ? `>= ${pct(h.proven_return.bps)} sur ${h.proven_return.windows} fenetres sans chevauchement` : `masque (${h.proven_return.reason})`) +
      `, prochaine periode ${new Date(r.nextCommit * 1000).toISOString().slice(0, 16)} UTC`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
