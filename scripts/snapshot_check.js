// Verifie la forme de web/snapshot.json (hors ligne, utilise par la CI).
// Usage : npm run snapshot_check
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const file = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, "web/snapshot.json");
const errors = [];
const fail = (m) => errors.push(m);
const isG = (s) => typeof s === "string" && /^G[A-Z2-7]{55}$/.test(s);
const isC = (s) => typeof s === "string" && /^C[A-Z2-7]{55}$/.test(s);
const isTx = (s) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const isInt = (n) => Number.isInteger(n);
const isDec = (s) => typeof s === "string" && /^-?[0-9]+$/.test(s);

if (!fs.existsSync(file)) { console.error("web/snapshot.json absent : lancer npm run snapshot"); process.exit(1); }
let s;
try { s = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { console.error("JSON invalide : " + e.message); process.exit(1); }

if (s.schema !== 2) fail("schema doit valoir 2");
const History = require("../web/history.js");
if (typeof s.generated_at !== "string" || Number.isNaN(Date.parse(s.generated_at)) || !s.generated_at.endsWith("Z")) fail("generated_at doit etre une date ISO en UTC");
if (s.network !== "testnet") fail("network doit valoir testnet");
if (s.read_only !== true) fail("read_only doit valoir true");
const bots = require("../deployments/bots.json");
if (s.registry !== bots.registry) fail(`registry ${s.registry} different du registre fige ${bots.registry}`);
if (s.verifier !== bots.verifier) fail("verifier different de deployments/bots.json");
if (!isC(s.oracle_id)) fail("oracle_id invalide");
if (!isInt(s.epoch_secs) || s.epoch_secs <= 0) fail("epoch_secs invalide");
if (!Array.isArray(s.assets) || s.assets.length !== 3) fail("assets doit lister 3 actifs");

function checkTrader(t, label, nAssets) {
  if (!isG(t.address)) fail(`${label} : adresse invalide`);
  if (!isInt(t.commitments) || t.commitments < 0) fail(`${label} : commitments invalide`);
  if (!Array.isArray(t.commits) || t.commits.length !== t.commitments) fail(`${label} : commits doit contenir ${t.commitments} entrees`);
  (t.commits || []).forEach((c, i) => {
    if (c.index !== i || !isInt(c.price_time) || !isDec(c.commitment) || !Array.isArray(c.prices) || c.prices.length !== nAssets || !c.prices.every(isDec))
      fail(`${label} : engagement ${i} mal forme`);
  });
  if (!Array.isArray(t.claims) || t.claims.length !== t.claims_count) fail(`${label} : claims_count incoherent`);
  (t.claims || []).forEach((c, i) => {
    if (c.index !== i || !isInt(c.from) || c.to !== c.from + 15 || c.to >= t.commitments) fail(`${label} : fenetre de la declaration ${i} invalide`);
    if (!isInt(c.rmin_bps) || !isInt(c.ddmax_bps) || !isInt(c.sharpe_x100) || !isDec(c.capital) || !isInt(c.ledger) || !isInt(c.verified_at))
      fail(`${label} : champs numeriques de la declaration ${i} invalides`);
    if (!isTx(c.tx)) fail(`${label} : hash de transaction de la declaration ${i} absent ou invalide`);
  });
  const last = t.claims && t.claims[t.claims.length - 1];
  if (JSON.stringify(t.last_claim || null) !== JSON.stringify(last || null)) fail(`${label} : last_claim doit etre la derniere declaration`);
  if (typeof t.seed_ok !== "boolean") fail(`${label} : seed_ok manquant`);
  // Le resume d'historique doit etre exactement celui recalcule depuis les declarations du snapshot
  const expected = History.summarize(t.claims || [], t.commitments);
  if (JSON.stringify(t.history) !== JSON.stringify(expected)) fail(`${label} : history different du recalcul a partir des declarations`);
  const h = t.history || {};
  if (h.windows !== (t.claims || []).length || h.positive + h.bounded_loss + h.drawdown_only + h.non_negative !== h.windows) fail(`${label} : comptes de fenetres incoherents`);
  if (!h.coverage || h.coverage.covered > h.coverage.total || h.coverage.total !== t.commitments) fail(`${label} : couverture incoherente`);
}

if (!Array.isArray(s.traders) || s.traders.length === 0) fail("traders vide");
else s.traders.forEach((t) => checkTrader(t, t.name || t.address, s.assets.length));
const known = new Set((bots.traders || []).map((t) => t.address));
for (const t of s.traders || []) if (!known.has(t.address)) fail(`${t.address} n'est pas un bot de deployments/bots.json`);

if (s.demo) {
  if (!isC(s.demo.registry)) fail("demo.registry invalide");
  checkTrader(s.demo, "demo", (s.demo.assets || []).length);
  const demoFile = path.join(ROOT, "deployments/demo.json");
  if (fs.existsSync(demoFile) && require(demoFile).registry !== s.demo.registry)
    console.log("Note : deployments/demo.json pointe vers une demo plus recente que le snapshot (relancer npm run snapshot pour l'inclure).");
}

if (errors.length) { console.error("snapshot invalide :\n- " + errors.join("\n- ")); process.exit(1); }
const claims = s.traders.reduce((n, t) => n + t.claims.length, 0);
console.log(`OK : web/snapshot.json du ${s.generated_at}, ${s.traders.length} traders, ${claims} declarations avec leur hash de transaction${s.demo ? ", demo incluse" : ""}, resume d'historique recalcule et identique.`);
