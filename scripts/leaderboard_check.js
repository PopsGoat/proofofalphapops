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
  for (const [i, r] of rows.entries()) {
    const c = r.lastClaim;
    console.log(`${i + 1}. ${(r.name || r.address).padEnd(9)} engagements ${String(r.commitments).padStart(2)}  chaine ancree ${r.seedOk ? "oui" : "NON"}  ${r.badge.text}` +
      (c ? ` (fenetre ${c.from}-${c.to}, rendement >= ${Number(c.rmin_bps) / 100} %, drawdown <= ${Number(c.ddmax_bps) / 100} %, tx ${c.tx})` : "") +
      `  prochaine periode ${new Date(r.nextCommit * 1000).toISOString().slice(0, 16)} UTC`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
