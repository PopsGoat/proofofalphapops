// Outil du trader (jour 3). Les positions et les sels restent sur sa machine,
// dans un fichier qui ne doit jamais etre publie (.trader/ est dans .gitignore).
//
// Portefeuille de 3 actifs, dans l'ordre du registre (XLM, BTC, ETH), positions en lots.
//
//   node scripts/trader.js commit <xlm,btc,eth> [fichier]   -> engagement a envoyer au registre
//   node scripts/trader.js acc --trader <adresse> <x,b,e> <x,b,e> ... [--file fichier]
//        -> accumulateur attendu apres ces engagements, avec les prix par lot lus par le contrat.
//           La chaine part de acc_0 = Poseidon(trader_id(adresse)), comme dans le registre.
const fs = require("fs");
const path = require("path");
const { randomSalt, hasher } = require("./lib/chain");

const DEFAULT_FILE = ".trader/positions.json";

function load(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
}

(async () => {
  const [cmd, ...args] = process.argv.slice(2);
  const h = await hasher();
  if (cmd === "commit") {
    const file = args[1] ?? DEFAULT_FILE;
    const positions = String(args[0]).split(",").map(Number);
    const salt = randomSalt();
    const commitment = h.commitment(positions, salt);
    const steps = load(file);
    steps.push({ positions, salt: salt.toString(), commitment: commitment.toString() });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(steps, null, 2) + "\n");
    console.log(commitment.toString());
  } else if (cmd === "acc") {
    const opt = (name) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
    const file = opt("--file") ?? DEFAULT_FILE;
    const trader = opt("--trader");
    if (!trader) throw new Error("--trader <adresse> est obligatoire (la chaine part de acc_0 du trader)");
    const prices = args.map((g) => g.split(",").map(BigInt));
    const steps = load(file);
    if (prices.length !== steps.length) throw new Error(`${steps.length} engagements mais ${prices.length} prix`);
    let acc = h.initialAcc(trader);
    steps.forEach((s, i) => (acc = h.nextAcc(acc, BigInt(s.commitment), prices[i])));
    console.log(acc.toString());
  } else {
    console.error("usage : trader.js commit <xlm,btc,eth> [fichier] | acc --trader <adresse> <x,b,e>... [--file fichier]");
    process.exit(1);
  }
})();
