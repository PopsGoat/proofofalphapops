// Remplit la section des deploiements du README a partir de deployments/*.json.
const fs = require("fs");
const ex = "https://stellar.expert/explorer/testnet";
const c = (id) => `[\`${id}\`](${ex}/contract/${id})`;
const tx = (h) => `[\`${h.slice(0, 8)}…${h.slice(-8)}\`](${ex}/tx/${h})`;
const pct = (bps) => (Number(bps) / 100).toFixed(2) + " %";
let md = "## Testnet deployments\n\n";
const demo = fs.existsSync("deployments/demo.json") && require("../deployments/demo.json");
if (demo) {
  md += `**One-command demo** (\`npm run demo\`, ${demo.date.slice(0, 10)}):\n\n`;
  md += `- Registry: ${c(demo.registry)}\n- Verifier (performance circuit): ${c(demo.verifier)}\n- Demo oracle: ${c(demo.oracle)}\n- Trader: \`${demo.trader}\`\n`;
  md += `- 16 commitments, then **verified claim** (return >= ${pct(demo.claim.rmin_bps)}, max drawdown <= ${pct(demo.claim.ddmax_bps)}, Sharpe per period >= ${(demo.claim.sharpe_x100 / 100).toFixed(2)}, commitments 0 to 15): ${tx(demo.claim_tx)}\n`;
  md += `- Same proof with the return overstated by 0.01 %: rejected (\`${demo.negative_test}\`, InvalidProof)\n`;
  if (demo.copier) md += `- Copier \`${demo.copier}\` mirrored the same 16 commitments at the same prices, then replayed the trader's proof: rejected (\`${demo.copier_test}\`, InvalidProof)\n`;
  md += "\n";
}
const live = fs.existsSync("deployments/live-reflector.json") && require("../deployments/live-reflector.json");
if (live) {
  md += `**Live session with the Reflector oracle** (\`scripts/live_reflector.sh\`, ${live.date.slice(0, 10)}): 16 periods of ${live.epoch_secs / 60} minutes on real XLM/USD prices from Reflector's CEX & DEX feed (${c(live.oracle_id)}), momentum strategy.\n\n`;
  md += `- Registry: ${c(live.registry)}\n- Trader: \`${live.trader}\`\n`;
  if (live.result === "claim_verified") {
    md += `- **Verified claim** (return >= ${pct(live.claim.rmin_bps)}, max drawdown <= ${pct(live.claim.ddmax_bps)}${Number(live.claim.sharpe_x100) > 0 ? `, Sharpe per period >= ${(live.claim.sharpe_x100 / 100).toFixed(2)}` : ""}): ${tx(live.claim_tx)}\n`;
    if (Number(live.claim.rmin_bps) < 0) md += `- The strategy lost money on this window, and the claim says so: a losing record can be proven honestly, but never certified as profitable.\n`;
  } else {
    const rp = live.real_performance;
    md += `- 16 commitments on real prices, registration ${tx(live.register_tx)}, last commitment ${tx(live.commit_txs[live.commit_txs.length - 1])}\n`;
    md += `- The strategy lost money on this window${rp ? ` (return ${pct(rp.return_bps)}, max drawdown ${pct(rp.max_drawdown_bps)})` : ""}, so the circuit refused to prove even "return >= 0 %". That is the point: a losing trader cannot get a profitable claim certified.\n`;
  }
  md += "\n";
}
const bots = fs.existsSync("deployments/bots.json") && require("../deployments/bots.json");
if (bots) {
  md += `**Frozen deployment for the four live bots** (\`npm run bots\`, ${bots.deployed_at.slice(0, 10)}, never redeployed): Reflector testnet oracle (${c(bots.oracle_id)}), XLM, BTC and ETH, ${bots.epoch_secs / 60}-minute periods.\n\n`;
  md += `- Registry: ${c(bots.registry)}\n- Verifier: ${c(bots.verifier)}\n`;
  for (const t of bots.traders || []) md += `- Bot \`${t.name}\`: \`${t.address}\`${t.seed ? ` (seed ${t.seed})` : ""}\n`;
  md += `- Live state: \`npm run bots:status\`, or the leaderboard page (\`web/leaderboard.html\`).\n\n`;
}
md += "Every transaction hash (registration, each commitment, each claim) is in `deployments/`.\n";
const r = fs.readFileSync("README.md", "utf8");
const out = r.replace(/<!-- deployments:start -->[\s\S]*<!-- deployments:end -->/, `<!-- deployments:start -->\n${md}<!-- deployments:end -->`);
fs.writeFileSync("README.md", out);
console.log("README : section des deploiements mise a jour");
