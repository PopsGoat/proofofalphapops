// ProofOfAlpha - jour 4 : tests du circuit de performance.
// Un historique de 16 periodes est construit, puis :
//   - une declaration vraie doit donner une preuve valide ;
//   - des declarations fausses ou des donnees trafiquees doivent etre refusees.
// Usage : node scripts/day4_test.js <dossier_build>
const fs = require("fs");
const path = require("path");
const snarkjs = require("snarkjs");
const { hasher } = require("./lib/chain");
const { stats, circuitInput } = require("./lib/perf");

const build = process.argv[2] ?? "build";
const WASM = path.join(build, "performance_js/performance.wasm");
const ZKEY = path.join(build, "performance_final.zkey");
const vkey = JSON.parse(fs.readFileSync(path.join(build, "performance_vk.json")));

async function accepts(input) {
  try {
    await snarkjs.wtns.calculate(input, WASM, { type: "mem" });
    return true;
  } catch (e) {
    return false;
  }
}

(async () => {
  const h = await hasher();
  // Historique de demo : XLM/USD a 7 decimales, positions signees (en unites).
  const prices = [1250000n, 1262500n, 1240000n, 1301000n, 1298000n, 1320000n, 1315000n, 1290000n,
                  1335000n, 1350000n, 1342000n, 1360000n, 1377000n, 1369000n, 1395000n, 1410000n];
  const positions = [1200, -600, 1000, -300, 1100, 800, 1000, 1200, 1100, -500, 1000, 1100, -400, 1200, 1100, 0];
  const capital = 2_000_000_000n; // 200 USD a 7 decimales
  const steps = positions.map((position, i) => ({ position, salt: 77777n + BigInt(i) * 104729n }));
  let acc = 0n;
  for (let t = 0; t < 16; t++) acc = h.nextAcc(acc, h.commitment(steps[t].position, steps[t].salt), prices[t]);

  const s = stats(steps, prices, capital);
  console.log(`Historique : rendement ${Number(s.retBps) / 100} %, drawdown max ${Number(s.maxDdBps) / 100} %, levier respecte : ${s.levOk}`);

  const claim = { rminBps: s.retBps, ddmaxBps: s.maxDdBps };
  const base = { steps, prices, accStart: 0n, accEnd: acc, capital, ...claim };
  let fails = 0;
  const check = async (label, input, expected) => {
    const ok = await accepts(input);
    const good = ok === expected;
    if (!good) fails++;
    console.log(`${good ? "OK    " : "ERREUR"} ${label} : ${ok ? "accepte" : "refuse"}`);
  };

  // 1. Declaration vraie, au plus juste
  await check(`declaration vraie (rendement >= ${Number(claim.rminBps) / 100} %, drawdown <= ${Number(claim.ddmaxBps) / 100} %)`, circuitInput(base), true);
  // 2. Rendement exagere d'un point de base
  await check("rendement exagere de 0,01 %", circuitInput({ ...base, rminBps: claim.rminBps + 1n }), false);
  // 3. Drawdown sous-estime d'un point de base
  await check("drawdown sous-estime de 0,01 %", circuitInput({ ...base, ddmaxBps: claim.ddmaxBps - 1n }), false);
  // 4. Position modifiee apres coup (le hash ne correspond plus)
  const edited = steps.map((x, i) => (i === 2 ? { ...x, position: 300 } : x));
  await check("position de la periode 2 modifiee apres coup", circuitInput({ ...base, steps: edited }), false);
  // 5. Prix invente
  const fakePrices = prices.map((p, i) => (i === 7 ? 1340000n : p));
  await check("prix de la periode 7 invente", circuitInput({ ...base, prices: fakePrices }), false);
  // 6. Mauvais point de depart de la fenetre
  await check("mauvais accumulateur de depart", circuitInput({ ...base, accStart: 1n }), false);
  // 7. Levier depasse : capital trop petit pour les positions
  const small = 1_000_000_000n;
  await check("exposition superieure au capital declare", circuitInput({ ...base, capital: small, rminBps: 0n, ddmaxBps: 10000n }), false);
  // 8. Drawdown declare au-dela de 100 %
  await check("drawdown declare au-dela de 100 %", circuitInput({ ...base, ddmaxBps: 10001n }), false);

  // Preuve complete pour la declaration vraie, verifiee hors chaine
  console.log("Generation de la preuve Groth16...");
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(circuitInput(base), WASM, ZKEY);
  const valid = await snarkjs.groth16.verify(vkey, publicSignals, proof);
  console.log(`${valid ? "OK    " : "ERREUR"} preuve verifiee hors chaine (${publicSignals.length} entrees publiques)`);
  if (!valid) fails++;
  fs.writeFileSync(path.join(build, "perf_proof.json"), JSON.stringify(proof));
  fs.writeFileSync(path.join(build, "perf_public.json"), JSON.stringify(publicSignals));
  fs.writeFileSync(path.join(build, "perf_claim.json"), JSON.stringify({
    rmin_bps: claim.rminBps.toString(), ddmax_bps: claim.ddmaxBps.toString(), capital: capital.toString(), acc_end: acc.toString(),
  }, null, 2));
  if (typeof globalThis.curve_bn128 !== "undefined") await globalThis.curve_bn128.terminate();
  console.log(fails === 0 ? "Tous les tests du circuit passent." : `${fails} test(s) en echec.`);
  process.exit(fails === 0 ? 0 : 1);
})();
