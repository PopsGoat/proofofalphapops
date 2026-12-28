// Verifie en ligne de commande que la page web sait lire le registre du testnet.
// Usage : node scripts/web_check.js [registry] [trader]   (par defaut : deployments/demo.json)
(async () => {
  const S = require("@stellar/stellar-sdk");
  const { makeReader } = require("../web/reader.js");
  const demo = require("../deployments/demo.json");
  const registry = process.argv[2] ?? demo.registry;
  const trader = process.argv[3] ?? demo.trader;
  const r = makeReader(S);
  const t0 = Date.now();
  const p = await r.profile(registry, trader);
  const tProfile = Date.now() - t0;
  if (!p) throw new Error("trader non inscrit");
  console.log(`Chaine ancree sur l'adresse du trader : ${p.seedOk ? "oui" : "NON"}`);
  console.log(`Trader inscrit, ${p.trader.count} engagements, ${p.trader.claims} declaration(s), periode ${p.epochSecs} s`);
  p.claims.forEach((c, i) => console.log(`Declaration ${i} : engagements ${c.from}-${c.to}, rendement >= ${c.rmin_bps / 100} %, drawdown <= ${c.ddmax_bps / 100} %, Sharpe >= ${c.sharpe_x100 / 100}`));
  console.log("Actifs :", p.assets.map((a) => a.name).join(", "));
  console.log("Premiers prix :", p.commits[0].prices.join(", "), " derniers :", p.commits[p.commits.length - 1].prices.join(", "));
  const txs = await r.claimTxMap(registry);
  for (const c of p.claims) console.log(`Transaction de la declaration (ledger ${c.ledger}) :`, txs.get(`${trader}:${Number(c.from)}`) ?? "introuvable en direct (plus de ~7 jours) : voir web/snapshot.json");
  console.log(`Lecture live du profil : ${p.commits.length + p.claims.length} lectures en ${(tProfile / 1000).toFixed(1)} s`);
  // Comparaison avec le snapshot affiche d'abord par la page
  const snap = require("../web/snapshot.json");
  const saved = snap.registry === registry ? snap.traders.find((t) => t.address === trader) : snap.demo && snap.demo.registry === registry && snap.demo.address === trader ? snap.demo : null;
  if (saved) {
    const claims = p.claims.map((c) => ({ ...c, tx: txs.get(`${trader}:${Number(c.from)}`) || null }));
    const d = require("../web/reader.js").diffTrader("trader", { commitments: Number(p.trader.count), claims }, saved);
    console.log(`Comparaison avec le snapshot du ${snap.generated_at} : ${d.length ? d.join("; ") : "identique"}`);
  } else console.log("Ce trader n'est pas dans le snapshot (la page le lit seulement en direct).");
  // Resume d'historique affiche par la page (calcule a partir des seules declarations verifiees)
  const h = require("../web/history.js").summarize(p.claims, Number(p.trader.count));
  console.log(`Resume : ${h.windows} fenetre(s) verifiee(s), rendement positif ${h.positive}, perte bornee ${h.bounded_loss}, pire drawdown d'une fenetre ${h.worst_window_drawdown_bps === null ? "-" : h.worst_window_drawdown_bps / 100 + " %"}`);
  console.log(`Couverture : ${h.coverage.covered} / ${h.coverage.total} engagements (${h.coverage.pct.toFixed(1)} %) ; cumul prouve : ${h.proven_return.shown ? ">= " + h.proven_return.bps / 100 + " %" : "masque"}`);
})().catch((e) => { console.error("ERREUR :", e.message); process.exit(1); });
