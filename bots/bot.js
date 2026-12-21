// ProofOfAlpha - trader simule persistant (testnet, oracle Reflector, XLM/BTC/ETH).
//
// Usage : node bots/bot.js <momentum|meanrev|buyhold|random>
//
// - un compte testnet par bot (alias stellar poa-bot-<nom>, finance par friendbot) ;
// - un engagement par periode du registre, jamais deux dans la meme periode ;
// - secrets (positions, sels) dans .trader/<nom>/ avec sauvegardes dans .trader/<nom>/backup/
//   (et dans $BOTS_BACKUP_DIR si defini) ;
// - apres chaque fenetre complete de 16 engagements (fenetres non chevauchantes), tente la
//   declaration la plus forte prouvable, sinon un drawdown seul ;
// - reprend apres un redemarrage : l'etat est relu dans le registre ;
// - journal dans logs/<nom>.log, etat dans bots/status/<nom>.json.
const fs = require("fs");
const path = require("path");
const { client, stellar, prepareClaim, sleep, ROOT } = require("../scripts/lib/prover");
const { hasher, randomSalt } = require("../scripts/lib/chain");
const { STRATEGIES, SIZES, mulberry32 } = require("./strategies");

const NAME = process.argv[2];
if (!STRATEGIES[NAME]) { console.error("strategie inconnue : " + NAME); process.exit(1); }
const DEP = JSON.parse(fs.readFileSync(path.join(ROOT, "deployments/bots.json"), "utf8"));
const NETWORK = DEP.network || "testnet";
const KEY = `poa-bot-${NAME}`;
const CAPITAL = BigInt(DEP.capital);
const WINDOW = 16;
const SEED = { momentum: 0, meanrev: 0, buyhold: 0, random: 20261221 }[NAME];

const DIR = path.join(ROOT, ".trader", NAME);
const SECRET = path.join(DIR, "positions.json");
const LOG = path.join(ROOT, "logs", `${NAME}.log`);
const STATUS = path.join(ROOT, "bots", "status", `${NAME}.json`);
fs.mkdirSync(path.join(DIR, "backup"), { recursive: true });
fs.mkdirSync(path.dirname(LOG), { recursive: true });
fs.mkdirSync(path.dirname(STATUS), { recursive: true });

function log(msg) {
  const line = `[${new Date().toISOString().replace("T", " ").slice(0, 19)} UTC] ${msg}`;
  fs.appendFileSync(LOG, line + "\n");
  console.log(line);
}
const loadSecrets = () => (fs.existsSync(SECRET) ? JSON.parse(fs.readFileSync(SECRET, "utf8")) : []);
function saveSecrets(list) {
  const tmp = SECRET + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1));
  fs.renameSync(tmp, SECRET);
}
function backup(list) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.writeFileSync(path.join(DIR, "backup", `positions-${stamp}.json`), JSON.stringify(list));
  const files = fs.readdirSync(path.join(DIR, "backup")).sort();
  files.slice(0, Math.max(0, files.length - 20)).forEach((f) => fs.unlinkSync(path.join(DIR, "backup", f)));
  if (process.env.BOTS_BACKUP_DIR) {
    const d = path.join(process.env.BOTS_BACKUP_DIR, NAME);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "positions.json"), JSON.stringify(list));
  }
}
let status = { name: NAME, strategy: NAME, seed: SEED, pid: process.pid, started_at: new Date().toISOString() };
function writeStatus(patch) {
  status = { ...status, ...patch, updated_at: new Date().toISOString() };
  fs.writeFileSync(STATUS, JSON.stringify(status, null, 2));
}

async function ensureAccount() {
  let r = await stellar(["keys", "address", KEY], { retries: 0 });
  if (!r.ok) {
    r = await stellar(["keys", "generate", KEY, "--network", NETWORK, "--fund"]);
    if (!r.ok) throw new Error("creation du compte : " + r.stderr.trim());
    log(`compte ${KEY} cree et finance par friendbot`);
    r = await stellar(["keys", "address", KEY], { retries: 0 });
  }
  return r.stdout.trim();
}

async function lotPrices(oracle) {
  const out = [];
  for (const a of DEP.assets) {
    const p = await oracle.view("lastprice", "--asset", JSON.stringify({ Other: a.symbol }));
    if (!p) throw new Error(`pas de prix ${a.symbol}`);
    out.push(BigInt(p.price) / 10n ** BigInt(a.shift));
  }
  return out;
}

async function main() {
  const addr = await ensureAccount();
  const reg = client({ contract: DEP.registry, source: KEY, network: NETWORK });
  const oracle = client({ contract: DEP.oracle_id, source: KEY, network: NETWORK });
  const h = await hasher();
  log(`demarrage : strategie ${NAME}, adresse ${addr}, registre ${DEP.registry}${SEED ? `, graine ${SEED}` : ""}`);
  writeStatus({ address: addr, registry: DEP.registry });

  let t = await reg.view("trader", "--trader", addr);
  if (!t) {
    // Un compte tout juste finance par friendbot peut ne pas etre encore visible du RPC : on reessaie.
    let r;
    for (let n = 1; n <= 6; n++) {
      r = await reg.send("register", "--trader", addr);
      if (r.ok || r.contractError === "1") break;
      log(`inscription refusee (essai ${n}) : ${(r.stderr || r.stdout).trim().split("\n").filter(Boolean).slice(-3).join(" | ").slice(0, 300)}`);
      await new Promise((res) => setTimeout(res, 15000 * n));
    }
    if (!r.ok && r.contractError !== "1") throw new Error("inscription impossible apres 6 essais");
    log(`inscrit (transaction ${r.txHash || "deja inscrit"})`);
    t = await reg.view("trader", "--trader", addr);
  }
  const epochSecs = Number(await reg.view("epoch_secs"));
  const start = Number(t.start);

  // Reprise : on aligne les secrets sur le registre
  let secrets = loadSecrets();
  const count = Number(t.count);
  const pending = secrets.filter((s) => s.index >= count);
  if (pending.length) {
    // un engagement prepare mais peut-etre envoye juste avant l'arret
    log(`reprise : ${pending.length} engagement(s) prepare(s) non enregistre(s) abandonne(s)`);
    secrets = secrets.filter((s) => s.index < count);
  }
  for (let i = 0; i < count; i++) {
    const c = await reg.view("get_commit", "--trader", addr, "--index", String(i));
    const s = secrets.find((x) => x.index === i);
    if (!s || String(s.commitment) !== String(c.commitment)) {
      log(`ATTENTION : secret manquant ou different pour l'engagement ${i} (fenetre impossible a prouver)`);
      if (!s) secrets.push({ index: i, missing: true, commitment: String(c.commitment) });
    }
  }
  secrets.sort((a, b) => a.index - b.index);
  saveSecrets(secrets);
  const rng = mulberry32(SEED || 1);
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) rng(); // garde la meme suite aleatoire apres reprise
  const claimsDone = Number(t.claims);
  writeStatus({ commitments: count, claims: claimsDone, epoch_secs: epochSecs, start });

  // Historique des prix par lot deja enregistres (pour les strategies)
  const hist = [[], [], []];
  for (let i = 0; i < count; i++) {
    const c = await reg.view("get_commit", "--trader", addr, "--index", String(i));
    c.prices.forEach((p, k) => hist[k].push(BigInt(p)));
  }
  let lastEpoch = count > 0 ? Number(t.last_epoch) : -1;

  for (;;) {
    const now = Math.floor(Date.now() / 1000);
    const epoch = Math.floor((now - start) / epochSecs);
    if (epoch <= lastEpoch) {
      const next = start + (lastEpoch + 1) * epochSecs + 20;
      writeStatus({ next_commit_at: new Date(next * 1000).toISOString(), state: "attente" });
      await sleep(Math.max(5, next - now) * 1000);
      continue;
    }
    try {
      const px = await lotPrices(oracle);
      const view = hist.map((h0, k) => [...h0, px[k]]);
      const positions = STRATEGIES[NAME](view, { rng });
      positions.forEach((p, k) => { if (Math.abs(p) > SIZES[k]) throw new Error("taille hors limite"); });
      secrets = loadSecrets();
      const index = secrets.length;
      const salt = randomSalt();
      const commitment = h.commitment(positions, salt);
      secrets.push({ index, epoch, positions, salt: salt.toString(), commitment: commitment.toString() });
      saveSecrets(secrets); // sauve AVANT l'envoi : jamais d'engagement sans son secret
      const r = await reg.send("commit", "--trader", addr, "--commitment", commitment.toString());
      if (!r.ok) {
        secrets.pop(); saveSecrets(secrets);
        if (r.contractError === "3") { lastEpoch = epoch; log(`periode ${epoch} deja engagee, attente`); continue; }
        if (r.contractError === "6") { log(`prix Reflector trop ancien en periode ${epoch}, nouvel essai dans 60 s`); await sleep(60000); continue; }
        throw new Error("commit : " + (r.stderr || r.stdout).trim().split("\n").filter(Boolean).slice(-3).join(" | ").slice(0, 300));
      }
      const rec = await reg.view("get_commit", "--trader", addr, "--index", String(index));
      rec.prices.forEach((p, k) => hist[k].push(BigInt(p)));
      lastEpoch = epoch;
      backup(secrets);
      const n = index + 1;
      log(`periode ${epoch} : engagement ${index} envoye (positions secretes), transaction ${r.txHash}`);
      writeStatus({ commitments: n, last_commit_tx: r.txHash, last_commit_at: new Date().toISOString(), state: "engage" });

      if (n % WINDOW === 0) await tryClaim(reg, addr, secrets, n - WINDOW);
    } catch (e) {
      log(`erreur : ${e.message} ; nouvel essai dans 30 s`);
      writeStatus({ state: "erreur", last_error: e.message });
      await sleep(30000);
    }
  }
}

async function tryClaim(reg, addr, secrets, from) {
  if (secrets.slice(from, from + WINDOW).some((s) => s.missing)) {
    log(`fenetre ${from}-${from + 15} : secrets incomplets, pas de declaration possible`);
    return;
  }
  const attempts = [
    { label: "declaration la plus forte", opts: {} },
    { label: "drawdown seul", opts: { rmin: -10000n, sharpe: 0n } },
  ];
  for (const a of attempts) {
    try {
      const p = await prepareClaim({ reg, trader: addr, secretSteps: secrets, from, capital: CAPITAL, ...a.opts });
      const s = p.stats, c = p.claim;
      log(`fenetre ${from}-${from + 15} : reel rendement ${Number(s.retBps) / 100} %, drawdown ${Number(s.maxDdBps) / 100} %, Sharpe ${Number(s.sharpeX100) / 100} ; preuve en ${(p.proveMs / 1000).toFixed(1)} s`);
      const r = await reg.send("verify_claim", "--trader", addr, "--from", String(from), "--capital", CAPITAL.toString(),
        "--rmin_bps", c.rmin.toString(), "--ddmax_bps", c.ddmax.toString(), "--sharpe_x100", c.sharpe.toString(),
        "--proof", JSON.stringify(p.proof));
      if (!r.ok) throw new Error("verify_claim : " + (r.contractError ? `Error(Contract, #${r.contractError})` : (r.stderr || r.stdout).trim().split("\n").pop()));
      log(`fenetre ${from}-${from + 15} : ${a.label} verifiee on-chain (rendement >= ${Number(c.rmin) / 100} %, drawdown <= ${Number(c.ddmax) / 100} %, Sharpe >= ${Number(c.sharpe) / 100}), transaction ${r.txHash}`);
      if (s.retBps <= 0n) log(`fenetre ${from}-${from + 15} : aucun rendement positif prouvable (rendement reel ${Number(s.retBps) / 100} %)`);
      writeStatus({ claims: (status.claims || 0) + 1, last_claim: { from, to: from + 15, rmin_bps: c.rmin.toString(), ddmax_bps: c.ddmax.toString(), sharpe_x100: c.sharpe.toString(), tx: r.txHash } });
      return;
    } catch (e) {
      log(`fenetre ${from}-${from + 15} : ${a.label} impossible : ${e.message}`);
    }
  }
}

// Une erreur inattendue ne tue pas le bot : il note l'erreur et reprend depuis le registre une minute plus tard.
(async function forever() {
  for (;;) {
    try { await main(); return; } catch (e) { log(`erreur : ${e.message} ; reprise dans 60 s`); }
    await new Promise((res) => setTimeout(res, 60000));
  }
})();
