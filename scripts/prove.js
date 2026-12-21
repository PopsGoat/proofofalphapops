// ProofOfAlpha - outil du trader : prepare une declaration et sa preuve.
// Lit les prix et les accumulateurs stockes par le registre (testnet), reprend
// les positions et sels secrets du trader, calcule rendement, drawdown et Sharpe,
// puis genere la preuve Groth16 au format du contrat.
//
// Usage : node scripts/prove.js --registry <id> --trader <adresse> --secret <fichier>
//         [--from 0] [--capital 2000000000] [--network testnet] [--out build/claim]
//         [--rmin <pb>] [--ddmax <pb>] [--sharpe <x100>]   (par defaut : les meilleures valeurs vraies)
//         rmin peut etre negatif (perte) ; --rmin -10000 = aucune contrainte de rendement.
const fs = require("fs");
const path = require("path");
const { client, prepareClaim, shutdown } = require("./lib/prover");

const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? process.argv[i + 1] : def;
};
const opt = (name) => (arg(name) === undefined ? undefined : BigInt(arg(name)));
const registry = arg("registry");
const trader = arg("trader");
const secretFile = arg("secret", ".trader/positions.json");
const from = Number(arg("from", "0"));
const capital = BigInt(arg("capital", "2000000000"));
const network = arg("network", "testnet");
const source = arg("source", trader);
const out = arg("out", "build/claim");
if (!registry || !trader) throw new Error("--registry et --trader sont obligatoires");

(async () => {
  const reg = client({ contract: registry, source, network });
  const secretSteps = JSON.parse(fs.readFileSync(secretFile, "utf8"));
  console.log(`Lecture des engagements ${from} a ${from + 15} sur le registre...`);
  const r = await prepareClaim({ reg, trader, secretSteps, from, capital, rmin: opt("rmin"), ddmax: opt("ddmax"), sharpe: opt("sharpe") });
  const s = r.stats, c = r.claim;
  console.log(`Performance reelle : rendement ${Number(s.retBps) / 100} %, drawdown max ${Number(s.maxDdBps) / 100} %, Sharpe par periode ${Number(s.sharpeX100) / 100}`);
  console.log(`Declaration prouvee : rendement >= ${Number(c.rmin) / 100} %, drawdown <= ${Number(c.ddmax) / 100} %, Sharpe >= ${Number(c.sharpe) / 100}, capital ${capital}`);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "proof.json"), JSON.stringify(r.proof) + "\n");
  fs.writeFileSync(path.join(out, "claim.json"), JSON.stringify({
    from, capital: capital.toString(), rmin_bps: c.rmin.toString(), ddmax_bps: c.ddmax.toString(), sharpe_x100: c.sharpe.toString(),
    real_return_bps: s.retBps.toString(), real_maxdd_bps: s.maxDdBps.toString(), real_sharpe_x100: s.sharpeX100.toString(),
  }, null, 2) + "\n");
  console.log(`Preuve generee en ${(r.proveMs / 1000).toFixed(1)} s et verifiee hors chaine, ecrite dans ${out}/proof.json`);
  await shutdown();
  process.exit(0);
})().catch(async (e) => { console.error("ERREUR :", e.message); await shutdown(); process.exit(1); });
