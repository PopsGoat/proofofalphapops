// Outil du trader (jour 3). Les positions et les sels restent sur sa machine,
// dans un fichier qui ne doit jamais etre publie (.trader/ est dans .gitignore).
//
//   node scripts/trader.js commit <position> [fichier]   -> engagement a envoyer au registre
//   node scripts/trader.js acc --trader <adresse> <prix1> <prix2> ... [--file fichier]
//        -> accumulateur attendu apres ces engagements, avec les prix lus par le contrat.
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
    const position = args[0];
    const salt = randomSalt();
    const commitment = h.commitment(position, salt);
    const steps = load(file);
    steps.push({ position: Number(position), salt: salt.toString(), commitment: commitment.toString() });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(steps, null, 2) + "\n");
    console.log(commitment.toString());
  } else if (cmd === "acc") {
    const opt = (name) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
    const file = opt("--file") ?? DEFAULT_FILE;
    const trader = opt("--trader");
    if (!trader) throw new Error("--trader <adresse> est obligatoire (la chaine part de acc_0 du trader)");
    const prices = args.map(BigInt);
    const steps = load(file);
    if (prices.length !== steps.length) throw new Error(`${steps.length} engagements mais ${prices.length} prix`);
    let acc = h.initialAcc(trader);
    steps.forEach((s, i) => (acc = h.nextAcc(acc, BigInt(s.commitment), prices[i])));
    console.log(acc.toString());
  } else {
    console.error("usage : trader.js commit <position> [fichier] | acc <prix...> [--file fichier]");
    process.exit(1);
  }
})();
