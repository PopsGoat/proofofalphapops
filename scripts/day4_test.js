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

// Renvoie true si le temoin se calcule (declaration acceptee), sinon le message d'erreur.
let lastError = "";
async function accepts(input) {
  try {
    await snarkjs.wtns.calculate(input, WASM, { type: "mem" });
    return true;
  } catch (e) {
    lastError = String(e && e.message ? e.message : e);
    return false;
  }
}

// Numero de ligne d'une contrainte du circuit, pour verifier qu'un refus vient bien d'elle.
const CIRCUIT = fs.readFileSync(path.join(__dirname, "..", "circuits", "performance.circom"), "utf8").split("\n");
const lineOf = (needle) => {
  const i = CIRCUIT.findIndex((l) => l.includes(needle));
  if (i < 0) throw new Error(`contrainte introuvable : ${needle}`);
  return i + 1;
};
const L_GROSS = lineOf("grossOk[t].in <==");
const L_ACC = lineOf("acc_end === ha[N - 1].out;");
const L_SPOS = lineOf("sPos.in <==");
const L_SHARPE = lineOf("sharpeOk.out === 1;");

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
  // expectedLine : si le refus est attendu, ligne de la contrainte qui doit le provoquer
  const check = async (label, input, expected, expectedLine) => {
    const ok = await accepts(input);
    let good = ok === expected;
    if (good && !ok && expectedLine && !lastError.includes(`line: ${expectedLine}`)) {
      good = false;
      label += ` (refuse, mais pas par la contrainte de la ligne ${expectedLine} : ${lastError.split("\n")[0]})`;
    }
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

  // 15-17. Portefeuille inactif (toutes positions a 0) : S = Q = 0. Avant la correction,
  // 0 >= 0 laissait prouver n'importe quel Sharpe ; il faut maintenant S >= 1.
  const idle = steps.map((x) => ({ ...x, positions: [0, 0, 0] }));
  const I = chain(TRADER_A, idle);
  const si = stats(idle, prices, capital);
  const ibase = { steps: idle, prices, accStart: I.start, accEnd: I.end, capital, rminBps: si.retBps, ddmaxBps: si.maxDdBps, sharpeX100: 0n };
  console.log(`Portefeuille inactif : rendement ${Number(si.retBps) / 100} %, drawdown ${Number(si.maxDdBps) / 100} %, Sharpe prouvable ${Number(si.sharpeX100) / 100}`);
  await check("portefeuille inactif, Sharpe >= 0,01", circuitInput({ ...ibase, sharpeX100: 1n }), false, L_SPOS);
  await check("portefeuille inactif, Sharpe >= 40,95", circuitInput({ ...ibase, sharpeX100: 4095n }), false, L_SPOS);
  await check("portefeuille inactif, sans Sharpe (rendement >= 0 %, drawdown <= 0 %)", circuitInput(ibase), true);

  // 18-20. Un seul actif actif (BTC), les deux autres a 0 : meme resultat qu'un portefeuille a un actif
  const btcOnly = steps.map((x) => ({ ...x, positions: [0, x.positions[1], 0] }));
  const O = chain(TRADER_A, btcOnly);
  const so = stats(btcOnly, prices, capital);
  // Calcul independant sur le seul BTC
  let eqB = capital, Sb = 0n;
  for (let t = 1; t < 16; t++) { const pnl = BigInt(btcOnly[t - 1].positions[1]) * (prices[t][1] - prices[t - 1][1]); eqB += pnl; Sb += pnl; }
  const sameAsSingle = so.finalEquity === eqB;
  console.log(`${sameAsSingle ? "OK    " : "ERREUR"} BTC seul : equite finale du portefeuille = equite du calcul a un actif (${eqB}), Sharpe prouvable ${Number(so.sharpeX100) / 100}`);
  if (!sameAsSingle) fails++;
  const obase = { steps: btcOnly, prices, accStart: O.start, accEnd: O.end, capital, rminBps: so.retBps, ddmaxBps: so.maxDdBps, sharpeX100: so.sharpeX100 };
  await check(`BTC seul, declaration exacte (rendement >= ${Number(so.retBps) / 100} %, Sharpe >= ${Number(so.sharpeX100) / 100})`, circuitInput(obase), true);
  await check("BTC seul, Sharpe exagere de 0,01", circuitInput({ ...obase, sharpeX100: so.sharpeX100 + 1n }), false, L_SHARPE);
  await check("BTC seul, rendement exagere de 0,01 %", circuitInput({ ...obase, rminBps: so.retBps + 1n }), false);

  // 21-26. Exposition brute : depasser le capital sur un seul actif doit echouer, pour chacun des 3 ;
  // juste sous le capital, c'est accepte.
  const names = ["XLM", "BTC", "ETH"];
  for (let k = 0; k < 3; k++) {
    const maxPrice = prices.reduce((m, row) => (row[k] > m ? row[k] : m), 0n);
    const okSize = Number(capital / maxPrice);           // |pos x prix| <= capital a chaque periode
    for (const [size, expected] of [[okSize + 1, false], [okSize, true]]) {
      if (size > 32767) continue;
      const st = steps.map((x) => ({ ...x, positions: [0, 1, 2].map((j) => (j === k ? size : 0)) }));
      const C = chain(TRADER_A, st);
      const ss = stats(st, prices, capital);
      const inp = circuitInput({ steps: st, prices, accStart: C.start, accEnd: C.end, capital,
        rminBps: ss.retBps < -10000n ? -10000n : ss.retBps, ddmaxBps: ss.maxDdBps > 10000n ? 10000n : ss.maxDdBps, sharpeX100: 0n });
      await check(`${names[k]} seul, ${size} lots ${expected ? "(exposition <= capital)" : "(exposition > capital)"}`, inp, expected, L_GROSS);
    }
  }

  // 27-29. Chacun des 3 prix est lie a l'accumulateur : en modifier un seul casse la chaine
  for (let k = 0; k < 3; k++) {
    const fp = prices.map((row, t) => (t === 5 ? row.map((v, j) => (j === k ? v + 1n : v)) : row));
    await check(`prix ${names[k]} de la periode 5 modifie d'une unite`, circuitInput({ ...base, prices: fp }), false, L_ACC);
  }

  // Preuve complete pour la declaration vraie, verifiee hors chaine
  console.log("Generation de la preuve Groth16...");
  const t0 = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(circuitInput(base), WASM, ZKEY);
  console.log(`Temps de generation de la preuve (temoin + Groth16) : ${((Date.now() - t0) / 1000).toFixed(1)} s`);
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

  // Preuve valide d'un portefeuille inactif SANS Sharpe, pour le test Rust : le registre doit
  // la refuser si on lui demande d'y lire un Sharpe > 0.
  const ip = await snarkjs.groth16.fullProve(circuitInput(ibase), WASM, ZKEY);
  fs.writeFileSync(path.join(outDir, "perf_inactive_proof.json"), JSON.stringify(ip.proof));
  fs.writeFileSync(path.join(outDir, "perf_inactive_public.json"), JSON.stringify(ip.publicSignals));
  fs.writeFileSync(path.join(outDir, "perf_inactive_claim.json"), JSON.stringify({
    rmin_bps: si.retBps.toString(), ddmax_bps: si.maxDdBps.toString(), sharpe_x100: "0", capital: capital.toString(), trader: TRADER_A,
  }, null, 2));
  fs.writeFileSync(path.join(outDir, "perf_inactive_history.json"), JSON.stringify(I.hist, null, 2) + "\n");
  if (typeof globalThis.curve_bn128 !== "undefined") await globalThis.curve_bn128.terminate();
  console.log(fails === 0 ? "Tous les tests du circuit passent." : `${fails} test(s) en echec.`);
  process.exit(fails === 0 ? 0 : 1);
})();
