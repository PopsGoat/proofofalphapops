// ProofOfAlpha - outil du trader : prepare une declaration et sa preuve.
// Lit les prix et les accumulateurs stockes par le registre (testnet), reprend
// les positions et sels secrets du trader, calcule rendement et drawdown, puis
// genere la preuve Groth16 au format du contrat.
//
// Usage : node scripts/prove.js --registry <id> --trader <adresse> --secret <fichier>
//         [--from 0] [--capital 2000000000] [--network testnet] [--out build/claim]
//         [--rmin <pb>] [--ddmax <pb>] [--sharpe <x100>]   (par defaut : les meilleures valeurs vraies)
//         rmin peut etre negatif (perte) ; --rmin -10000 = aucune contrainte de rendement.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const snarkjs = require("snarkjs");
const { stats, circuitInput, N } = require("./lib/perf");
const { hasher } = require("./lib/chain");

const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? process.argv[i + 1] : def;
};
const registry = arg("registry");
const trader = arg("trader");
const secretFile = arg("secret", ".trader/positions.json");
const from = Number(arg("from", "0"));
const capital = BigInt(arg("capital", "2000000000"));
const network = arg("network", "testnet");
const source = arg("source", trader);
const out = arg("out", "build/claim");
if (!registry || !trader) throw new Error("--registry et --trader sont obligatoires");

const root = path.join(__dirname, "..");
const WASM = path.join(root, "artifacts/performance.wasm");
const ZKEY = path.join(root, "artifacts/performance_final.zkey");

function invoke(...args) {
  const res = execFileSync("stellar", ["contract", "invoke", "--id", registry, "--source-account", source,
    "--network", network, "--send=no", "--", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").pop();
  return JSON.parse(res);
}

function readCommit(index) {
  const c = invoke("get_commit", "--trader", trader, "--index", String(index));
  if (!c) throw new Error(`engagement ${index} absent du registre`);
  return c;
}

const be32 = (dec) => BigInt(dec).toString(16).padStart(64, "0");
const g1 = (p) => be32(p[0]) + be32(p[1]);
const g2 = (p) => be32(p[0][1]) + be32(p[0][0]) + be32(p[1][1]) + be32(p[1][0]);

(async () => {
  const secret = JSON.parse(fs.readFileSync(secretFile, "utf8")).slice(from, from + N);
  if (secret.length !== N) throw new Error(`il faut ${N} engagements a partir de ${from}, le fichier en a ${secret.length}`);

  console.log(`Lecture des engagements ${from} a ${from + N - 1} sur le registre...`);
  const onchain = [];
  for (let i = from; i < from + N; i++) onchain.push(readCommit(i));
  onchain.forEach((c, i) => {
    if (String(c.commitment) !== String(secret[i].commitment)) throw new Error(`engagement ${from + i} : le fichier secret ne correspond pas au registre`);
  });
  const prices = onchain.map((c) => c.prices.map(BigInt)); // prix par lot des 3 actifs
  const h = await hasher();
  let accStart;
  if (from === 0) {
    // acc_0 = Poseidon(trader_id) : calcule ici et compare a celui du contrat
    accStart = h.initialAcc(trader);
    const [, acc0Chain] = invoke("trader_seed", "--trader", trader);
    if (String(acc0Chain) !== accStart.toString()) throw new Error("acc_0 calcule hors chaine different de celui du registre");
  } else {
    accStart = BigInt(readCommit(from - 1).acc);
  }
  const accEnd = BigInt(onchain[N - 1].acc);
  // Controle : la chaine recalculee avec les secrets du trader redonne l'accumulateur stocke
  let a = accStart;
  secret.forEach((x, i) => (a = h.nextAcc(a, BigInt(x.commitment), prices[i])));
  if (a !== accEnd) throw new Error("la chaine recalculee ne correspond pas a l'accumulateur du registre");

  const s = stats(secret, prices, capital);
  if (!s.levOk) throw new Error("exposition superieure au capital : choisis un capital plus grand");
  const best = s.retBps < -10000n ? -10000n : s.retBps;
  const rmin = BigInt(arg("rmin", best.toString()));
  const ddmax = BigInt(arg("ddmax", s.maxDdBps.toString()));
  const sharpe = BigInt(arg("sharpe", s.sharpeX100.toString()));
  console.log(`Performance reelle : rendement ${Number(s.retBps) / 100} %, drawdown max ${Number(s.maxDdBps) / 100} %, Sharpe par periode ${Number(s.sharpeX100) / 100}`);
  console.log(`Declaration prouvee : rendement >= ${Number(rmin) / 100} %, drawdown <= ${Number(ddmax) / 100} %, Sharpe >= ${Number(sharpe) / 100}, capital ${capital}`);

  const input = circuitInput({ steps: secret, prices, accStart, accEnd, capital, rminBps: rmin, ddmaxBps: ddmax, sharpeX100: sharpe });
  console.log("Generation de la preuve Groth16 (quelques secondes)...");
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM, ZKEY);
  const vkey = JSON.parse(fs.readFileSync(path.join(root, "artifacts/performance_vk.json"), "utf8"));
  if (!(await snarkjs.groth16.verify(vkey, publicSignals, proof))) throw new Error("preuve invalide hors chaine");

  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "proof.json"), JSON.stringify({ a: g1(proof.pi_a), b: g2(proof.pi_b), c: g1(proof.pi_c) }) + "\n");
  fs.writeFileSync(path.join(out, "claim.json"), JSON.stringify({
    from, capital: capital.toString(), rmin_bps: rmin.toString(), ddmax_bps: ddmax.toString(), sharpe_x100: sharpe.toString(),
    real_return_bps: s.retBps.toString(), real_maxdd_bps: s.maxDdBps.toString(), real_sharpe_x100: s.sharpeX100.toString(),
  }, null, 2) + "\n");
  console.log(`Preuve verifiee hors chaine, ecrite dans ${out}/proof.json`);
  if (globalThis.curve_bn128) await globalThis.curve_bn128.terminate();
  process.exit(0);
})().catch((e) => { console.error("ERREUR :", e.message); process.exit(1); });
