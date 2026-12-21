// Fonctions partagees par scripts/prove.js et les bots : lecture du registre (stellar CLI),
// controle de la chaine et generation d'une preuve au format du contrat.
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const snarkjs = require("snarkjs");
const { hasher } = require("./chain");
const { stats, circuitInput, N } = require("./perf");

const ROOT = path.join(__dirname, "..", "..");
const WASM = path.join(ROOT, "artifacts/performance.wasm");
const ZKEY = path.join(ROOT, "artifacts/performance_final.zkey");
const VKEY = path.join(ROOT, "artifacts/performance_vk.json");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Lance la CLI Stellar ; reessaie sur les erreurs reseau (pas sur les erreurs du contrat).
function stellar(args, { retries = 4 } = {}) {
  return new Promise((resolve) => {
    const attempt = (n) => {
      execFile("stellar", args, { encoding: "utf8", maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
        const out = { ok: !err, stdout: stdout || "", stderr: stderr || "" };
        const text = out.stdout + out.stderr;
        out.contractError = (text.match(/Error\(Contract, #(\d+)\)/) || [])[1];
        out.txHash = (text.match(/Signing transaction: ([0-9a-f]{64})/) || [])[1];
        const network = !out.ok && !out.contractError &&
          /(timed out|timeout|connection|network|ECONN|503|502|429|Networking|transport|dns|resolve|queue full|retry later)/i.test(text);
        if (network && n < retries) return setTimeout(() => attempt(n + 1), 5000 * (n + 1));
        resolve(out);
      });
    };
    attempt(0);
  });
}

function client({ contract, source, network = "testnet" }) {
  const base = (send) => ["contract", "invoke", "--id", contract, "--source-account", source, "--network", network, `--send=${send ? "yes" : "no"}`, "--"];
  return {
    async view(...args) {
      const r = await stellar([...base(false), ...args]);
      if (!r.ok) throw new Error(`lecture ${args[0]} : ${(r.stderr || r.stdout).trim().split("\n").pop()}`);
      return JSON.parse(r.stdout.trim().split("\n").pop());
    },
    async send(...args) {
      return stellar([...base(true), ...args]);
    },
  };
}

const be32 = (dec) => BigInt(dec).toString(16).padStart(64, "0");
const g1 = (p) => be32(p[0]) + be32(p[1]);
const g2 = (p) => be32(p[0][1]) + be32(p[0][0]) + be32(p[1][1]) + be32(p[1][0]);

// Prepare une declaration sur les engagements from..from+15. Par defaut, la plus forte
// declaration vraie : rendement arrondi vers le bas, drawdown vers le haut, Sharpe vers le bas.
async function prepareClaim({ reg, trader, secretSteps, from, capital, rmin, ddmax, sharpe }) {
  const secret = secretSteps.slice(from, from + N);
  if (secret.length !== N) throw new Error(`il faut ${N} engagements a partir de ${from}, les secrets en ont ${secret.length}`);
  const onchain = [];
  for (let i = from; i < from + N; i++) {
    const c = await reg.view("get_commit", "--trader", trader, "--index", String(i));
    if (!c) throw new Error(`engagement ${i} absent du registre`);
    onchain.push(c);
  }
  onchain.forEach((c, i) => {
    if (String(c.commitment) !== String(secret[i].commitment)) throw new Error(`engagement ${from + i} : les secrets ne correspondent pas au registre`);
  });
  const prices = onchain.map((c) => c.prices.map(BigInt));
  const h = await hasher();
  let accStart;
  if (from === 0) {
    accStart = h.initialAcc(trader); // acc_0 = Poseidon(trader_id), compare a celui du contrat
    const [, acc0Chain] = await reg.view("trader_seed", "--trader", trader);
    if (String(acc0Chain) !== accStart.toString()) throw new Error("acc_0 calcule hors chaine different de celui du registre");
  } else {
    accStart = BigInt((await reg.view("get_commit", "--trader", trader, "--index", String(from - 1))).acc);
  }
  const accEnd = BigInt(onchain[N - 1].acc);
  let a = accStart;
  secret.forEach((x, i) => (a = h.nextAcc(a, BigInt(x.commitment), prices[i])));
  if (a !== accEnd) throw new Error("la chaine recalculee ne correspond pas a l'accumulateur du registre");

  const s = stats(secret, prices, capital);
  if (!s.levOk) throw new Error("exposition brute superieure au capital");
  const claim = {
    rmin: rmin ?? (s.retBps < -10000n ? -10000n : s.retBps),
    ddmax: ddmax ?? (s.maxDdBps > 10000n ? 10000n : s.maxDdBps),
    sharpe: sharpe ?? s.sharpeX100,
  };
  const input = circuitInput({ steps: secret, prices, accStart, accEnd, capital, rminBps: claim.rmin, ddmaxBps: claim.ddmax, sharpeX100: claim.sharpe });
  const t0 = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM, ZKEY);
  const vkey = JSON.parse(fs.readFileSync(VKEY, "utf8"));
  if (!(await snarkjs.groth16.verify(vkey, publicSignals, proof))) throw new Error("preuve invalide hors chaine");
  return {
    proof: { a: g1(proof.pi_a), b: g2(proof.pi_b), c: g1(proof.pi_c) },
    claim, stats: s, proveMs: Date.now() - t0,
  };
}

async function shutdown() {
  if (globalThis.curve_bn128) await globalThis.curve_bn128.terminate();
}

module.exports = { ROOT, sleep, stellar, client, prepareClaim, shutdown };
