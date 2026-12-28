// Meme lecture que la page de classement, dans le terminal.
// Usage : node scripts/leaderboard_check.js [registry]   (par defaut : deployments/bots.json)
const S = require("@stellar/stellar-sdk");
const { makeReader, diffTrader } = require("../web/reader.js");
(async () => {
  const bots = require("../deployments/bots.json");
  const registry = process.argv[2] ?? bots.registry;
  const names = Object.fromEntries((bots.traders || []).map((t) => [t.address, t.name]));
  const t0 = Date.now();
  let total = 0;
  const rows = await makeReader(S).leaderboard(registry, names, { onProgress: (d, n) => { total = n; } });
  console.log(`Registre ${registry} : ${rows.length} traders, ${total} declarations lues en direct en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  // Comparaison avec le snapshot que la page affiche d'abord (un hash absent du RPC est repris du snapshot)
  const snap = require("../web/snapshot.json");
  if (snap.registry === registry) {
    const diffs = [];
    let fromSnap = 0;
    for (const r of rows) {
      const t = snap.traders.find((x) => x.address === r.address);
      diffs.push(...diffTrader(r.name || r.address, r, t));
      if (t) r.claims.forEach((c, k) => { if (!c.tx && t.claims[k] && Number(t.claims[k].from) === Number(c.from)) { c.tx = t.claims[k].tx; fromSnap++; } });
    }
    console.log(`Comparaison avec le snapshot du ${snap.generated_at} : ${diffs.length ? diffs.join("; ") : "identique"} ; ${fromSnap} hash repris du snapshot (plus renvoyes par le RPC)`);
  }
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
