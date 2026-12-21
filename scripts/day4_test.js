// ProofOfAlpha - jour 4 : tests du circuit de performance.
// Deux historiques de 16 periodes (gagnant et perdant) sont construits, puis :
//   - une declaration vraie doit donner une preuve valide ;
//   - des declarations fausses ou des donnees trafiquees doivent etre refusees.
// Usage : node scripts/day4_test.js <dossier>   (build ou artifacts)
const fs = require("fs");
const path = require("path");
const snarkjs = require("snarkjs");
const { hasher } = require("./lib/chain");
const { stats, circuitInput } = require("./lib/perf");

const build = process.argv[2] ?? "build";
const outDir = process.argv[3] ?? build;   // ou ecrire la preuve generee
// Accepte le dossier build/ (apres npm run day4) ou artifacts/ (circuit publie, sans circom).
const WASM = fs.existsSync(path.join(build, "performance.wasm"))
  ? path.join(build, "performance.wasm")
  : path.join(build, "performance_js/performance.wasm");
const ZKEY = path.join(build, "performance_final.zkey");
const vkey = JSON.parse(fs.readFileSync(path.join(build, "performance_vk.json")));
fs.mkdirSync(outDir, { recursive: true });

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
  const { PRICES: prices, CAPITAL: capital, STEPS: steps, TRADER_A, TRADER_B } = require("./lib/demo_history");
  // La chaine de chaque trader part de acc_0 = Poseidon(trader_id(adresse)).
  const chain = (address, stps) => {
    const start = h.initialAcc(address);
    let a = start;
    const hist = stps.map((x, t) => {
      const c = h.commitment(x.positions, x.salt);
      a = h.nextAcc(a, c, prices[t]);
      return { commitment: c.toString(), prices: prices[t].map(String), acc: a.toString() };
    });
    return { start, end: a, hist };
  };
  const A = chain(TRADER_A, steps);
  const acc = A.end;

  const s = stats(steps, prices, capital);
  console.log(`Historique : rendement ${Number(s.retBps) / 100} %, drawdown max ${Number(s.maxDdBps) / 100} %, Sharpe par periode ${Number(s.sharpeX100) / 100}, levier respecte : ${s.levOk}`);

  const claim = { rminBps: s.retBps, ddmaxBps: s.maxDdBps, sharpeX100: s.sharpeX100 };
  const base = { steps, prices, accStart: A.start, accEnd: acc, capital, ...claim };
  let fails = 0;
  const check = async (label, input, expected) => {
    const ok = await accepts(input);
    const good = ok === expected;
    if (!good) fails++;
    console.log(`${good ? "OK    " : "ERREUR"} ${label} : ${ok ? "accepte" : "refuse"}`);
  };

  // 1. Declaration vraie, au plus juste
  await check(`declaration vraie (rendement >= ${Number(claim.rminBps) / 100} %, drawdown <= ${Number(claim.ddmaxBps) / 100} %, Sharpe >= ${Number(claim.sharpeX100) / 100})`, circuitInput(base), true);
  // 2. Rendement exagere d'un point de base
  await check("rendement exagere de 0,01 %", circuitInput({ ...base, rminBps: claim.rminBps + 1n }), false);
  // 3. Drawdown sous-estime d'un point de base
  await check("drawdown sous-estime de 0,01 %", circuitInput({ ...base, ddmaxBps: claim.ddmaxBps - 1n }), false);
  // 4. Position modifiee apres coup (le hash ne correspond plus)
  const edited = steps.map((x, i) => (i === 2 ? { ...x, positions: [x.positions[0], -x.positions[1], x.positions[2]] } : x));
  await check("position BTC de la periode 2 modifiee apres coup", circuitInput({ ...base, steps: edited }), false);
  // 5. Prix invente
  const fakePrices = prices.map((p, i) => (i === 7 ? [p[0], p[1], p[2] + 50000n] : p));
  await check("prix ETH de la periode 7 invente", circuitInput({ ...base, prices: fakePrices }), false);
  // 6. Mauvais point de depart de la fenetre
  await check("mauvais accumulateur de depart", circuitInput({ ...base, accStart: 1n }), false);
  // 7. Levier depasse : capital trop petit pour les positions
  const small = 1_000_000_000n;
  await check("exposition brute superieure au capital declare", circuitInput({ ...base, capital: small, rminBps: 0n, ddmaxBps: 10000n }), false);
  // 8. Drawdown declare au-dela de 100 %
  await check("drawdown declare au-dela de 100 %", circuitInput({ ...base, ddmaxBps: 10001n }), false);

  // 8b. Valeur absolue d'exposition sous-declaree par le prouveur pour passer le plafond
  const cheatAbs = circuitInput({ ...base, capital: small, rminBps: 0n, ddmaxBps: 10000n });
  cheatAbs.absExpo = cheatAbs.absExpo.map((row) => row.map(() => "0"));
  await check("exposition sous-declaree (valeurs absolues a 0)", cheatAbs, false);
  // 9. Sharpe exagere de 0,01
  await check("Sharpe exagere de 0,01", circuitInput({ ...base, sharpeX100: claim.sharpeX100 + 1n }), false);

  // Historique perdant : memes periodes, positions inversees
  const losing = steps.map((x) => ({ ...x, positions: x.positions.map((p) => -p) }));
  const accL = chain(TRADER_A, losing).end;
  const sl = stats(losing, prices, capital);
  console.log(`Historique perdant : rendement ${Number(sl.retBps) / 100} %, drawdown max ${Number(sl.maxDdBps) / 100} %`);
  const lbase = { steps: losing, prices, accStart: A.start, accEnd: accL, capital, rminBps: sl.retBps, ddmaxBps: sl.maxDdBps, sharpeX100: 0n };
  // 10. Perte prouvee honnetement
  await check(`perte declaree honnetement (rendement >= ${Number(sl.retBps) / 100} %)`, circuitInput(lbase), true);
  // 11. Perte maquillee en gain nul
  await check("perte declaree comme rendement >= 0 %", circuitInput({ ...lbase, rminBps: 0n }), false);
  // 12. Sharpe positif sur un historique perdant
  await check("Sharpe positif sur un historique perdant", circuitInput({ ...lbase, sharpeX100: 1n }), false);
  // 13. Declaration de drawdown seul (aucune contrainte de rendement ni de Sharpe)
  await check("drawdown seul", circuitInput({ ...lbase, rminBps: -10000n }), true);

  // Preuve complete pour la declaration vraie, verifiee hors chaine
  console.log("Generation de la preuve Groth16...");
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(circuitInput(base), WASM, ZKEY);
  const valid = await snarkjs.groth16.verify(vkey, publicSignals, proof);
  console.log(`${valid ? "OK    " : "ERREUR"} preuve verifiee hors chaine (${publicSignals.length} entrees publiques)`);
  if (!valid) fails++;

  // 14. Copieur : B recopie exactement les memes engagements aux memes prix.
  // Sa chaine part de acc_0(B), donc la preuve de A ne vaut pas pour B.
  const B = chain(TRADER_B, steps);
  const pubB = [B.start, B.end, capital, 10000n + claim.rminBps, claim.ddmaxBps, claim.sharpeX100].map(String);
  const replay = await snarkjs.groth16.verify(vkey, pubB, proof);
  console.log(`${replay ? "ERREUR" : "OK    "} preuve de A rejouee par un copieur B aux memes engagements : ${replay ? "acceptee" : "refusee"}`);
  if (replay) fails++;
  // Avec l'ancien depart a 0 commun a tous, la chaine de B aurait ete identique a celle de A :
  if (B.end === A.end) { console.log("ERREUR chaines identiques pour A et B"); fails++; }
  fs.writeFileSync(path.join(outDir, "perf_proof.json"), JSON.stringify(proof));
  fs.writeFileSync(path.join(outDir, "perf_public.json"), JSON.stringify(publicSignals));
  fs.writeFileSync(path.join(outDir, "perf_claim.json"), JSON.stringify({
    rmin_bps: claim.rminBps.toString(), ddmax_bps: claim.ddmaxBps.toString(), sharpe_x100: claim.sharpeX100.toString(),
    capital: capital.toString(), trader: TRADER_A, acc_start: A.start.toString(), acc_end: acc.toString(),
  }, null, 2));
  fs.writeFileSync(path.join(outDir, "perf_history.json"), JSON.stringify(A.hist, null, 2) + "\n");
  if (typeof globalThis.curve_bn128 !== "undefined") await globalThis.curve_bn128.terminate();
  console.log(fails === 0 ? "Tous les tests du circuit passent." : `${fails} test(s) en echec.`);
  process.exit(fails === 0 ? 0 : 1);
})();
